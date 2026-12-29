// Turning the Claude Agent SDK's messages into Sink's turn events.
import type { StepItem, TurnStatus } from '@sink/shared';
import {
  classifyClaudeTool,
  claudePlanState,
  extractContextUsageFromMessageUsage,
  extractContextUsageFromResult,
  extractToolResultText,
  mergeCallUsage,
  claudeSecrets,
  redactSecrets,
  trackClaudePlanResult,
} from '../claude-utils.js';
import type { ActiveTurnState, SessionProcess, StepTracker } from './types.js';
import type { ClaudeRuntime } from './runtime.js';
import { claudeModelUsed, claudeTokenSource } from './models.js';
import { claudeTokensUsed } from './usage.js';
import { readClaudeRateLimit, refusalNow } from './rate-limits.js';

/** Text of the main agent: says so when it belongs to another message than its last text. */
function noteRootText(turn: ActiveTurnState, messageId: string | null): void {
  if (!messageId) return;
  if (turn.lastRootTextMessageId && turn.lastRootTextMessageId !== messageId)
    turn.ctx.onEvent({ type: 'text_boundary' });
  turn.lastRootTextMessageId = messageId;
}

export function createClaudeSdkMessages(claude: ClaudeRuntime): ClaudeSdkMessages {
  /**
   * Claude Code's limit news. Each event is the whole picture (its top-level status says whether requests are refused
   * now, and names the limit that holds them), so the newest one replaces what came before: a warning or "fine" ends a
   * refusal, and a refusal whose reset has passed is no refusal. The program keeps it, during a turn or between turns,
   * so the next refused reply gives the right reset; a running turn shows it; between turns it goes to Sink as program
   * news (the Usage Panel, and a queue that waits for this limit).
   */
  function takeLimitNews(proc: SessionProcess, msg: Record<string, unknown>): void {
    const info = (msg.rate_limit_info ?? msg) as Record<string, unknown>;
    const news = readClaudeRateLimit(info);
    const refused = news.turn !== null && news.turn !== 'clear' && !news.turn.warning;
    proc.limitRefusal = refused && news.turn !== 'clear' ? news.turn : null;
    const turn = proc.activeTurn;
    if (turn && !turn.settled) {
      // Every report, "fine" ones too, is where the plan's limits stand now (the Usage Panel).
      if (news.limits.length) turn.ctx.onEvent({ type: 'usage_limits', limits: news.limits });
      turn.rateLimited = refused;
      // News with no status says nothing about refusals.
      if (news.turn !== null)
        turn.ctx.onEvent({
          type: 'rate_limit',
          rateLimit: news.turn !== 'clear' ? { ...news.turn, raw: msg } : null,
          ...(news.clearedScope ? { clearedScope: news.clearedScope } : {}),
        });
      return;
    }
    // A program started before another sign-in speaks for the last account (GPT's second M3 re-check).
    if (proc.signIn !== claude.signIn || !claude.programNews) return;
    if (news.limits.length) claude.programNews({ type: 'usage_limits', limits: news.limits });
    // Only the program that holds the chat now speaks for it: one replaced (retired for an update, closed) does not.
    if (
      news.turn !== null &&
      !proc.closed &&
      claude.processesBySession.get(proc.sessionId) === proc
    )
      claude.programNews({
        type: 'limit_news',
        sessionId: proc.sessionId,
        rateLimit: news.turn === 'clear' ? null : news.turn,
        ...(news.clearedScope ? { clearedScope: news.clearedScope } : {}),
      });
  }

  async function handleSdkMessage(
    proc: SessionProcess,
    msg: Record<string, unknown>,
  ): Promise<void> {
    proc.lastActivityAt = new Date().toISOString();
    claude.trackBackgroundTasks(proc, msg);
    // Limit news is about the program, not one turn: it counts between turns too (GPT's M3 re-check).
    if (msg.type === 'rate_limit_event') {
      takeLimitNews(proc, msg);
      return;
    }
    let turn = proc.activeTurn;
    if (!turn || turn.settled) {
      if (!claude.isWorkMessage(msg)) {
        if (
          msg.type === 'system' &&
          msg.subtype === 'session_state_changed' &&
          msg.state === 'idle'
        ) {
          // Claude Code is done, background subagents included.
          claude.clearResumedIdleTimer(proc);
          claude.endReportedAgents(proc);
        }
        return;
      }
      const resumed = claude.resumeLastTurn(proc);
      if (!resumed) return;
      turn = resumed;
    } else if (turn.resumed) {
      claude.armResumedIdleTimer(proc);
      if (
        msg.type === 'system' &&
        msg.subtype === 'session_state_changed' &&
        msg.state === 'idle'
      ) {
        claude.settleTurn(proc, turn, { status: 'completed' });
        return;
      }
    }

    const msgType = typeof msg.type === 'string' ? msg.type : '';
    const parentToolUseId =
      typeof msg.parent_tool_use_id === 'string' && msg.parent_tool_use_id.length > 0
        ? msg.parent_tool_use_id
        : null;

    // ------------------------------------------------------------------------
    // 1. System messages (init, status, compact_boundary, task_*, hooks)
    // ------------------------------------------------------------------------
    if (msgType === 'system') {
      const subtype = typeof msg.subtype === 'string' ? msg.subtype : '';

      if (subtype === 'init') {
        turn.ctx.onEvent({ type: 'harness_ready' });
        const sid = typeof msg.session_id === 'string' ? msg.session_id : null;
        if (sid) {
          proc.externalSessionId = sid;
          turn.ctx.onEvent({
            type: 'external_session_id',
            externalSessionId: sid,
          });
        }
        if (typeof msg.model === 'string' && msg.model) {
          proc.currentModel = msg.model;
          proc.askedModel = msg.model;
          turn.modelUsed = claudeModelUsed(proc, msg.model);
        }
        if (
          Array.isArray(msg.slash_commands) &&
          msg.slash_commands.length > 0 &&
          claude.cachedSlashCommands.length === 0
        ) {
          claude.cachedSlashCommands = msg.slash_commands
            .filter((c): c is string => typeof c === 'string')
            .map((name) => ({ name }));
          claude.capabilitiesUpdatedAt = new Date().toISOString();
          turn.ctx.onEvent({
            type: 'capabilities',
            capabilities: claude.buildCapabilitiesCache(turn.ctx.litellm),
          });
        }
        // Query official supportedCommands() & supportedModels() asynchronously without blocking stream
        void claude.refreshQueryCapabilities(proc, turn);
        return;
      }

      if (subtype === 'task_started') {
        const toolUseId = typeof msg.tool_use_id === 'string' ? msg.tool_use_id : null;
        const taskId = typeof msg.task_id === 'string' ? msg.task_id : toolUseId;
        const description = typeof msg.description === 'string' ? msg.description : undefined;
        // Claude Code also reports its shell commands as tasks (task_type local_bash). They show
        // as steps already, so they are not subagents and get no "Subagent ..." notice.
        if (msg.task_type === 'local_bash') {
          if (taskId) proc.otherTasks.add(taskId);
          return;
        }
        if (toolUseId) {
          const existing = turn.subagents.get(toolUseId);
          // Started without a type: Claude Code says here which one it took.
          const type = typeof msg.subagent_type === 'string' ? msg.subagent_type : '';
          const named = existing && existing.name !== 'Subagent' ? existing.name : '';
          turn.subagents.set(toolUseId, {
            ...existing,
            name: named || type || existing?.name || description || 'Subagent',
            subagentId: taskId || toolUseId,
            description: description || existing?.description,
          });
        }
        if (taskId && claude.isAgentTask(msg)) {
          proc.reportedAgents.add(taskId);
          turn.ctx.onEvent({
            type: 'agent_activity',
            active: true,
            agent: {
              id: taskId,
              name:
                (typeof msg.subagent_type === 'string' && msg.subagent_type) ||
                (toolUseId && turn.subagents.get(toolUseId)?.name) ||
                description ||
                taskId,
              startedAt: new Date().toISOString(),
              action: description,
              ...(toolUseId ? { toolUseId } : {}),
            },
          });
        }
        turn.ctx.onEvent({
          type: 'harness_event',
          event: {
            id: `sys-${++turn.seq}`,
            type: 'task_started',
            label: description ? `Subagent started: ${description}` : 'Subagent started',
            timestamp: new Date().toISOString(),
            raw: msg,
          },
        });
        return;
      }

      if (subtype === 'task_progress') {
        const toolUseId = typeof msg.tool_use_id === 'string' ? msg.tool_use_id : null;
        const description = typeof msg.description === 'string' ? msg.description : '';
        const lastTool = typeof msg.last_tool_name === 'string' ? msg.last_tool_name : '';
        const liveLine = [lastTool, description].filter(Boolean).join(': ');
        if (toolUseId && turn.steps.has(toolUseId) && liveLine) {
          turn.ctx.onEvent({
            type: 'step_output_delta',
            stepId: toolUseId,
            delta: '',
            liveLine,
          });
        }
        const taskId = typeof msg.task_id === 'string' ? msg.task_id : toolUseId;
        if (taskId && claude.isAgentTask(msg) && !proc.otherTasks.has(taskId)) {
          proc.reportedAgents.add(taskId);
          turn.ctx.onEvent({
            type: 'agent_activity',
            active: true,
            agent: {
              id: taskId,
              name:
                (typeof msg.subagent_type === 'string' && msg.subagent_type) ||
                (toolUseId && turn.subagents.get(toolUseId)?.name) ||
                description ||
                taskId,
              startedAt: new Date().toISOString(),
              action: liveLine || undefined,
              ...(toolUseId ? { toolUseId } : {}),
            },
          });
        }
        return;
      }

      if (subtype === 'task_notification') {
        const taskId = typeof msg.task_id === 'string' ? msg.task_id : msg.tool_use_id;
        if (typeof taskId === 'string' && proc.otherTasks.delete(taskId)) return;
        if (typeof taskId === 'string') claude.endReportedAgent(proc, turn, taskId);
        const status = typeof msg.status === 'string' ? msg.status : 'completed';
        const summary = typeof msg.summary === 'string' ? msg.summary : undefined;
        // A stopped subagent never finishes the tool calls it was in: end them with it.
        const agentToolUseId = typeof msg.tool_use_id === 'string' ? msg.tool_use_id : null;
        const endedAt = new Date().toISOString();
        for (const step of turn.steps.values()) {
          if (step.completed) continue;
          const ofAgent =
            (agentToolUseId && step.parentToolUseId === agentToolUseId) ||
            (typeof taskId === 'string' && step.subagentId === taskId);
          if (!ofAgent) continue;
          step.completed = true;
          turn.ctx.onEvent({
            type: 'step_complete',
            stepId: step.id,
            patch: {
              status: status === 'completed' ? 'unknown' : 'cancelled',
              completedAt: endedAt,
              durationMs: Math.max(0, Date.now() - step.startedAtMs),
            },
          });
        }
        turn.ctx.onEvent({
          type: 'harness_event',
          event: {
            id: `sys-${++turn.seq}`,
            type: 'task_notification',
            label: `Subagent ${status}`,
            detail: summary,
            timestamp: new Date().toISOString(),
            raw: msg,
          },
        });
        return;
      }

      if (subtype === 'compact_boundary') {
        turn.ctx.onEvent({
          type: 'harness_event',
          inWork: true,
          event: {
            id: typeof msg.uuid === 'string' ? msg.uuid : `sys-${++turn.seq}`,
            type: 'compact_boundary',
            label: 'Context compacted',
            timestamp: new Date().toISOString(),
            raw: msg,
          },
        });
        return;
      }

      // Only compacting is kept: other states ("requesting") pass in a moment and would pile
      // up in the reply as a line each.
      if (subtype === 'status' && msg.status === 'compacting') {
        turn.ctx.onEvent({
          type: 'harness_event',
          inWork: msg.status === 'compacting',
          event: {
            id: `sys-${++turn.seq}`,
            type: 'status',
            label: msg.status === 'compacting' ? 'Compacting context…' : msg.status,
            timestamp: new Date().toISOString(),
            raw: msg,
          },
        });
        return;
      }

      return;
    }

    // ------------------------------------------------------------------------
    // 2. Partial streaming SSE events (stream_event)
    // ------------------------------------------------------------------------
    if (msgType === 'stream_event' && msg.event && typeof msg.event === 'object') {
      const event = msg.event as Record<string, unknown>;
      const eventType = typeof event.type === 'string' ? event.type : '';
      const parentKey = parentToolUseId ?? 'root';
      const sub = claude.lookupSubagent(turn, parentToolUseId);

      if (eventType === 'message_start' && event.message && typeof event.message === 'object') {
        const inner = event.message as Record<string, unknown>;
        if (typeof inner.id === 'string' && inner.id) {
          turn.currentStreamMessageIdByParent.set(parentKey, inner.id);
        }
        if (typeof inner.model === 'string' && !parentToolUseId) {
          turn.modelUsed = claudeModelUsed(proc, inner.model);
          proc.currentModel = inner.model;
        }
        if (!parentToolUseId && inner.usage && typeof inner.usage === 'object') {
          turn.lastRootCallUsage = mergeCallUsage(null, inner.usage as Record<string, unknown>);
          const usage = extractContextUsageFromMessageUsage(
            turn.lastRootCallUsage,
            proc.knownContextWindow,
          );
          if (usage) {
            turn.ctx.onEvent({ type: 'context_usage', usage });
          }
        }
        return;
      }

      if (
        eventType === 'content_block_start' &&
        event.content_block &&
        typeof event.content_block === 'object'
      ) {
        const index = typeof event.index === 'number' ? event.index : 0;
        const blockKey = `${parentKey}:${index}`;
        const currentMessageId = turn.currentStreamMessageIdByParent.get(parentKey) ?? null;
        const cb = event.content_block as Record<string, unknown>;
        const cbType = typeof cb.type === 'string' ? cb.type : '';

        if (cbType === 'thinking') {
          const itemId = `think-${++turn.seq}`;
          const initialThinking = typeof cb.thinking === 'string' ? cb.thinking : '';
          const hasInitial = initialThinking.length > 0;
          turn.activeBlocks.set(blockKey, {
            kind: 'thinking',
            itemId,
            startedAtMs: Date.now(),
            text: initialThinking,
            messageId: currentMessageId,
            blockIndex: index,
            thinkingStarted: hasInitial,
            hasStreamedDelta: hasInitial,
            inputJsonBuffer: '',
            parentToolUseId,
            subagentName: sub?.name ?? null,
            subagentId: sub?.subagentId ?? parentToolUseId,
          });
          if (hasInitial) {
            claude.recordStreamedBlock(turn, parentKey, currentMessageId, index, 'thinking');
            turn.ctx.onEvent({
              type: 'thinking_start',
              itemId,
              parentToolUseId,
              subagentName: sub?.name ?? null,
              subagentId: sub?.subagentId ?? parentToolUseId,
            });
            turn.ctx.onEvent({
              type: 'thinking_delta',
              itemId,
              delta: initialThinking,
              parentToolUseId,
              subagentName: sub?.name ?? null,
              subagentId: sub?.subagentId ?? parentToolUseId,
            });
          }
        } else if (cbType === 'text') {
          const itemId = `text-${++turn.seq}`;
          const initialText = typeof cb.text === 'string' ? cb.text : '';
          const hasInitial = initialText.length > 0;
          turn.activeBlocks.set(blockKey, {
            kind: 'text',
            itemId,
            startedAtMs: Date.now(),
            text: initialText,
            messageId: currentMessageId,
            blockIndex: index,
            thinkingStarted: false,
            hasStreamedDelta: hasInitial,
            inputJsonBuffer: '',
            parentToolUseId,
            subagentName: sub?.name ?? null,
            subagentId: sub?.subagentId ?? parentToolUseId,
          });
          if (hasInitial) {
            claude.recordStreamedBlock(turn, parentKey, currentMessageId, index, 'text');
            if (!parentToolUseId) noteRootText(turn, currentMessageId);
            turn.ctx.onEvent({
              type: 'text_delta',
              itemId,
              delta: initialText,
              parentToolUseId,
              subagentName: sub?.name ?? null,
              subagentId: sub?.subagentId ?? parentToolUseId,
            });
          }
        } else if (cbType === 'tool_use') {
          const toolId = typeof cb.id === 'string' && cb.id ? cb.id : `tool-${++turn.seq}`;
          const toolName = typeof cb.name === 'string' ? cb.name : 'Tool';
          const initialInput =
            cb.input && typeof cb.input === 'object' && Object.keys(cb.input as object).length > 0
              ? (cb.input as Record<string, unknown>)
              : undefined;

          const classified = classifyClaudeTool(toolName, initialInput, turn.ctx.projectPath);
          if (classified.isSubagentSpawn) {
            turn.subagents.set(toolId, {
              name: classified.subagentLabel || 'Subagent',
              subagentId: toolId,
            });
          }

          const startedAtMs = Date.now();
          const stepTracker: StepTracker = {
            id: toolId,
            toolName,
            startedAtMs,
            parentToolUseId,
            subagentName: sub?.name ?? null,
            subagentId: sub?.subagentId ?? parentToolUseId,
            inputParsed: false,
            completed: false,
            diffs: null,
          };
          turn.steps.set(toolId, stepTracker);
          turn.activeBlocks.set(blockKey, {
            kind: 'tool_use',
            itemId: toolId,
            toolId,
            startedAtMs,
            text: '',
            messageId: currentMessageId,
            blockIndex: index,
            thinkingStarted: false,
            hasStreamedDelta: false,
            inputJsonBuffer: '',
            parentToolUseId,
            subagentName: sub?.name ?? null,
            subagentId: sub?.subagentId ?? parentToolUseId,
          });

          const step: Omit<StepItem, 'sessionId' | 'turnId'> = {
            id: toolId,
            toolCallId: toolId,
            parentToolUseId,
            subagentName: sub?.name ?? null,
            subagentId: sub?.subagentId ?? parentToolUseId,
            kind: classified.kind,
            toolName,
            verb: classified.verb,
            target: classified.target,
            note: classified.note,
            status: 'running',
            startedAt: new Date(startedAtMs).toISOString(),
            input: initialInput,
            cwd: classified.cwd ?? null,
          };
          turn.ctx.onEvent({ type: 'step_start', step });

          if (initialInput) {
            await claude.finalizeToolInput(turn, stepTracker, initialInput);
          }
        }
        return;
      }

      if (eventType === 'content_block_delta' && event.delta && typeof event.delta === 'object') {
        const index = typeof event.index === 'number' ? event.index : 0;
        const blockKey = `${parentKey}:${index}`;
        const block = turn.activeBlocks.get(blockKey);
        const currentMessageId =
          block?.messageId ?? turn.currentStreamMessageIdByParent.get(parentKey) ?? null;
        const delta = event.delta as Record<string, unknown>;
        const deltaType = typeof delta.type === 'string' ? delta.type : '';

        if (deltaType === 'thinking_delta' && typeof delta.thinking === 'string') {
          if (block && delta.thinking.length > 0) {
            if (!block.thinkingStarted) {
              block.thinkingStarted = true;
              turn.ctx.onEvent({
                type: 'thinking_start',
                itemId: block.itemId,
                parentToolUseId: block.parentToolUseId,
                subagentName: block.subagentName,
                subagentId: block.subagentId,
              });
            }
            block.hasStreamedDelta = true;
            claude.recordStreamedBlock(turn, parentKey, currentMessageId, index, 'thinking');
            block.text += delta.thinking;
            turn.ctx.onEvent({
              type: 'thinking_delta',
              itemId: block.itemId,
              delta: delta.thinking,
              parentToolUseId: block.parentToolUseId,
              subagentName: block.subagentName,
              subagentId: block.subagentId,
            });
          }
        } else if (deltaType === 'text_delta' && typeof delta.text === 'string') {
          if (block) {
            if (delta.text.length > 0) {
              block.hasStreamedDelta = true;
              claude.recordStreamedBlock(turn, parentKey, currentMessageId, index, 'text');
            }
            block.text += delta.text;
            if (!block.parentToolUseId) noteRootText(turn, currentMessageId);
            turn.ctx.onEvent({
              type: 'text_delta',
              itemId: block.itemId,
              delta: delta.text,
              parentToolUseId: block.parentToolUseId,
              subagentName: block.subagentName,
              subagentId: block.subagentId,
            });
          } else if (delta.text.length > 0) {
            // Defensive fallback if delta arrived without content_block_start
            claude.recordStreamedBlock(turn, parentKey, currentMessageId, index, 'text');
            if (!parentToolUseId) noteRootText(turn, currentMessageId);
            turn.ctx.onEvent({
              type: 'text_delta',
              delta: delta.text,
              parentToolUseId,
              subagentName: sub?.name ?? null,
              subagentId: sub?.subagentId ?? parentToolUseId,
            });
          }
        } else if (deltaType === 'input_json_delta' && typeof delta.partial_json === 'string') {
          if (block) {
            block.inputJsonBuffer += delta.partial_json;
          }
        }
        return;
      }

      if (eventType === 'content_block_stop') {
        const index = typeof event.index === 'number' ? event.index : 0;
        const blockKey = `${parentKey}:${index}`;
        const block = turn.activeBlocks.get(blockKey);
        if (!block) return;
        turn.activeBlocks.delete(blockKey);

        if (block.kind === 'thinking') {
          if (block.hasStreamedDelta) {
            claude.recordStreamedBlockText(
              turn,
              parentKey,
              block.messageId,
              'thinking',
              block.text,
            );
          }
          if (block.thinkingStarted) {
            turn.ctx.onEvent({
              type: 'thinking_end',
              itemId: block.itemId,
              durationMs: Math.max(0, Date.now() - block.startedAtMs),
            });
          }
        } else if (block.kind === 'text') {
          if (block.hasStreamedDelta) {
            claude.recordStreamedBlockText(turn, parentKey, block.messageId, 'text', block.text);
            if (!block.parentToolUseId && block.text.length > 0) {
              turn.lastRootText = block.text;
            }
            turn.ctx.onEvent({
              type: 'text_complete',
              itemId: block.itemId,
              text: block.text,
              parentToolUseId: block.parentToolUseId,
              subagentName: block.subagentName,
              subagentId: block.subagentId,
            });
          }
        } else if (block.kind === 'tool_use' && block.toolId && block.inputJsonBuffer.trim()) {
          const stepTracker = turn.steps.get(block.toolId);
          if (stepTracker) {
            try {
              const parsed = JSON.parse(block.inputJsonBuffer) as Record<string, unknown>;
              if (parsed && typeof parsed === 'object') {
                await claude.finalizeToolInput(turn, stepTracker, parsed);
              }
            } catch {
              // Final assistant message will reconcile full input if JSON was incomplete
            }
          }
        }
        return;
      }

      if (eventType === 'message_delta' && event.usage && typeof event.usage === 'object') {
        if (!parentToolUseId) {
          turn.lastRootCallUsage = mergeCallUsage(
            turn.lastRootCallUsage,
            event.usage as Record<string, unknown>,
          );
        }
        if (!parentToolUseId && proc.knownContextWindow && turn.lastRootCallUsage) {
          const usage = extractContextUsageFromMessageUsage(
            turn.lastRootCallUsage,
            proc.knownContextWindow,
          );
          if (usage) {
            turn.ctx.onEvent({ type: 'context_usage', usage });
          }
        }
        return;
      }

      return;
    }

    // ------------------------------------------------------------------------
    // 3. Finalized Assistant message (reconciles non-streamed / subagent blocks)
    // ------------------------------------------------------------------------
    if (msgType === 'assistant' && msg.message && typeof msg.message === 'object') {
      const inner = msg.message as Record<string, unknown>;
      const messageId = typeof inner.id === 'string' ? inner.id : null;
      const parentKey = parentToolUseId ?? 'root';
      const sub = claude.lookupSubagent(turn, parentToolUseId);

      if (typeof inner.model === 'string' && !parentToolUseId) {
        turn.modelUsed = claudeModelUsed(proc, inner.model);
        proc.currentModel = inner.model;
      }
      // Claude Code's own notices ("<synthetic>") come from no model.
      if (typeof inner.model === 'string' && parentToolUseId && !inner.model.startsWith('<'))
        claude.noteSubagentModel(proc, turn, parentToolUseId, { answered: inner.model });

      // Whole assistant messages (no streaming) carry the usage of one model call.
      // Only fill in when stream events did not already report this call.
      if (
        !parentToolUseId &&
        inner.usage &&
        typeof inner.usage === 'object' &&
        (!messageId || turn.currentStreamMessageIdByParent.get('root') !== messageId)
      ) {
        turn.lastRootCallUsage = mergeCallUsage(null, inner.usage as Record<string, unknown>);
      }

      if (typeof msg.error === 'string' && msg.error) {
        if (msg.error === 'rate_limit') {
          // Claude Code's refused reply says no reset: the refusal it announced (in this turn or an earlier one) does.
          // With none on record, or one whose reset has passed, it is a refusal with no known time (a server's own
          // throttle, an organisation's rule).
          turn.rateLimited = true;
          const refusal = refusalNow(proc.limitRefusal);
          turn.ctx.onEvent({
            type: 'rate_limit',
            rateLimit: refusal
              ? { ...refusal, raw: msg }
              : { message: 'Claude Code rate limit reached', raw: msg },
          });
        } else {
          turn.ctx.onEvent({
            type: 'error',
            message: redactSecrets(
              `Claude Code error: ${msg.error}`,
              claudeSecrets(turn.ctx.litellm),
            ),
            fatal: false,
            raw: msg,
          });
        }
      }

      const content = Array.isArray(inner.content) ? inner.content : [];
      for (let blockIdx = 0; blockIdx < content.length; blockIdx++) {
        const rawBlock = content[blockIdx];
        if (!rawBlock || typeof rawBlock !== 'object') continue;
        const block = rawBlock as Record<string, unknown>;
        const bType = typeof block.type === 'string' ? block.type : '';

        if (bType === 'tool_use') {
          const toolId = typeof block.id === 'string' && block.id ? block.id : `tool-${++turn.seq}`;
          const toolName = typeof block.name === 'string' ? block.name : 'Tool';
          const input =
            block.input && typeof block.input === 'object'
              ? (block.input as Record<string, unknown>)
              : {};

          let tracker = turn.steps.get(toolId);
          if (!tracker) {
            const classified = classifyClaudeTool(toolName, input, turn.ctx.projectPath);
            if (classified.isSubagentSpawn) {
              turn.subagents.set(toolId, {
                name: classified.subagentLabel || 'Subagent',
                subagentId: toolId,
              });
            }
            const startedAtMs = Date.now();
            tracker = {
              id: toolId,
              toolName,
              startedAtMs,
              parentToolUseId,
              subagentName: sub?.name ?? null,
              subagentId: sub?.subagentId ?? parentToolUseId,
              inputParsed: false,
              completed: false,
              diffs: null,
            };
            turn.steps.set(toolId, tracker);
            turn.ctx.onEvent({
              type: 'step_start',
              step: {
                id: toolId,
                toolCallId: toolId,
                parentToolUseId,
                subagentName: sub?.name ?? null,
                subagentId: sub?.subagentId ?? parentToolUseId,
                kind: classified.kind,
                toolName,
                verb: classified.verb,
                target: classified.target,
                note: classified.note,
                status: 'running',
                startedAt: new Date(startedAtMs).toISOString(),
                input,
                cwd: classified.cwd ?? null,
              },
            });
          }

          if (!tracker.inputParsed) {
            await claude.finalizeToolInput(turn, tracker, input);
          }
        } else if (
          bType === 'thinking' &&
          typeof block.thinking === 'string' &&
          block.thinking &&
          !claude.wasBlockAlreadyStreamed(
            turn,
            parentKey,
            messageId,
            blockIdx,
            'thinking',
            block.thinking,
          )
        ) {
          claude.recordStreamedBlock(turn, parentKey, messageId, blockIdx, 'thinking');
          claude.recordStreamedBlockText(turn, parentKey, messageId, 'thinking', block.thinking);
          const itemId = `think-${++turn.seq}`;
          turn.ctx.onEvent({
            type: 'thinking_start',
            itemId,
            parentToolUseId,
            subagentName: sub?.name ?? null,
            subagentId: sub?.subagentId ?? parentToolUseId,
          });
          turn.ctx.onEvent({
            type: 'thinking_delta',
            itemId,
            delta: block.thinking,
            parentToolUseId,
            subagentName: sub?.name ?? null,
            subagentId: sub?.subagentId ?? parentToolUseId,
          });
          turn.ctx.onEvent({
            type: 'thinking_end',
            itemId,
            durationMs: 0,
          });
        } else if (
          bType === 'text' &&
          typeof block.text === 'string' &&
          block.text &&
          !claude.wasBlockAlreadyStreamed(turn, parentKey, messageId, blockIdx, 'text', block.text)
        ) {
          claude.recordStreamedBlock(turn, parentKey, messageId, blockIdx, 'text');
          claude.recordStreamedBlockText(turn, parentKey, messageId, 'text', block.text);
          const itemId = `text-${++turn.seq}`;
          if (!parentToolUseId) {
            turn.lastRootText = block.text;
            noteRootText(turn, messageId);
          }
          turn.ctx.onEvent({
            type: 'text_delta',
            itemId,
            delta: block.text,
            parentToolUseId,
            subagentName: sub?.name ?? null,
            subagentId: sub?.subagentId ?? parentToolUseId,
          });
          turn.ctx.onEvent({
            type: 'text_complete',
            itemId,
            text: block.text,
            parentToolUseId,
            subagentName: sub?.name ?? null,
            subagentId: sub?.subagentId ?? parentToolUseId,
          });
        }
      }
      return;
    }

    // ------------------------------------------------------------------------
    // 4. User message (tool_result blocks completing tool calls)
    // ------------------------------------------------------------------------
    if (msgType === 'user' && msg.message && typeof msg.message === 'object') {
      const inner = msg.message as Record<string, unknown>;
      const content = Array.isArray(inner.content) ? inner.content : [];
      const extraResult = msg.tool_use_result as Record<string, unknown> | undefined;

      for (const rawBlock of content) {
        if (!rawBlock || typeof rawBlock !== 'object') continue;
        const block = rawBlock as Record<string, unknown>;
        if (block.type !== 'tool_result') continue;

        const toolUseId = typeof block.tool_use_id === 'string' ? block.tool_use_id : '';
        const tracker = turn.steps.get(toolUseId);
        if (!tracker || tracker.completed) continue;

        tracker.completed = true;
        let output = extractToolResultText(block.content);
        if (!output && extraResult && typeof extraResult === 'object') {
          const stdout = typeof extraResult.stdout === 'string' ? extraResult.stdout : '';
          const stderr = typeof extraResult.stderr === 'string' ? extraResult.stderr : '';
          output = [stdout, stderr].filter(Boolean).join('\n');
        }
        output = redactSecrets(output, claudeSecrets(turn.ctx.litellm));

        const isError = Boolean(block.is_error);
        if (typeof extraResult?.resolvedModel === 'string' && extraResult.resolvedModel)
          claude.noteSubagentModel(proc, turn, toolUseId, { asked: extraResult.resolvedModel });
        // A subagent that ran in the foreground is done once its Agent tool call returns.
        const spawned = turn.subagents.get(toolUseId);
        if (
          spawned?.subagentId &&
          proc.reportedAgents.has(spawned.subagentId) &&
          !proc.backgroundTasks.has(spawned.subagentId)
        ) {
          claude.endReportedAgent(proc, turn, spawned.subagentId);
        }
        if (!tracker.parentToolUseId) {
          const plan = claude.planTrackerFor(turn.ctx.sessionId);
          if (trackClaudePlanResult(plan, toolUseId, extraResult, output, isError)) {
            turn.ctx.onEvent({ type: 'plan_updated', plan: claudePlanState(plan) });
          }
        }
        const completedAt = new Date().toISOString();
        const durationMs = Math.max(0, Date.now() - tracker.startedAtMs);

        turn.ctx.onEvent({
          type: 'step_complete',
          stepId: tracker.id,
          patch: {
            status: isError ? 'failed' : 'completed',
            output,
            error: isError ? output || 'Tool failed' : null,
            completedAt,
            durationMs,
            exitCode:
              extraResult && typeof extraResult.exitCode === 'number'
                ? extraResult.exitCode
                : undefined,
          },
        });
      }
      return;
    }

    // ------------------------------------------------------------------------
    // 5. Tool progress events
    // ------------------------------------------------------------------------
    if (msgType === 'tool_progress') {
      const toolUseId = typeof msg.tool_use_id === 'string' ? msg.tool_use_id : '';
      const tracker = turn.steps.get(toolUseId);
      if (tracker && !tracker.completed) {
        const elapsedSec =
          typeof msg.elapsed_time_seconds === 'number' ? msg.elapsed_time_seconds : undefined;
        turn.ctx.onEvent({
          type: 'step_update',
          stepId: tracker.id,
          patch: {
            durationMs: elapsedSec !== undefined ? Math.round(elapsedSec * 1000) : undefined,
          },
        });
      }
      return;
    }

    // ------------------------------------------------------------------------
    // 7. Result message (turn completion!)
    // ------------------------------------------------------------------------
    if (msgType === 'result') {
      const sid = typeof msg.session_id === 'string' ? msg.session_id : null;
      if (sid && !proc.externalSessionId) {
        proc.externalSessionId = sid;
        turn.ctx.onEvent({
          type: 'external_session_id',
          externalSessionId: sid,
        });
      }

      for (const used of claudeTokensUsed(msg, (model) => claudeTokenSource(proc, model)))
        turn.ctx.onEvent(used);

      // Claude Code also ends what it did by itself about a background task with a result, and that can come before it
      // takes the message this reply answers: always in a reopened chat whose subagent was cut off (checked with
      // 2.1.358). The reply's own result follows.
      const origin = msg.origin as { kind?: unknown } | undefined;
      if (origin?.kind === 'task-notification' && !turn.resumed && !turn.interrupted) return;

      // The result's usage is the SUM of every model call in the turn, not the
      // context size. Use the last main-agent call for the count; the result only
      // tells us the model's context window.
      const usage = extractContextUsageFromResult(
        msg,
        proc.knownContextWindow,
        proc.configuredContextWindow,
        turn.lastRootCallUsage,
      );
      if (usage) {
        proc.knownContextWindow = usage.maxTokens;
        turn.ctx.onEvent({ type: 'context_usage', usage });
      }

      const subtype = typeof msg.subtype === 'string' ? msg.subtype : 'success';
      const isError = Boolean(msg.is_error) || subtype !== 'success';
      const resultText = typeof msg.result === 'string' ? msg.result : '';
      const errorsList = Array.isArray(msg.errors)
        ? msg.errors.filter((e): e is string => typeof e === 'string')
        : [];

      let finalStatus: TurnStatus = 'completed';
      let errorMessage: string | undefined;

      if (turn.interrupted) {
        finalStatus = 'interrupted';
      } else if (turn.rateLimited && isError) {
        finalStatus = 'rate_limited';
        errorMessage = errorsList.join('; ') || resultText || 'Rate limit reached';
      } else if (isError) {
        finalStatus = 'failed';
        errorMessage =
          errorsList.join('; ') || resultText || `Claude Code turn ended with ${subtype}`;
      }

      claude.settleTurn(proc, turn, {
        status: finalStatus,
        answerText: !isError && resultText ? resultText : turn.lastRootText,
        errorMessage,
        raw: msg,
      });
    }
  }

  return { handleSdkMessage };
}

export interface ClaudeSdkMessages {
  handleSdkMessage(proc: SessionProcess, msg: Record<string, unknown>): Promise<void>;
}
