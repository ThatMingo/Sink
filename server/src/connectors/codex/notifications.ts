// Turning Codex's live notifications into Sink's turn events, and ending a turn.
import { readCodexRateLimitsUpdate } from './rate-limits.js';
import { findProviderModel } from '../harness-providers.js';
import path from 'node:path';
import {
  isCodexRateLimitError,
  mapCodexItemCompletionPatch,
  mapCodexItemToStep,
  mapCodexTokenUsage,
  codexTokenCounts,
  mapFileUpdateChangesToDiffs,
  resolveSubagentLabel,
  safeCodexSessionName,
} from '../codex-mapper.js';
import type {
  CodexFileUpdateChange,
  CodexThreadItem,
  CodexThreadTokenUsage,
  CodexTurn,
  CodexTurnError,
} from '../codex-rpc.js';
import { type ActiveTurnState, type CodexProcessEntry, extractLastNonEmptyLine } from './types.js';
import type { CodexRuntime } from './runtime.js';

/** Codex gives every message its own item: the first text of another one says that a new message starts. */
function noteMessage(
  turn: ActiveTurnState,
  itemId: string | undefined,
  emit: (event: { type: 'text_boundary' }) => void,
): void {
  if (!itemId) return;
  if (turn.lastTextItemId && turn.lastTextItemId !== itemId) emit({ type: 'text_boundary' });
  turn.lastTextItemId = itemId;
}

