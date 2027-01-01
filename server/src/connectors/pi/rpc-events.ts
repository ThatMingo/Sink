// Turning Pi's live events into Sink's turn events: text, thinking, steps, usage, the end of a turn.
import crypto from 'node:crypto';
import type { FileDiff, StepItem, StepStatus, TurnStatus } from '@sink/shared';
import {
  classifyPiTool,
  extractLastNonEmptyLine,
  extractTextFromPiContent,
  extractToolResultText,
  isRateLimitMessage,
  piFileDiff,
  piReportEvent,
} from './events.js';
import { type PiSessionEntry, piUserMessageId, toIsoTimestamp } from './session-files.js';
import type { ActiveTurnState, PiManagedProcess, TrackedStep } from './types.js';
import { cutShortMessage, piModelName } from './models.js';
import { piErrorWords } from './error-words.js';
import type { PiRuntime } from './runtime.js';
import { providerName } from '../harness-providers.js';

/** The error in Pi's retry news, in the same words as the error itself. */
function retryWords(turn: ActiveTurnState, message: string | undefined): string | undefined {
  return message && piErrorWords(message, turn.errorProvider, turn.ctx.litellm.providers);
}

export function createPiRpcEvents(pi: PiRuntime): PiRpcEvents {
  // --------------------------------------------------------------------------
  // Pi Streaming RPC Event Handling
  // --------------------------------------------------------------------------

  function handleRpcEvent(proc: PiManagedProcess, event: Record<string, unknown>): void {
    const type = typeof event.type === 'string' ? event.type : '';
    proc.lastActivityMs = Date.now();
    proc.lastActivityAt = new Date(proc.lastActivityMs).toISOString();

    if (type === 'agent_start' && !proc.activeTurn && proc.lastTurn) {
      const previous = proc.lastTurn;
      previous.settled = false;
      previous.aborted = false;
      previous.hadFatalError = false;
      previous.hadRateLimit = false;
      previous.answerText = '';
      previous.sawAgentEnd = false;
      proc.activeTurn = previous;
      previous.ctx.onEvent({ type: 'turn_resumed' });
    }
    const turn = proc.activeTurn;

    if (type === 'entry_appended' || type === 'custom' || type === 'custom_message') {
      const entry = (type === 'entry_appended' ? event.entry : event) as PiSessionEntry | undefined;
      const owner = turn ?? proc.lastTurn;
      const report =
        entry && piReportEvent(entry, toIsoTimestamp(entry.timestamp, proc.lastActivityAt));
      if (owner && report)
        owner.ctx.onEvent({ type: 'harness_event', event: report, inWork: true });
      return;
    }

    if (type === 'agent_start') {
      proc.isStreaming = true;
      proc.working = true;
      if (turn) {
        turn.sawAgentStart = true;
        turn.sawAgentEnd = false;
        if (turn.handledCheckTimer) {
          clearTimeout(turn.handledCheckTimer);
          turn.handledCheckTimer = null;
        }
      }
      return;
    }

    if (type === 'turn_start') {
      if (turn) {
        turn.sawAgentStart = true;
        turn.sawAgentEnd = false;
      }
      return;
    }

    if (type === 'message_start') {
      if (!turn) return;
      const msg = event.message as Record<string, unknown> | undefined;
      if (msg?.role === 'assistant') {
        if (turn.answerText) turn.ctx.onEvent({ type: 'text_boundary' });
        turn.answerText = '';
        turn.currentTextItemId = `pi-text-${crypto.randomUUID().slice(0, 8)}`;
        turn.currentTextAccum = '';
        if (typeof msg.model === 'string' && msg.model) {
          turn.currentModel = msg.model;
          proc.currentModel = msg.model;
          if (typeof msg.provider === 'string' && msg.provider) proc.currentProvider = msg.provider;
        }
      }
      return;
    }

    if (type === 'message_update') {
      if (!turn) return;
      const sub = (event.assistantMessageEvent || event) as Record<string, unknown>;
      const subType = typeof sub.type === 'string' ? sub.type : '';

      if (subType === 'thinking_start') {
        const itemId = `pi-think-${crypto.randomUUID().slice(0, 8)}`;
        turn.currentThinkingItemId = itemId;
        turn.currentThinkingStartedAtMs = Date.now();
        turn.ctx.onEvent({ type: 'thinking_start', itemId });
        return;
      }

      if (subType === 'thinking_delta') {
        const delta = typeof sub.delta === 'string' ? sub.delta : '';
        if (!delta) return;
        if (!turn.currentThinkingItemId) {
          turn.currentThinkingItemId = `pi-think-${crypto.randomUUID().slice(0, 8)}`;
          turn.currentThinkingStartedAtMs = Date.now();
          turn.ctx.onEvent({ type: 'thinking_start', itemId: turn.currentThinkingItemId });
        }
        turn.ctx.onEvent({
          type: 'thinking_delta',
          itemId: turn.currentThinkingItemId,
          delta,
        });
        return;
      }

      if (subType === 'thinking_end') {
        if (turn.currentThinkingItemId) {
          const dur =
            turn.currentThinkingStartedAtMs !== null
              ? Math.max(0, Date.now() - turn.currentThinkingStartedAtMs)
              : undefined;
          turn.ctx.onEvent({
            type: 'thinking_end',
            itemId: turn.currentThinkingItemId,
            durationMs: dur,
          });
          turn.currentThinkingItemId = null;
          turn.currentThinkingStartedAtMs = null;
        }
        return;
      }

      if (subType === 'text_start') {
        if (turn.currentThinkingItemId) {
          const dur =
            turn.currentThinkingStartedAtMs !== null
              ? Math.max(0, Date.now() - turn.currentThinkingStartedAtMs)
              : undefined;
          turn.ctx.onEvent({
            type: 'thinking_end',
            itemId: turn.currentThinkingItemId,
            durationMs: dur,
          });
          turn.currentThinkingItemId = null;
          turn.currentThinkingStartedAtMs = null;
        }
        turn.currentTextItemId = `pi-text-${crypto.randomUUID().slice(0, 8)}`;
        turn.currentTextAccum = '';
        return;
      }

      if (subType === 'text_delta') {
        const delta = typeof sub.delta === 'string' ? sub.delta : '';
        if (!delta) return;
        if (turn.currentThinkingItemId) {
          const dur =
            turn.currentThinkingStartedAtMs !== null
              ? Math.max(0, Date.now() - turn.currentThinkingStartedAtMs)
              : undefined;
          turn.ctx.onEvent({
            type: 'thinking_end',
            itemId: turn.currentThinkingItemId,
            durationMs: dur,
          });
          turn.currentThinkingItemId = null;
          turn.currentThinkingStartedAtMs = null;
        }
        if (!turn.currentTextItemId) {
          turn.currentTextItemId = `pi-text-${crypto.randomUUID().slice(0, 8)}`;
        }
        turn.currentTextAccum += delta;
        turn.answerText = turn.currentTextAccum;
        turn.ctx.onEvent({
          type: 'text_delta',
          itemId: turn.currentTextItemId,
          delta,
        });
        return;
      }

      if (subType === 'text_end') {
        const finalContent =
          typeof sub.content === 'string' && sub.content.length > 0
            ? sub.content
            : turn.currentTextAccum;
        if (finalContent) {
          turn.answerText = finalContent;
          turn.ctx.onEvent({
            type: 'text_complete',
            itemId: turn.currentTextItemId || undefined,
            text: finalContent,
          });
        }
        return;
      }

      if (subType === 'error') {
        const errMsg =
          typeof sub.reason === 'string'
            ? sub.reason
            : typeof sub.error === 'string'
              ? sub.error
              : 'Pi model error';
        if (isRateLimitMessage(errMsg)) {
          turn.hadRateLimit = true;
          turn.ctx.onEvent({
            type: 'rate_limit',
            rateLimit: { message: errMsg, raw: sub },
          });
        } else {
          turn.hadFatalError = true;
          turn.ctx.onEvent({ type: 'error', message: errMsg, raw: sub });
        }
      }
      return;
    }

    if (type === 'message_end') {
      const custom = event.message as PiSessionEntry | undefined;
      if (custom && event.message && (event.message as { role?: string }).role === 'custom') {
        const owner = turn ?? proc.lastTurn;
        const report = piReportEvent({ ...custom, type: 'custom_message' }, proc.lastActivityAt);
        if (owner && report)
          owner.ctx.onEvent({ type: 'harness_event', event: report, inWork: true });
        return;
      }
      if (!turn) return;
      if (turn.currentThinkingItemId) {
        const dur =
          turn.currentThinkingStartedAtMs !== null
            ? Math.max(0, Date.now() - turn.currentThinkingStartedAtMs)
            : undefined;
        turn.ctx.onEvent({
          type: 'thinking_end',
          itemId: turn.currentThinkingItemId,
          durationMs: dur,
        });
        turn.currentThinkingItemId = null;
        turn.currentThinkingStartedAtMs = null;
      }

      const msg = event.message as Record<string, unknown> | undefined;
      if (msg?.role === 'user' && !turn.nativeUserId) {
        const timestamp =
          typeof msg.timestamp === 'number' || typeof msg.timestamp === 'string'
            ? msg.timestamp
            : undefined;
        turn.nativeUserId = piUserMessageId(timestamp);
        if (turn.nativeUserId)
          turn.ctx.onEvent({ type: 'external_turn_id', externalTurnId: turn.nativeUserId });
      }
      if (msg?.role === 'assistant') {
        if (typeof msg.model === 'string' && msg.model) {
          turn.currentModel = msg.model;
          proc.currentModel = msg.model;
          if (typeof msg.provider === 'string' && msg.provider) proc.currentProvider = msg.provider;
        }

        // If text wasn't streamed incrementally, emit text_complete from message.content
        if (!turn.currentTextAccum && msg.content) {
          const text = extractTextFromPiContent(msg.content);
          if (text.trim()) {
            turn.answerText = text;
            turn.ctx.onEvent({
              type: 'text_complete',
              itemId: turn.currentTextItemId || undefined,
              text,
            });
          }
        }

        // Pi names the provider and the model apart; Sink's list has them as one name.
        const contextWindow = pi.getModelContextWindow(piModelName(msg.provider, msg.model));
        let usedTokens = 0;
        // Report real token/context usage only when Pi reports it
        const usage = msg.usage as Record<string, unknown> | undefined;
        if (usage && typeof usage === 'object') {
          const input = typeof usage.input === 'number' ? usage.input : 0;
          const output = typeof usage.output === 'number' ? usage.output : 0;
          const cacheRead = typeof usage.cacheRead === 'number' ? usage.cacheRead : 0;
          const cacheWrite = typeof usage.cacheWrite === 'number' ? usage.cacheWrite : 0;
          const total =
            typeof usage.totalTokens === 'number'
              ? usage.totalTokens
              : input + output + cacheRead + cacheWrite;
          usedTokens = total;
          // What this model call used, for the Usage Panel: only a Settings → Providers provider's (Pi names it
          // `sink-<id>`); a provider of the owner's own in Pi's files is not Sink's to count.
          const sinkProvider = turn.ctx.litellm.providers?.find(
            (p) => providerName(p) === msg.provider,
          );
          if (sinkProvider)
            turn.ctx.onEvent({
              type: 'tokens_used',
              source: { kind: 'provider', providerId: sinkProvider.id },
              tokens: { input, cacheRead, cacheWrite, output },
            });
          if (total > 0 && contextWindow) {
            turn.ctx.onEvent({
              type: 'context_usage',
              usage: {
                usedTokens: total,
                maxTokens: contextWindow,
                percentage: Math.min(100, Math.round((total / contextWindow) * 1000) / 10),
                inputTokens: input || undefined,
                outputTokens: output || undefined,
                cachedTokens: cacheRead || undefined,
                updatedAt: new Date().toISOString(),
              },
            });
          }
        }

        // Pi may still go on by itself (it compacts and tries again), so this is only said once it has settled.
        turn.cutShort =
          msg.stopReason === 'length'
            ? cutShortMessage(Boolean(turn.answerText.trim()), usedTokens, contextWindow)
            : null;

        if (msg.stopReason === 'error' || typeof msg.errorMessage === 'string') {
          const raw =
            typeof msg.errorMessage === 'string' && msg.errorMessage.trim()
              ? msg.errorMessage.trim()
              : 'Pi assistant turn ended with an error.';
          const errMsg = piErrorWords(raw, msg.provider, turn.ctx.litellm.providers);
          turn.errorProvider = msg.provider;
          if (isRateLimitMessage(raw)) {
            turn.hadRateLimit = true;
            turn.ctx.onEvent({
              type: 'rate_limit',
              rateLimit: { message: errMsg, raw: msg },
            });
          } else {
            turn.hadFatalError = true;
            turn.ctx.onEvent({ type: 'error', message: errMsg, raw: msg });
          }
        }
      }
      return;
    }

    if (type === 'tool_execution_start') {
      if (!turn) return;
      if (turn.currentThinkingItemId) {
        const dur =
          turn.currentThinkingStartedAtMs !== null
            ? Math.max(0, Date.now() - turn.currentThinkingStartedAtMs)
            : undefined;
        turn.ctx.onEvent({
          type: 'thinking_end',
          itemId: turn.currentThinkingItemId,
          durationMs: dur,
        });
        turn.currentThinkingItemId = null;
        turn.currentThinkingStartedAtMs = null;
      }

      const toolCallId =
        typeof event.toolCallId === 'string' && event.toolCallId
          ? event.toolCallId
          : crypto.randomUUID();
      const toolName = typeof event.toolName === 'string' ? event.toolName : 'tool';
      const args =
        event.args && typeof event.args === 'object'
          ? (event.args as Record<string, unknown>)
          : event.input && typeof event.input === 'object'
            ? (event.input as Record<string, unknown>)
            : undefined;

      const classified = classifyPiTool(toolName, args, proc.projectPath);
      const startedAtMs = Date.now();
      const stepId = toolCallId;

      if (classified.kind === 'subagent') {
        turn.activeSubagentToolCallIds.push(toolCallId);
      }

      const tracked: TrackedStep = {
        stepId,
        toolCallId,
        toolName,
        kind: classified.kind,
        startedAtMs,
        input: args,
        lastOutputText: '',
        target: classified.target,
        subagentName: classified.subagentName,
        subagentId: classified.subagentId,
        parentToolUseId: null,
      };
      turn.stepsByToolCallId.set(toolCallId, tracked);

      turn.ctx.onEvent({
        type: 'step_start',
        step: {
          id: stepId,
          toolCallId,
          kind: classified.kind,
          toolName,
          verb: classified.verb,
          target: classified.target,
          cwd: classified.cwd,
          subagentName: classified.subagentName,
          subagentId: classified.subagentId,
          status: 'running',
          startedAt: new Date(startedAtMs).toISOString(),
          input: args,
        },
      });
      return;
    }

    if (type === 'tool_execution_update') {
      if (!turn) return;
      const toolCallId = typeof event.toolCallId === 'string' ? event.toolCallId : '';
      const tracked = toolCallId ? turn.stepsByToolCallId.get(toolCallId) : undefined;
      if (!tracked) return;

      const partialObj =
        event.partialResult && typeof event.partialResult === 'object'
          ? (event.partialResult as Record<string, unknown>)
          : event.result && typeof event.result === 'object'
            ? (event.result as Record<string, unknown>)
            : undefined;
      const details =
        partialObj?.details && typeof partialObj.details === 'object'
          ? (partialObj.details as Record<string, unknown>)
          : undefined;

      // Parse native `@tintinweb/pi-subagents` `AgentDetails` from `partialResult.details`
      if (tracked.kind === 'subagent' && details) {
        const agentId =
          typeof details.agentId === 'string' && details.agentId.trim()
            ? details.agentId.trim()
            : undefined;
        const agentType =
          typeof details.subagentType === 'string' && details.subagentType.trim()
            ? details.subagentType.trim()
            : typeof details.agentType === 'string' && details.agentType.trim()
              ? details.agentType.trim()
              : typeof details.displayName === 'string' && details.displayName.trim()
                ? details.displayName.trim()
                : undefined;
        const description =
          typeof details.description === 'string' && details.description.trim()
            ? details.description.trim()
            : undefined;
        const toolUses = typeof details.toolUses === 'number' ? details.toolUses : undefined;
        const tokens =
          typeof details.tokens === 'string' && details.tokens.trim()
            ? details.tokens.trim()
            : undefined;
        const statusLabel =
          typeof details.status === 'string' && details.status.trim()
            ? details.status.trim()
            : undefined;
        const activity =
          typeof details.activity === 'string' && details.activity.trim()
            ? details.activity.trim()
            : undefined;

        const patch: Partial<StepItem> = {};
        let hasPatch = false;

        if (agentId && agentId !== tracked.subagentId) {
          tracked.subagentId = agentId;
          patch.subagentId = agentId;
          hasPatch = true;
        }
        if (agentType && agentType !== tracked.subagentName) {
          tracked.subagentName = agentType;
          patch.subagentName = agentType;
          hasPatch = true;
        }
        if (description && !tracked.target) {
          tracked.target = description;
          patch.target = description;
          hasPatch = true;
        }

        const noteParts: string[] = [];
        if (typeof toolUses === 'number') {
          noteParts.push(`${toolUses} ${toolUses === 1 ? 'tool' : 'tools'}`);
        }
        if (tokens) {
          noteParts.push(tokens);
        }
        if (activity) {
          noteParts.push(activity);
        } else if (statusLabel && statusLabel !== 'running') {
          noteParts.push(statusLabel);
        }
        const liveNote = noteParts.join(' · ');
        if (liveNote && liveNote !== tracked.lastLiveNote) {
          tracked.lastLiveNote = liveNote;
          patch.note = liveNote;
          hasPatch = true;
        }

        if (hasPatch) {
          turn.ctx.onEvent({
            type: 'step_update',
            stepId: tracked.stepId,
            patch,
          });
        }

        const activityLine = activity || liveNote;
        if (activityLine && activityLine !== tracked.lastActivityLine) {
          tracked.lastActivityLine = activityLine;
          turn.ctx.onEvent({
            type: 'step_output_delta',
            stepId: tracked.stepId,
            delta: `${activityLine}\n`,
            liveLine: activityLine,
          });
        }
        return;
      }

      const fullText = extractToolResultText(event.partialResult ?? event.result);
      if (fullText) {
        const delta = fullText.startsWith(tracked.lastOutputText)
          ? fullText.slice(tracked.lastOutputText.length)
          : fullText;
        tracked.lastOutputText = fullText;
        if (delta) {
          turn.ctx.onEvent({
            type: 'step_output_delta',
            stepId: tracked.stepId,
            delta,
            liveLine: extractLastNonEmptyLine(fullText),
          });
          if (tracked.kind === 'subagent' && tracked.subagentName) {
            turn.ctx.onEvent({
              type: 'text_delta',
              itemId: `${tracked.stepId}-subtext`,
              delta,
              parentToolUseId: tracked.toolCallId,
              subagentName: tracked.subagentName,
              subagentId: tracked.subagentId || tracked.toolCallId,
            });
          }
        }
      }
      return;
    }

    if (type === 'tool_execution_end') {
      if (!turn) return;
      const toolCallId = typeof event.toolCallId === 'string' ? event.toolCallId : '';
      const tracked = toolCallId ? turn.stepsByToolCallId.get(toolCallId) : undefined;
      if (!tracked) return;
      // It is over: a later question can't be about it.
      tracked.asked = true;

      if (tracked.kind === 'subagent') {
        const idx = turn.activeSubagentToolCallIds.lastIndexOf(toolCallId);
        if (idx >= 0) turn.activeSubagentToolCallIds.splice(idx, 1);
      }

      const isError = Boolean(event.isError);
      const outputText = extractToolResultText(event.result) || tracked.lastOutputText;
      const resultObj =
        event.result && typeof event.result === 'object'
          ? (event.result as Record<string, unknown>)
          : undefined;
      const details =
        resultObj?.details && typeof resultObj.details === 'object'
          ? (resultObj.details as Record<string, unknown>)
          : undefined;

      const status: StepStatus = isError
        ? /denied by user|approval was not granted|blocked by pi-kit permissions/i.test(outputText)
          ? 'denied'
          : 'failed'
        : 'completed';

      let diff: FileDiff | undefined;
      if (details && typeof details.diff === 'string' && tracked.target) {
        diff = piFileDiff(tracked.target, details);
      }

      const exitCode = typeof details?.exitCode === 'number' ? details.exitCode : undefined;
      const completedAtMs = Date.now();

      turn.ctx.onEvent({
        type: 'step_complete',
        stepId: tracked.stepId,
        patch: {
          status,
          completedAt: new Date(completedAtMs).toISOString(),
          durationMs: Math.max(0, completedAtMs - tracked.startedAtMs),
          output: outputText || null,
          error: isError ? outputText || 'Tool execution failed' : null,
          diff: diff ?? null,
          additions: diff?.additions,
          deletions: diff?.deletions,
          exitCode: exitCode ?? null,
        },
      });
      return;
    }

    if (type === 'turn_end') {
      // A Pi model turn ends inside a run. Only the root agent_end followed by
      // agent_settled closes the RPC run; earlier/nested settles cannot close it.
      if (turn) turn.sawAgentEnd = false;
      return;
    }

    // Pi's names today, and the ones it used before (`auto_…`). Sink passes them on under one name.
    if (type === 'compaction_start' || type === 'auto_compaction_start') {
      proc.isCompacting = true;
      if (turn) {
        turn.ctx.onEvent({
          type: 'harness_event',
          event: {
            id: crypto.randomUUID(),
            type: 'auto_compaction_start',
            label: 'Compacting context…',
            detail: typeof event.reason === 'string' ? event.reason : undefined,
            timestamp: new Date().toISOString(),
            raw: event,
          },
        });
      }
      return;
    }

    if (type === 'compaction_end' || type === 'auto_compaction_end') {
      proc.isCompacting = false;
      if (turn) {
        turn.ctx.onEvent({
          type: 'harness_event',
          event: {
            id: crypto.randomUUID(),
            type: 'auto_compaction_end',
            label:
              event.aborted || event.errorMessage
                ? 'Context compaction aborted'
                : 'Context compacted',
            detail: typeof event.errorMessage === 'string' ? event.errorMessage : undefined,
            timestamp: new Date().toISOString(),
            raw: event,
          },
        });
        // How full the window is now, by Pi's own estimate, until the next answer brings the real count.
        const after = (event.result as { estimatedTokensAfter?: unknown } | null | undefined)
          ?.estimatedTokensAfter;
        const window = pi.getModelContextWindow(
          turn.ctx.model?.trim() || pi.resolveDefaultPiModel(turn.ctx.litellm),
        );
        if (!event.aborted && typeof after === 'number' && after > 0 && window)
          turn.ctx.onEvent({
            type: 'context_usage',
            usage: {
              usedTokens: after,
              maxTokens: window,
              percentage: Math.min(100, Math.round((after / window) * 1000) / 10),
              updatedAt: new Date().toISOString(),
            },
          });
      }
      return;
    }

    if (type === 'auto_retry_start') {
      proc.isRetrying = true;
      if (turn) {
        const attempt = typeof event.attempt === 'number' ? event.attempt : undefined;
        const maxAttempts = typeof event.maxAttempts === 'number' ? event.maxAttempts : undefined;
        const raw = typeof event.errorMessage === 'string' ? event.errorMessage : undefined;
        const errMsg = retryWords(turn, raw);
        if (raw && isRateLimitMessage(raw)) {
          turn.ctx.onEvent({
            type: 'rate_limit',
            rateLimit: {
              message: errMsg ?? raw,
              retryAfterSeconds:
                typeof event.delayMs === 'number' ? Math.ceil(event.delayMs / 1000) : undefined,
              raw: event,
            },
          });
        }
        turn.ctx.onEvent({
          type: 'harness_event',
          event: {
            id: crypto.randomUUID(),
            type: 'auto_retry_start',
            label:
              attempt && maxAttempts
                ? `Retrying (${attempt}/${maxAttempts})…`
                : 'Retrying request…',
            detail: errMsg,
            timestamp: new Date().toISOString(),
            raw: event,
          },
        });
      }
      return;
    }

    if (type === 'auto_retry_end') {
      proc.isRetrying = false;
      if (turn) {
        turn.ctx.onEvent({
          type: 'harness_event',
          event: {
            id: crypto.randomUUID(),
            type: 'auto_retry_end',
            label: event.success ? 'Retry succeeded' : 'Retry failed',
            detail: retryWords(
              turn,
              typeof event.finalError === 'string' ? event.finalError : undefined,
            ),
            timestamp: new Date().toISOString(),
            raw: event,
          },
        });
      }
      return;
    }

    if (type === 'extension_error') {
      const errMsg = typeof event.error === 'string' ? event.error : 'Pi extension error';
      if (proc.startupExtensionErrors.length < 20) {
        proc.startupExtensionErrors.push(errMsg);
      }
      if (turn) {
        turn.ctx.onEvent({
          type: 'harness_event',
          event: {
            id: crypto.randomUUID(),
            type: 'extension_error',
            label: 'Pi extension error',
            detail: errMsg,
            timestamp: new Date().toISOString(),
            raw: event,
          },
        });
      }
      return;
    }

    if (type === 'agent_end') {
      // SINK-22 / SINK-WEB.md §3: Wait strictly for `agent_settled`, not `agent_end`.
      // Auto-retry, auto-compaction, or follow-up work may still run before `agent_settled`.
      if (turn) {
        turn.sawAgentEnd = true;
      }
      return;
    }

    if (type === 'agent_settled') {
      if (turn?.sawAgentStart && !turn.sawAgentEnd && !turn.aborted && event.aborted !== true)
        return;
      proc.isStreaming = false;
      if (turn) {
        if (turn.cutShort && !turn.aborted && event.aborted !== true && !turn.hadRateLimit) {
          if (!turn.hadFatalError) turn.ctx.onEvent({ type: 'error', message: turn.cutShort });
          turn.hadFatalError = true;
        }
        const status: TurnStatus =
          turn.aborted || event.aborted === true
            ? 'interrupted'
            : turn.hadRateLimit
              ? 'rate_limited'
              : turn.hadFatalError
                ? 'failed'
                : 'completed';
        if (proc.externalSessionId && proc.externalSessionPath) {
          pi.finalizeTurn(proc, turn, status, event);
        } else {
          void pi
            .sendRpcCommand<{ sessionId?: string; sessionFile?: string }>(
              proc,
              { type: 'get_state' },
              5000,
            )
            .then((state) => {
              if (proc.activeTurn !== turn || turn.settled) return;
              if (state.success && state.data?.sessionId && state.data.sessionFile) {
                proc.externalSessionId = state.data.sessionId;
                proc.externalSessionPath = state.data.sessionFile;
                turn.ctx.onEvent({
                  type: 'external_session_id',
                  externalSessionId: proc.externalSessionId,
                  externalSessionPath: proc.externalSessionPath,
                });
              }
            })
            .catch(() => undefined)
            .finally(() => pi.finalizeTurn(proc, turn, status, event));
        }
      }
      return;
    }
  }

  return { handleRpcEvent };
}

export interface PiRpcEvents {
  handleRpcEvent(proc: PiManagedProcess, event: Record<string, unknown>): void;
}
