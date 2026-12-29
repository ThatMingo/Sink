// What Sink tracks during a turn: streamed blocks, the end of a turn, background agents, subagents, plans.
import type { TurnStatus } from '@sink/shared';
import {
  buildFileDiffsFromToolInput,
  classifyClaudeTool,
  claudePlanState,
  type ClaudePlanTracker,
  createClaudePlanTracker,
  claudeSecrets,
  redactSecrets,
  trackClaudePlanInput,
} from '../claude-utils.js';
import { PROVIDER_PREFIX } from '../harness-providers.js';
import type { SendTurnContext } from '../types.js';
import { claudeSubagentModel } from './models.js';
import type { ActiveTurnState, SessionProcess, StepTracker, SubagentEntry } from './types.js';
import type { ClaudeRuntime } from './runtime.js';
import type { ClaudeSdkModelInfo } from './sdk-types.js';

/**
 * Keeps the effort levels Claude Code reported for each provider's model it resolves to (by Sink's picker name), and
 * says whether anything changed. Entries without levels, or for a model that isn't a provider's, are left out.
 */
export function rememberProviderEfforts(
  claude: Pick<ClaudeRuntime, 'providerModelEfforts'>,
  models: ClaudeSdkModelInfo[],
): boolean {
  let changed = false;
  for (const m of models) {
    const id = typeof m.resolvedModel === 'string' ? m.resolvedModel.trim() : '';
    if (!id.startsWith(PROVIDER_PREFIX)) continue;
    const levels = Array.isArray(m.supportedEffortLevels)
      ? m.supportedEffortLevels.filter((l): l is string => typeof l === 'string' && l.length > 0)
      : [];
    const next = {
      supportsEffort: m.supportsEffort === true || levels.length > 0,
      supportedEffortLevels: levels,
    };
    if (!next.supportsEffort) continue;
    const before = claude.providerModelEfforts.get(id);
    if (JSON.stringify(before) === JSON.stringify(next)) continue;
    claude.providerModelEfforts.set(id, next);
    changed = true;
  }
  return changed;
}

/**
 * Claude Code no longer has the conversation this chat continues: it deletes its saved conversations after 30 days unless
 * `cleanupPeriodDays` in its own settings says otherwise (docs checked 2026-12-24; its words from 2.1.358).
 */
function lostConversation(ctx: SendTurnContext, message: string): string | null {
  const id = ctx.externalSessionId;
  if (!id || !message.includes(`No conversation found with session ID: ${id}`)) return null;
  return 'Claude Code no longer has this conversation. By default it deletes saved conversations after 30 days. You can still read it here, but you need a new chat to go on.';
}