export function createCodexNotifications(codex: CodexRuntime): CodexNotifications {
  function findActiveTurnForThread(
    entry: CodexProcessEntry,
    threadId: string | undefined,
  ): ActiveTurnState | undefined {
    if (threadId && entry.activeTurnsByThread.has(threadId)) {
      return entry.activeTurnsByThread.get(threadId);
    }
    if (entry.activeTurnsByThread.size === 1) {
      return entry.activeTurnsByThread.values().next().value;
    }
    return undefined;
  }

  function finishTurn(
    entry: CodexProcessEntry,
    turnState: ActiveTurnState,
    outcome: { error?: Error } = {},
  ): void {
    if (turnState.settled) return;
    turnState.settled = true;

    if (turnState.abortHandler) {
      turnState.ctx.signal.removeEventListener('abort', turnState.abortHandler);
    }

    entry.activeTurnsByThread.delete(turnState.threadId);
    entry.activeTurnsBySession.delete(turnState.ctx.sessionId);
    entry.lastActivityAt = new Date().toISOString();

    if (outcome.error) {
      turnState.rejectTurn(outcome.error);
    } else {
      turnState.resolveTurn();
    }
    // A program left over from older settings (a newer one took its place) closes once its last turn ends: it holds
    // the old keys (review B, finding 2).
    if (
      entry.activeTurnsByThread.size === 0 &&
      codex.processesByKey.get(entry.poolKey) !== entry &&
      codex.processesById.get(entry.processId) === entry
    ) {
      codex.processesById.delete(entry.processId);
      void entry.client.close();
    }
  }

  function closeOpenThinkingItems(turnState: ActiveTurnState): void {
    const now = Date.now();
    const completedAt = new Date(now).toISOString();
    for (const [itemId, info] of turnState.openThinkingItems.entries()) {
      turnState.closedThinkingIds.add(itemId);
      turnState.ctx.onEvent({
        type: 'thinking_end',
        itemId,
        completedAt,
        durationMs: Math.max(0, now - info.startedAtMs),
      });
    }
    turnState.openThinkingItems.clear();
  }

  function handleNotification(entry: CodexProcessEntry, method: string, rawParams: unknown): void {
    entry.lastActivityAt = new Date().toISOString();
    const params = (rawParams && typeof rawParams === 'object' ? rawParams : {}) as Record<
      string,
      unknown
    >;
    // Where the ChatGPT plan stands, told by Codex as it is used (no chat of its own): the Usage Panel's news. Only from
    // a program on the login signed in now (GPT's second M3 re-check).
    if (method === 'account/rateLimits/updated') {
      const limits = readCodexRateLimitsUpdate(params);
      if (limits.length && entry.signIn === codex.signIn)
        codex.programNews?.({ type: 'usage_limits', limits });
      return;
    }
    const threadId = typeof params.threadId === 'string' ? params.threadId : undefined;
    const turnState = findActiveTurnForThread(entry, threadId);

    if (method === 'serverRequest/resolved') {
      const reqId = params.requestId;
      if (turnState && reqId !== undefined && reqId !== null) {
        const pending = turnState.pendingServerRequests.get(String(reqId));
        if (pending) {
          pending.resolvedExternally = true;
        }
      }
      return;
    }

    if (!turnState || turnState.settled) return;
    const emit = turnState.ctx.onEvent;

    if (method === 'item/started' || method === 'item/completed') {
      const item = params.item as CodexThreadItem | undefined;
      const startedAt = new Date().toISOString();
      if (item?.type === 'collabAgentToolCall') {
        for (const [id, report] of Object.entries(item.agentsStates ?? {})) {
          if (!report) continue;
          emit({
            type: 'agent_activity',
            active: report.status === 'running' || report.status === 'pendingInit',
            agent: {
              id,
              name: resolveSubagentLabel(id, entry.knownSubagentNames, item.model),
              startedAt,
              action: item.prompt ?? undefined,
            },
          });
        }
      } else if (
        item?.type === 'subAgentActivity' &&
        item.agentThreadId &&
        item.kind !== 'interacted'
      ) {
        emit({
          type: 'agent_activity',
          active: item.kind === 'started',
          agent: {
            id: item.agentThreadId,
            name: path.basename(item.agentPath) || item.agentThreadId,
            startedAt,
          },
        });
      }
    }

    switch (method) {
      case 'turn/started': {
        const turn = params.turn as CodexTurn | undefined;
        const nowMs = Date.now();
        turnState.turnStartedAtMs = nowMs;
        turnState.lastItemCompletedAtMs = nowMs;
        if (turn?.id && !turnState.externalTurnId) {
          turnState.externalTurnId = turn.id;
          emit({ type: 'external_turn_id', externalTurnId: turn.id });
        }
        break;
      }

      case 'thread/name/updated': {
        const threadName = safeCodexSessionName(
          typeof params.threadName === 'string' ? params.threadName : null,
        );
        if (threadName) {
          emit({ type: 'session_title', title: threadName });
        }
        break;
      }

      case 'thread/tokenUsage/updated': {
        const tokenUsage = params.tokenUsage as CodexThreadTokenUsage | undefined;
        if (tokenUsage) {
          const modelId = turnState.modelUsed ?? turnState.ctx.model ?? '';
          // A provider's model: its context size from Settings → Models or the provider.
          const found = modelId
            ? findProviderModel(turnState.ctx.litellm.providers, 'openai', modelId)
            : null;
          const fallbackWindow =
            found?.provider.models.openai?.find((m) => m.name === found.model)?.contextWindow ??
            null;
          const usage = mapCodexTokenUsage(tokenUsage, fallbackWindow);
          if (usage) {
            emit({ type: 'context_usage', usage });
          }
          // `total` is the running total of the chat: Sink takes what grew (the Usage Panel). One count for the
          // chat, not one per Codex thread: a chat moved to another provider goes on as a copy of its thread.
          if (turnState.tokenSource && tokenUsage.total)
            emit({
              type: 'tokens_used',
              source: turnState.tokenSource,
              tokens: codexTokenCounts(tokenUsage.total),
              runningTotal: 'codex-chat',
            });
        }
        break;
      }

      case 'item/started': {
        const item = params.item as CodexThreadItem | undefined;
        if (!item) break;
        const nowMs = Date.now();
        const rawStartedAtMs =
          typeof params.startedAtMs === 'number' && params.startedAtMs > 0
            ? params.startedAtMs
            : nowMs;
        // Clamp to local wall clock so startedAt is never in the future relative to Date.now()
        const startedAtMs = Math.min(nowMs, rawStartedAtMs);
        const startedAtIso = new Date(startedAtMs).toISOString();

        if (item.type === 'contextCompaction') {
          // Not a line in the reply (the completed item shows "Context compacted"); Server Stats' Context row
          // names the session while it compacts (LOCAL-MODELS.md).
          emit({
            type: 'harness_event',
            event: {
              id: `${item.id}:start`,
              type: 'compaction_start',
              label: 'Compacting context…',
              timestamp: startedAtIso,
              raw: item,
            },
          });
          break;
        }

        if (item.type === 'reasoning') {
          if (
            !turnState.openThinkingItems.has(item.id) &&
            !turnState.closedThinkingIds.has(item.id)
          ) {
            turnState.openThinkingItems.set(item.id, {
              startedAtMs,
              hasSummaryText: false,
              hasDelta: false,
              streamedChannel: null,
            });
            emit({ type: 'thinking_start', itemId: item.id, startedAt: startedAtIso });
          }
          break;
        }

        if (item.type === 'agentMessage') {
          closeOpenThinkingItems(turnState);
          if (!turnState.agentMessagesByItem.has(item.id)) {
            turnState.agentMessagesByItem.set(item.id, '');
          }
          break;
        }

        if (item.type === 'fileChange') {
          const { diffs } = mapFileUpdateChangesToDiffs(item.changes ?? []);
          if (diffs.length > 0) {
            turnState.fileChangeDiffs.set(item.id, diffs);
          }
        }

        if (item.type === 'subAgentActivity' && item.agentThreadId && item.agentPath) {
          const label = path.basename(item.agentPath) || item.agentPath;
          entry.knownSubagentNames.set(item.agentThreadId, label);
        }

        const step = mapCodexItemToStep(item, startedAtIso, entry.knownSubagentNames);
        if (step) {
          closeOpenThinkingItems(turnState);
          turnState.stepStartTimes.set(item.id, startedAtMs);
          emit({ type: 'step_start', step });
        }
        break;
      }

      case 'item/agentMessage/delta': {
        const itemId = typeof params.itemId === 'string' ? params.itemId : undefined;
        const delta = typeof params.delta === 'string' ? params.delta : '';
        if (!delta) break;
        closeOpenThinkingItems(turnState);
        if (itemId) {
          const prev = turnState.agentMessagesByItem.get(itemId) ?? '';
          const next = prev + delta;
          turnState.agentMessagesByItem.set(itemId, next);
          turnState.lastAgentMessageText = next;
        } else {
          turnState.lastAgentMessageText += delta;
        }
        noteMessage(turnState, itemId, emit);
        emit({ type: 'text_delta', itemId, delta });
        break;
      }

      case 'item/reasoning/summaryPartAdded': {
        const itemId = typeof params.itemId === 'string' ? params.itemId : '';
        if (!itemId || turnState.closedThinkingIds.has(itemId)) break;
        let existing = turnState.openThinkingItems.get(itemId);
        if (!existing) {
          const nowMs = Date.now();
          existing = {
            startedAtMs: nowMs,
            hasSummaryText: false,
            hasDelta: false,
            streamedChannel: 'summary',
          };
          turnState.openThinkingItems.set(itemId, existing);
          emit({ type: 'thinking_start', itemId, startedAt: new Date(nowMs).toISOString() });
        } else if (existing.hasSummaryText) {
          emit({ type: 'thinking_delta', itemId, delta: '\n\n' });
        }
        break;
      }

      case 'item/reasoning/summaryTextDelta':
      case 'item/reasoning/textDelta': {
        const itemId = typeof params.itemId === 'string' ? params.itemId : '';
        const delta = typeof params.delta === 'string' ? params.delta : '';
        if (!itemId || !delta || turnState.closedThinkingIds.has(itemId)) break;
        const channel: 'summary' | 'raw' =
          method === 'item/reasoning/summaryTextDelta' ? 'summary' : 'raw';
        let info = turnState.openThinkingItems.get(itemId);
        if (!info) {
          const nowMs = Date.now();
          info = {
            startedAtMs: nowMs,
            hasSummaryText: false,
            hasDelta: false,
            streamedChannel: channel,
          };
          turnState.openThinkingItems.set(itemId, info);
          emit({ type: 'thinking_start', itemId, startedAt: new Date(nowMs).toISOString() });
        } else if (info.streamedChannel === null) {
          info.streamedChannel = channel;
        } else if (info.streamedChannel !== channel) {
          // Avoid interleaving raw reasoning and summary text if a provider emits both channels for one item
          break;
        }
        if (channel === 'summary') {
          info.hasSummaryText = true;
        }
        info.hasDelta = true;
        emit({ type: 'thinking_delta', itemId, delta });
        break;
      }

      case 'item/commandExecution/outputDelta': {
        const itemId = typeof params.itemId === 'string' ? params.itemId : '';
        const delta = typeof params.delta === 'string' ? params.delta : '';
        if (!itemId || !delta) break;
        const acc = (turnState.commandOutputBuffers.get(itemId) ?? '') + delta;
        turnState.commandOutputBuffers.set(itemId, acc);
        emit({
          type: 'step_output_delta',
          stepId: itemId,
          delta,
          liveLine: extractLastNonEmptyLine(acc),
        });
        break;
      }

      case 'item/fileChange/outputDelta': {
        const itemId = typeof params.itemId === 'string' ? params.itemId : '';
        const delta = typeof params.delta === 'string' ? params.delta : '';
        if (!itemId || !delta) break;
        emit({
          type: 'step_output_delta',
          stepId: itemId,
          delta,
          liveLine: extractLastNonEmptyLine(delta),
        });
        break;
      }

      case 'item/fileChange/patchUpdated': {
        const itemId = typeof params.itemId === 'string' ? params.itemId : '';
        const changes = Array.isArray(params.changes)
          ? (params.changes as CodexFileUpdateChange[])
          : [];
        if (!itemId || changes.length === 0) break;
        const { diffs, additions, deletions } = mapFileUpdateChangesToDiffs(changes);
        turnState.fileChangeDiffs.set(itemId, diffs);
        emit({
          type: 'step_update',
          stepId: itemId,
          patch: { diff: diffs, additions, deletions },
        });
        break;
      }

      case 'item/mcpToolCall/progress': {
        const itemId = typeof params.itemId === 'string' ? params.itemId : '';
        const message = typeof params.message === 'string' ? params.message : '';
        if (!itemId || !message) break;
        emit({
          type: 'step_output_delta',
          stepId: itemId,
          delta: `${message}\n`,
          liveLine: message,
        });
        break;
      }

      case 'item/plan/delta': {
        const itemId = typeof params.itemId === 'string' ? params.itemId : 'plan';
        const delta = typeof params.delta === 'string' ? params.delta : '';
        if (!delta) break;
        emit({
          type: 'harness_event',
          event: {
            id: `plan-delta-${itemId}-${Date.now()}`,
            type: 'plan_delta',
            label: 'Plan streaming',
            detail: delta,
            timestamp: new Date().toISOString(),
            raw: params,
          },
        });
        break;
      }

      case 'turn/plan/updated': {
        const explanation = typeof params.explanation === 'string' ? params.explanation : undefined;
        const rawPlan = Array.isArray(params.plan)
          ? (params.plan as Array<{ step: string; status: string }>)
          : [];
        emit({
          type: 'plan_updated',
          plan: {
            explanation,
            items: rawPlan.map((entry, idx) => ({
              id: `plan-${idx}`,
              text: entry.step,
              status:
                entry.status === 'inProgress'
                  ? 'in_progress'
                  : entry.status === 'completed'
                    ? 'completed'
                    : 'pending',
            })),
            updatedAt: new Date().toISOString(),
          },
        });
        break;
      }

      case 'item/completed': {
        const item = params.item as CodexThreadItem | undefined;
        if (!item) break;
        const nowMs = Date.now();
        const completedAtMs =
          typeof params.completedAtMs === 'number' && params.completedAtMs > 0
            ? Math.max(nowMs, params.completedAtMs)
            : nowMs;
        const completedAtIso = new Date(nowMs).toISOString();

        if (item.type === 'agentMessage') {
          closeOpenThinkingItems(turnState);
          turnState.lastAgentMessageText = item.text;
          turnState.agentMessagesByItem.set(item.id, item.text);
          noteMessage(turnState, item.id, emit);
          emit({ type: 'text_complete', itemId: item.id, text: item.text });
          turnState.lastItemCompletedAtMs = nowMs;
          break;
        }

        if (item.type === 'reasoning') {
          // If this reasoning item was already closed when agentMessage/step started, never re-emit or clobber its duration!
          if (turnState.closedThinkingIds.has(item.id)) {
            turnState.lastItemCompletedAtMs = nowMs;
            break;
          }

          const open = turnState.openThinkingItems.get(item.id);
          const fullText =
            item.summary && item.summary.length > 0
              ? item.summary.join('\n\n')
              : (item.content ?? []).join('\n');

          if (!open) {
            if (fullText) {
              const inferredStartMs = turnState.lastItemCompletedAtMs;
              const durationMs = Math.max(0, nowMs - inferredStartMs);
              emit({
                type: 'thinking_start',
                itemId: item.id,
                startedAt: new Date(inferredStartMs).toISOString(),
              });
              emit({ type: 'thinking_delta', itemId: item.id, delta: fullText });
              emit({
                type: 'thinking_end',
                itemId: item.id,
                completedAt: completedAtIso,
                durationMs,
              });
              turnState.closedThinkingIds.add(item.id);
            }
          } else {
            if (!open.hasDelta && fullText) {
              emit({ type: 'thinking_delta', itemId: item.id, delta: fullText });
            }
            let durationMs = Math.max(
              0,
              completedAtMs - open.startedAtMs,
              nowMs - open.startedAtMs,
            );
            if (!open.hasDelta && durationMs < 50) {
              durationMs = Math.max(durationMs, nowMs - turnState.lastItemCompletedAtMs);
            }
            emit({
              type: 'thinking_end',
              itemId: item.id,
              completedAt: completedAtIso,
              durationMs,
            });
            turnState.openThinkingItems.delete(item.id);
            turnState.closedThinkingIds.add(item.id);
          }
          turnState.lastItemCompletedAtMs = nowMs;
          break;
        }

        if (item.type === 'plan') {
          emit({
            type: 'harness_event',
            event: {
              id: item.id,
              type: 'plan',
              label: 'Plan ready',
              detail: item.text,
              timestamp: completedAtIso,
              raw: item,
            },
          });
          break;
        }

        if (
          item.type === 'contextCompaction' ||
          item.type === 'enteredReviewMode' ||
          item.type === 'exitedReviewMode'
        ) {
          emit({
            type: 'harness_event',
            event: {
              id: item.id,
              type: item.type,
              label:
                item.type === 'contextCompaction'
                  ? 'Context compacted'
                  : item.type === 'enteredReviewMode'
                    ? 'Entered review mode'
                    : 'Exited review mode',
              detail: 'review' in item ? item.review : undefined,
              timestamp: completedAtIso,
              raw: item,
            },
          });
          break;
        }

        if (item.type === 'fileChange') {
          const { diffs } = mapFileUpdateChangesToDiffs(item.changes ?? []);
          if (diffs.length > 0) {
            turnState.fileChangeDiffs.set(item.id, diffs);
          }
        }

        const startedAtMs = turnState.stepStartTimes.get(item.id);
        const patch = mapCodexItemCompletionPatch(
          item,
          completedAtIso,
          startedAtMs,
          entry.knownSubagentNames,
        );
        if (patch) {
          if (item.type === 'commandExecution' && !patch.output) {
            const buffered = turnState.commandOutputBuffers.get(item.id);
            if (buffered) patch.output = buffered;
          }
          if (!turnState.stepStartTimes.has(item.id)) {
            const step = mapCodexItemToStep(item, completedAtIso, entry.knownSubagentNames);
            if (step) {
              emit({ type: 'step_start', step });
            }
          }
          emit({ type: 'step_complete', stepId: item.id, patch });
        }

        // Emit subagent prose for Codex collabAgentToolCall outputs so Chat & Steps show subagent text cleanly
        if (item.type === 'collabAgentToolCall' && item.agentsStates) {
          for (const [agentId, state] of Object.entries(item.agentsStates)) {
            if (!state?.message) continue;
            const prevMsg = turnState.emittedSubagentMessages.get(agentId);
            if (prevMsg === state.message) continue;
            turnState.emittedSubagentMessages.set(agentId, state.message);
            const subagentName = resolveSubagentLabel(
              agentId,
              entry.knownSubagentNames,
              item.model,
            );
            emit({
              type: 'text_complete',
              itemId: `${item.id}:subagent:${agentId}`,
              text: state.message,
              parentToolUseId: item.id,
              subagentId: agentId,
              subagentName,
            });
          }
        }
        turnState.lastItemCompletedAtMs = nowMs;
        break;
      }

      case 'error': {
        const turnError = params.error as CodexTurnError | undefined;
        const willRetry = Boolean(params.willRetry);
        const message = turnError?.message || 'Codex reported an error';

        if (isCodexRateLimitError(turnError)) {
          emit({
            type: 'rate_limit',
            rateLimit: {
              message,
              raw: turnError,
            },
          });
        } else if (willRetry) {
          emit({
            type: 'harness_event',
            event: {
              id: `codex-retry-${Date.now()}`,
              type: 'retrying',
              label: 'Retrying after error',
              detail: message,
              timestamp: new Date().toISOString(),
              raw: params,
            },
          });
        } else {
          emit({
            type: 'error',
            message,
            fatal: false,
            raw: turnError ?? params,
          });
        }
        break;
      }

      case 'warning':
      case 'model/rerouted':
      case 'thread/compacted': {
        const label =
          method === 'thread/compacted'
            ? 'Context compacted'
            : method === 'model/rerouted'
              ? 'Model rerouted'
              : 'Codex warning';
        const detail =
          typeof params.message === 'string'
            ? params.message
            : typeof params.reason === 'string'
              ? params.reason
              : JSON.stringify(params);
        emit({
          type: 'harness_event',
          event: {
            id: `codex-${method}-${Date.now()}`,
            type: method,
            label,
            detail,
            timestamp: new Date().toISOString(),
            raw: params,
          },
        });
        break;
      }

      case 'turn/completed': {
        closeOpenThinkingItems(turnState);
        const turn = params.turn as CodexTurn | undefined;
        const status = turn?.status ?? 'completed';

        if (status === 'failed') {
          const turnErr = turn?.error;
          const msg = turnErr?.message || 'Codex turn failed';
          if (isCodexRateLimitError(turnErr)) {
            emit({
              type: 'rate_limit',
              rateLimit: { message: msg, raw: turnErr },
            });
            emit({
              type: 'completed',
              status: 'rate_limited',
              answerText: turnState.lastAgentMessageText,
              modelUsed: turnState.modelUsed,
              effortUsed: turnState.effortUsed,
              raw: turn,
            });
          } else {
            emit({
              type: 'error',
              message: msg,
              fatal: true,
              raw: turnErr ?? turn,
            });
            emit({
              type: 'completed',
              status: 'failed',
              answerText: turnState.lastAgentMessageText,
              modelUsed: turnState.modelUsed,
              effortUsed: turnState.effortUsed,
              raw: turn,
            });
          }
        } else if (status === 'interrupted') {
          emit({
            type: 'completed',
            status: 'interrupted',
            answerText: turnState.lastAgentMessageText,
            modelUsed: turnState.modelUsed,
            effortUsed: turnState.effortUsed,
            raw: turn,
          });
        } else {
          emit({
            type: 'completed',
            status: 'completed',
            answerText: turnState.lastAgentMessageText,
            modelUsed: turnState.modelUsed,
            effortUsed: turnState.effortUsed,
            raw: turn,
          });
        }

        finishTurn(entry, turnState);
        break;
      }

      default:
        break;
    }
  }

  return { findActiveTurnForThread, finishTurn, closeOpenThinkingItems, handleNotification };
}

export interface CodexNotifications {
  findActiveTurnForThread(
    entry: CodexProcessEntry,
    threadId: string | undefined,
  ): ActiveTurnState | undefined;
  finishTurn(
    entry: CodexProcessEntry,
    turnState: ActiveTurnState,
    outcome?: { error?: Error },
  ): void;
  closeOpenThinkingItems(turnState: ActiveTurnState): void;
  handleNotification(entry: CodexProcessEntry, method: string, rawParams: unknown): void;
}