export function createClaudeTurnState(claude: ClaudeRuntime): ClaudeTurnState {
  const { log } = claude;

  // ==========================================================================
  // Turn Streaming & SDK Message Processing
  // ==========================================================================

  function createActiveTurnState(ctx: SendTurnContext): ActiveTurnState {
    let resolveFn!: () => void;
    const donePromise = new Promise<void>((resolve) => {
      resolveFn = resolve;
    });

    return {
      ctx,
      startedAtMs: Date.now(),
      seq: 0,
      activeBlocks: new Map(),
      steps: new Map(),
      subagents: new Map(),
      currentStreamMessageIdByParent: new Map(),
      lastRootCallUsage: null,
      streamedBlockKeys: new Set(),
      streamedBlockTextsByMessage: new Map(),
      lastRootText: '',
      modelUsed: ctx.model ?? null,
      effortUsed: ctx.effort ?? null,
      interrupted: false,
      rateLimited: false,
      settled: false,
      resumed: false,
      resolve: resolveFn,
      donePromise,
    };
  }

  function recordStreamedBlock(
    turn: ActiveTurnState,
    parentKey: string,
    messageId: string | null,
    blockIndex: number,
    kind: 'thinking' | 'text',
  ): void {
    if (!messageId) return;
    turn.streamedBlockKeys.add(`${parentKey}:${messageId}:${blockIndex}:${kind}`);
  }

  function recordStreamedBlockText(
    turn: ActiveTurnState,
    parentKey: string,
    messageId: string | null,
    kind: 'thinking' | 'text',
    text: string,
  ): void {
    if (!messageId) return;
    const trimmed = text.trim();
    if (!trimmed) return;
    const key = `${parentKey}:${messageId}:${kind}`;
    const existing = turn.streamedBlockTextsByMessage.get(key);
    if (existing) {
      existing.push(trimmed);
    } else {
      turn.streamedBlockTextsByMessage.set(key, [trimmed]);
    }
  }

  function wasBlockAlreadyStreamed(
    turn: ActiveTurnState,
    parentKey: string,
    messageId: string | null,
    blockIndex: number,
    kind: 'thinking' | 'text',
    fullText: string,
  ): boolean {
    if (!messageId) return false;
    if (turn.streamedBlockKeys.has(`${parentKey}:${messageId}:${blockIndex}:${kind}`)) {
      return true;
    }
    const trimmed = fullText.trim();
    for (const active of turn.activeBlocks.values()) {
      if (
        active.kind === kind &&
        active.messageId === messageId &&
        (active.parentToolUseId ?? 'root') === parentKey &&
        active.hasStreamedDelta
      ) {
        if (active.blockIndex === blockIndex) return true;
        const activeTrimmed = active.text.trim();
        if (
          trimmed &&
          activeTrimmed &&
          (activeTrimmed === trimmed || trimmed.startsWith(activeTrimmed))
        ) {
          return true;
        }
      }
    }
    if (trimmed) {
      const streamedTexts = turn.streamedBlockTextsByMessage.get(
        `${parentKey}:${messageId}:${kind}`,
      );
      if (streamedTexts && streamedTexts.includes(trimmed)) {
        return true;
      }
    }
    return false;
  }

  function settleTurn(
    proc: SessionProcess,
    turn: ActiveTurnState,
    params: {
      status: TurnStatus;
      answerText?: string;
      errorMessage?: string;
      raw?: unknown;
    },
  ): void {
    if (turn.settled) return;
    turn.settled = true;

    if (turn.abortHandler) {
      turn.ctx.signal.removeEventListener('abort', turn.abortHandler);
      turn.abortHandler = undefined;
    }

    // Close any dangling active thinking blocks
    const nowMs = Date.now();
    for (const block of turn.activeBlocks.values()) {
      if (block.kind === 'thinking' && block.thinkingStarted) {
        turn.ctx.onEvent({
          type: 'thinking_end',
          itemId: block.itemId,
          durationMs: Math.max(0, nowMs - block.startedAtMs),
        });
      }
    }
    turn.activeBlocks.clear();

    // Mark any still-running steps cleanly
    const completedAt = new Date().toISOString();
    for (const step of turn.steps.values()) {
      if (!step.completed) {
        step.completed = true;
        turn.ctx.onEvent({
          type: 'step_complete',
          stepId: step.id,
          patch: {
            status:
              params.status === 'interrupted'
                ? 'cancelled'
                : params.status === 'failed'
                  ? 'failed'
                  : 'completed',
            completedAt,
            durationMs: Math.max(0, nowMs - step.startedAtMs),
          },
        });
      }
    }

    if (params.errorMessage) {
      const message = lostConversation(turn.ctx, params.errorMessage) ?? params.errorMessage;
      const sanitized = redactSecrets(message, claudeSecrets(turn.ctx.litellm));
      turn.ctx.onEvent({
        type: 'error',
        message: sanitized,
        fatal: params.status === 'failed',
        raw: params.raw,
      });
    }

    turn.ctx.onEvent({
      type: 'completed',
      status: params.status,
      answerText: params.answerText ?? turn.lastRootText,
      modelUsed: turn.modelUsed,
      effortUsed: turn.effortUsed,
      raw: params.raw,
    });

    proc.working = false;
    proc.lastActivityAt = completedAt;
    if (proc.activeTurn === turn) {
      proc.activeTurn = null;
    }
    clearResumedIdleTimer(proc);
    proc.lastTurn = params.status === 'completed' || params.status === 'rate_limited' ? turn : null;
    turn.resolve();
  }

  // --------------------------------------------------------------------------
  // Background subagents: Claude Code goes on with a turn after it has ended.
  // Its background subagents keep reporting, and when they finish it runs the
  // main agent again by itself. Sink reopens the same turn for that work, the
  // way it does for Pi, so it shows live and approvals reach the person.
  // --------------------------------------------------------------------------

  const RESUMED_IDLE_MS = 60_000;

  /** A subagent ended: Agent Activity stops showing it. */
  function endReportedAgent(
    proc: SessionProcess,
    turn: ActiveTurnState,
    taskId: string,
    programEnded = false,
  ): void {
    proc.reportedAgents.delete(taskId);
    turn.ctx.onEvent({
      type: 'agent_activity',
      active: false,
      ...(programEnded ? { programEnded } : {}),
      agent: { id: taskId, name: taskId, startedAt: new Date().toISOString() },
    });
  }

  /** Claude Code is done or its program ended, background subagents included. */
  function endReportedAgents(proc: SessionProcess): void {
    const owner = proc.activeTurn ?? proc.lastTurn;
    if (owner)
      for (const id of [...proc.reportedAgents]) endReportedAgent(proc, owner, id, proc.closed);
  }

  /** A task Claude Code reports is a subagent unless it names another kind (local_bash, ...). */
  function isAgentTask(msg: Record<string, unknown>): boolean {
    return msg.task_type === undefined || msg.task_type === 'local_agent';
  }

  /** Messages that are Claude Code still working, as opposed to bookkeeping after a turn. */
  function isWorkMessage(msg: Record<string, unknown>): boolean {
    const msgType = typeof msg.type === 'string' ? msg.type : '';
    if (msgType === 'assistant' || msgType === 'stream_event' || msgType === 'tool_progress')
      return true;
    if (msgType === 'user') {
      return typeof msg.parent_tool_use_id === 'string' && msg.parent_tool_use_id.length > 0;
    }
    if (msgType === 'system') {
      const subtype = typeof msg.subtype === 'string' ? msg.subtype : '';
      return (
        subtype === 'task_started' || subtype === 'task_progress' || subtype === 'task_notification'
      );
    }
    return false;
  }

  function trackBackgroundTasks(proc: SessionProcess, msg: Record<string, unknown>): void {
    if (msg.type !== 'system') return;
    const subtype = typeof msg.subtype === 'string' ? msg.subtype : '';
    if (subtype === 'background_tasks_changed' && Array.isArray(msg.tasks)) {
      proc.backgroundTasks = new Set(
        msg.tasks
          .map((task) =>
            task && typeof task === 'object' ? (task as Record<string, unknown>).task_id : null,
          )
          .filter((id): id is string => typeof id === 'string'),
      );
    } else if (
      subtype === 'task_started' &&
      msg.is_backgrounded === true &&
      typeof msg.task_id === 'string'
    ) {
      proc.backgroundTasks.add(msg.task_id);
    } else if (subtype === 'task_notification' && typeof msg.task_id === 'string') {
      proc.backgroundTasks.delete(msg.task_id);
    }
  }

  function clearResumedIdleTimer(proc: SessionProcess): void {
    if (proc.resumedIdleTimer) {
      clearTimeout(proc.resumedIdleTimer);
      proc.resumedIdleTimer = null;
    }
  }

  /**
   * A reopened turn ends with Claude Code's next result. If none comes, it ends once nothing
   * runs in the background and Claude Code has been quiet for a while, so it never stays open.
   */
  function armResumedIdleTimer(proc: SessionProcess): void {
    clearResumedIdleTimer(proc);
    const turn = proc.activeTurn;
    if (!turn || !turn.resumed || turn.settled) return;
    proc.resumedIdleTimer = setTimeout(() => {
      proc.resumedIdleTimer = null;
      if (proc.activeTurn !== turn || turn.settled) return;
      if (proc.backgroundTasks.size > 0) {
        armResumedIdleTimer(proc);
        return;
      }
      settleTurn(proc, turn, { status: 'completed' });
    }, RESUMED_IDLE_MS);
    proc.resumedIdleTimer.unref?.();
  }

  function resumeLastTurn(proc: SessionProcess): ActiveTurnState | null {
    const turn = proc.lastTurn;
    if (!turn || proc.closed || proc.activeTurn || turn.ctx.signal.aborted) return null;
    turn.settled = false;
    turn.resumed = true;
    turn.interrupted = false;
    turn.rateLimited = false;
    turn.lastRootText = '';
    proc.activeTurn = turn;
    proc.working = true;
    turn.ctx.onEvent({ type: 'turn_resumed' });
    armResumedIdleTimer(proc);
    return turn;
  }

  async function refreshQueryCapabilities(
    proc: SessionProcess,
    turn: ActiveTurnState,
  ): Promise<void> {
    if (proc.capabilitiesQueried) return;
    proc.capabilitiesQueried = true;

    let changed = false;

    try {
      if (typeof proc.query.supportedCommands === 'function') {
        const cmds = await proc.query.supportedCommands();
        if (Array.isArray(cmds) && cmds.length > 0) {
          claude.cachedSlashCommands = cmds;
          changed = true;
        }
      }
    } catch (err) {
      log('warn', 'supportedCommands() failed', err instanceof Error ? err.message : String(err));
    }

    try {
      if (typeof proc.query.supportedModels === 'function') {
        const models = await proc.query.supportedModels();
        // Only the own sign-in's names are kept (the group "Claude Code"); a provider's chat reports Claude Code's
        // names for that provider's model, kept nowhere (review B, finding 13), and so does a chat where Settings →
        // Models changed a role (M3): it reports that role's model in place of Claude Code's own.
        if (Array.isArray(models) && models.length > 0 && proc.reportsOwnModels) {
          claude.signInModels = models;
          changed = true;
        } else if (Array.isArray(models) && rememberProviderEfforts(claude, models)) {
          // A provider's chat: Claude Code's own effort levels for that provider's model are kept, its names are not.
          changed = true;
        }
      }
    } catch (err) {
      log('warn', 'supportedModels() failed', err instanceof Error ? err.message : String(err));
    }

    if (changed) {
      claude.capabilitiesUpdatedAt = new Date().toISOString();
      const caps = claude.buildCapabilitiesCache(turn.ctx.litellm);
      turn.ctx.onEvent({
        type: 'capabilities',
        capabilities: caps,
      });
    }
  }

  function lookupSubagent(
    turn: ActiveTurnState,
    parentToolUseId: string | null,
  ): SubagentEntry | null {
    if (!parentToolUseId) return null;
    return (
      turn.subagents.get(parentToolUseId) ?? {
        name: 'Subagent',
        subagentId: parentToolUseId,
      }
    );
  }

  /** Tells the screen which model a subagent runs on, on the step that started it. */
  function noteSubagentModel(
    proc: SessionProcess,
    turn: ActiveTurnState,
    stepId: string,
    name: { asked: string } | { answered: string },
  ): void {
    const entry = turn.subagents.get(stepId);
    if (!entry || !turn.steps.has(stepId) || entry.modelAsked) return;
    const model = claudeSubagentModel(proc, name);
    if (!model) return;
    entry.modelAsked = 'asked' in name;
    if (entry.model === model) return;
    entry.model = model;
    turn.ctx.onEvent({ type: 'step_update', stepId, patch: { subagentModel: model } });
  }

  /** Each session's plan and to-do list, kept across its turns. */
  const planTrackers = new Map<string, ClaudePlanTracker>();
  function planTrackerFor(sessionId: string): ClaudePlanTracker {
    let tracker = planTrackers.get(sessionId);
    if (!tracker) {
      tracker = createClaudePlanTracker();
      planTrackers.set(sessionId, tracker);
    }
    return tracker;
  }

  async function finalizeToolInput(
    turn: ActiveTurnState,
    stepTracker: StepTracker,
    parsedInput: Record<string, unknown>,
  ): Promise<void> {
    if (stepTracker.inputParsed) return;
    stepTracker.inputParsed = true;

    const classified = classifyClaudeTool(stepTracker.toolName, parsedInput, turn.ctx.projectPath);
    if (classified.isSubagentSpawn) {
      const existing = turn.subagents.get(stepTracker.id);
      turn.subagents.set(stepTracker.id, {
        ...existing,
        name: classified.subagentLabel || existing?.name || 'Subagent',
        subagentId: existing?.subagentId ?? stepTracker.id,
        description:
          typeof parsedInput.description === 'string'
            ? parsedInput.description
            : existing?.description,
      });
    }

    const diffs = await buildFileDiffsFromToolInput(
      stepTracker.toolName,
      parsedInput,
      turn.ctx.projectPath,
      false,
    );
    stepTracker.diffs = diffs;

    const additions = diffs ? diffs.reduce((sum, d) => sum + d.additions, 0) : undefined;
    const deletions = diffs ? diffs.reduce((sum, d) => sum + d.deletions, 0) : undefined;

    turn.ctx.onEvent({
      type: 'step_update',
      stepId: stepTracker.id,
      patch: {
        kind: classified.kind,
        verb: classified.verb,
        target: classified.target,
        note: classified.note,
        cwd: classified.cwd ?? null,
        input: parsedInput,
        diff: diffs && diffs.length === 1 ? diffs[0] : diffs,
        additions,
        deletions,
      },
    });

    // The Plan Panel: plan mode's plan and the to-do list (main agent only)
    if (!stepTracker.parentToolUseId) {
      const tracker = planTrackerFor(turn.ctx.sessionId);
      if (trackClaudePlanInput(tracker, stepTracker.toolName, parsedInput, stepTracker.id)) {
        turn.ctx.onEvent({ type: 'plan_updated', plan: claudePlanState(tracker) });
      }
    }
  }

  return {
    createActiveTurnState,
    recordStreamedBlock,
    recordStreamedBlockText,
    wasBlockAlreadyStreamed,
    settleTurn,
    endReportedAgent,
    endReportedAgents,
    isAgentTask,
    isWorkMessage,
    trackBackgroundTasks,
    clearResumedIdleTimer,
    armResumedIdleTimer,
    resumeLastTurn,
    refreshQueryCapabilities,
    lookupSubagent,
    noteSubagentModel,
    planTrackerFor,
    finalizeToolInput,
  };
}

export interface ClaudeTurnState {
  createActiveTurnState(ctx: SendTurnContext): ActiveTurnState;
  recordStreamedBlock(
    turn: ActiveTurnState,
    parentKey: string,
    messageId: string | null,
    blockIndex: number,
    kind: 'thinking' | 'text',
  ): void;
  recordStreamedBlockText(
    turn: ActiveTurnState,
    parentKey: string,
    messageId: string | null,
    kind: 'thinking' | 'text',
    text: string,
  ): void;
  wasBlockAlreadyStreamed(
    turn: ActiveTurnState,
    parentKey: string,
    messageId: string | null,
    blockIndex: number,
    kind: 'thinking' | 'text',
    fullText: string,
  ): boolean;
  settleTurn(
    proc: SessionProcess,
    turn: ActiveTurnState,
    params: { status: TurnStatus; answerText?: string; errorMessage?: string; raw?: unknown },
  ): void;
  endReportedAgent(proc: SessionProcess, turn: ActiveTurnState, taskId: string): void;
  endReportedAgents(proc: SessionProcess): void;
  isAgentTask(msg: Record<string, unknown>): boolean;
  isWorkMessage(msg: Record<string, unknown>): boolean;
  trackBackgroundTasks(proc: SessionProcess, msg: Record<string, unknown>): void;
  clearResumedIdleTimer(proc: SessionProcess): void;
  armResumedIdleTimer(proc: SessionProcess): void;
  resumeLastTurn(proc: SessionProcess): ActiveTurnState | null;
  refreshQueryCapabilities(proc: SessionProcess, turn: ActiveTurnState): Promise<void>;
  lookupSubagent(turn: ActiveTurnState, parentToolUseId: string | null): SubagentEntry | null;
  noteSubagentModel(
    proc: SessionProcess,
    turn: ActiveTurnState,
    stepId: string,
    name: { asked: string } | { answered: string },
  ): void;
  planTrackerFor(sessionId: string): ClaudePlanTracker;
  finalizeToolInput(
    turn: ActiveTurnState,
    stepTracker: StepTracker,
    parsedInput: Record<string, unknown>,
  ): Promise<void>;
}
