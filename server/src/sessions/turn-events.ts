// Turning a harness's live events into the saved turn and the messages the screens get.
import crypto from 'node:crypto';
import {
  harnessTraits,
  type StepItem,
  type WorkBlockStepItem,
  type WorkBlockSubagentProseItem,
  type WorkBlockThinkingItem,
} from '@sink/shared';
import type { ConnectorTurnEvent } from '../connectors/types.js';
import type { SessionManager } from '../session-manager.js';
import {
  type ActiveTurnState,
  compactionChange,
  lastNonEmptyLine,
  repeatsCompaction,
} from './helpers.js';
import { backgroundCutOff, showBackground, stopBackground } from './background.js';
import { endTurnRun } from './turns.js';
import { currentListsRun } from './harnesses.js';
import { providerTokensKey, signInTokensKey } from '../token-usage.js';

/**
 * Work a subagent reports (its thinking, its steps). It runs beside the main agent, so it never ends the main
 * agent's reply: only the main agent's own thinking or steps move its text into the Work block. A background
 * subagent's steps used to cut the main agent's reply into pieces while it was being written (owner, 2026-12-08).
 */
function fromSubagent(item: {
  parentToolUseId?: string | null;
  subagentId?: string | null;
  subagentName?: string | null;
}): boolean {
  return Boolean(item.parentToolUseId || item.subagentId || item.subagentName);
}

/** Text of the main agent begins: when it is a new message, the one before it gets its own place in the reply. */
function startNewMessage(sm: SessionManager, state: ActiveTurnState): boolean {
  const isNew = state.newMessage;
  state.newMessage = false;
  return isNew ? sm.promotePendingAnswerBeforeWork(state.turn) : false;
}

export function handleConnectorEvent(
  sm: SessionManager,
  state: ActiveTurnState,
  event: ConnectorTurnEvent,
): void {
  // Tokens a harness reports after the turn ended were still used: they count (the Usage Panel).
  if (
    state.completed &&
    event.type !== 'harness_event' &&
    event.type !== 'agent_activity' &&
    event.type !== 'tokens_used'
  )
    return;
  const { turn, sessionId, turnId, harnessId } = state;

  switch (event.type) {
    case 'cold_start': {
      const notice = event.notice ?? event.message ?? null;
      turn.coldStartNotice = notice;
      sm.broadcast({ type: 'turn_updated', sessionId, turn });
      sm.scheduleTurnPersist(state, false);
      break;
    }

    case 'harness_ready': {
      if (turn.coldStartNotice) {
        turn.coldStartNotice = null;
        sm.broadcast({ type: 'turn_updated', sessionId, turn });
        sm.scheduleTurnPersist(state, false);
      }
      break;
    }

    case 'external_session_id': {
      const session = sm.store.getSession(sessionId);
      if (session) {
        session.externalSessionId = event.externalSessionId;
        if (event.externalSessionPath !== undefined) {
          session.externalSessionPath = event.externalSessionPath;
        }
        const updated = sm.store.upsertSession(session);
        sm.broadcast({ type: 'session_updated', session: updated });
      }
      break;
    }

    case 'steer_undelivered': {
      sm.requeueUndelivered(state, event.steerIds);
      break;
    }

    case 'external_turn_id': {
      turn.externalTurnId = event.externalTurnId;
      sm.scheduleTurnPersist(state, false);
      break;
    }

    case 'session_title': {
      const session = sm.store.getSession(sessionId);
      if (session && event.title && !session.customLabel) {
        session.title = event.title;
        const updated = sm.store.upsertSession(session);
        sm.broadcast({ type: 'session_updated', session: updated });
      }
      break;
    }

    case 'capabilities': {
      // A list of models made from what Sink knew when the turn started: when a newer run of the harness's lists
      // started since (Use own sign-in turned off, a provider changed), that run's list stands, and the turn adds only
      // the rest ("/" commands and so on) (review B third re-check, finding 39).
      const stale =
        state.listsRun !== undefined && state.listsRun !== currentListsRun(sm, harnessId);
      const patch = { ...event.capabilities };
      if (stale) {
        delete patch.models;
        delete patch.defaultModel;
      }
      const merged = sm.store.mergeCapabilities(harnessId, patch);
      sm.broadcast({
        type: 'capabilities_updated',
        harnessId,
        capabilities: merged,
      });
      break;
    }

    case 'thinking_start': {
      turn.status = 'running';
      turn.coldStartNotice = null;
      if (!fromSubagent(event)) sm.promotePendingAnswerBeforeWork(turn);

      const existing = turn.workItems.find(
        (item): item is WorkBlockThinkingItem =>
          item.type === 'thinking' && item.id === event.itemId,
      );
      if (!existing) {
        const thinkingItem: WorkBlockThinkingItem = {
          id: event.itemId || crypto.randomUUID(),
          type: 'thinking',
          text: '',
          streaming: true,
          startedAt: event.startedAt || new Date().toISOString(),
          completedAt: null,
          durationMs: null,
          parentToolUseId: event.parentToolUseId ?? null,
          subagentName: event.subagentName ?? null,
          subagentId: event.subagentId ?? null,
        };
        turn.workItems.push(thinkingItem);
      }
      sm.broadcast({ type: 'turn_updated', sessionId, turn });
      sm.scheduleTurnPersist(state, false);
      break;
    }

    case 'thinking_delta': {
      turn.status = 'running';
      const hadColdStart = Boolean(turn.coldStartNotice);
      turn.coldStartNotice = null;
      let item = turn.workItems.find(
        (w): w is WorkBlockThinkingItem => w.type === 'thinking' && w.id === event.itemId,
      );
      let createdNew = false;
      if (!item) {
        if (!fromSubagent(event)) sm.promotePendingAnswerBeforeWork(turn);
        item = {
          id: event.itemId || crypto.randomUUID(),
          type: 'thinking',
          text: '',
          streaming: true,
          startedAt: event.startedAt || new Date().toISOString(),
          completedAt: null,
          durationMs: null,
          parentToolUseId: event.parentToolUseId ?? null,
          subagentName: event.subagentName ?? null,
          subagentId: event.subagentId ?? null,
        };
        turn.workItems.push(item);
        createdNew = true;
      }
      item.text += event.delta;
      if (createdNew || hadColdStart) {
        sm.broadcast({ type: 'turn_updated', sessionId, turn });
      } else {
        sm.broadcast({
          type: 'turn_delta',
          sessionId,
          turnId,
          target: 'thinking',
          itemId: item.id,
          delta: event.delta,
          parentToolUseId: item.parentToolUseId,
          subagentName: item.subagentName,
          subagentId: item.subagentId,
        });
      }
      sm.scheduleTurnPersist(state, false);
      break;
    }

    case 'thinking_end': {
      const item = turn.workItems.find(
        (w): w is WorkBlockThinkingItem => w.type === 'thinking' && w.id === event.itemId,
      );
      if (item) {
        const wasStreaming = item.streaming;
        item.streaming = false;
        const completedAt = item.completedAt || event.completedAt || new Date().toISOString();
        item.completedAt = completedAt;
        const startMs = Date.parse(item.startedAt);
        const endMs = Date.parse(completedAt);
        const wallElapsedMs =
          Number.isFinite(startMs) && Number.isFinite(endMs) ? Math.max(0, endMs - startMs) : 0;

        if (typeof event.durationMs === 'number' && event.durationMs > 0) {
          item.durationMs = event.durationMs;
        } else if (wallElapsedMs > 0) {
          item.durationMs = wallElapsedMs;
        } else if (wasStreaming || item.durationMs === null || item.durationMs === undefined) {
          item.durationMs = event.durationMs ?? 0;
        }
        sm.broadcast({ type: 'turn_updated', sessionId, turn });
        sm.scheduleTurnPersist(state, true);
      }
      break;
    }

    case 'text_boundary': {
      // Kept until text comes: a new message can stay empty, and then the one before it is still the answer.
      state.newMessage = true;
      break;
    }

    case 'text_delta': {
      turn.status = 'running';
      const hadColdStart = Boolean(turn.coldStartNotice);
      turn.coldStartNotice = null;
      sm.closeActiveThinkingItems(turn);

      if (event.parentToolUseId || event.subagentId || event.subagentName) {
        const itemId = event.itemId || `subagent-${event.parentToolUseId}`;
        let subItem = turn.workItems.find(
          (w): w is WorkBlockSubagentProseItem => w.type === 'subagent_prose' && w.id === itemId,
        );
        let created = false;
        if (!subItem) {
          subItem = {
            id: itemId,
            type: 'subagent_prose',
            text: '',
            streaming: true,
            parentToolUseId: event.parentToolUseId ?? null,
            subagentName: event.subagentName || 'Subagent',
            subagentId: event.subagentId ?? null,
            createdAt: new Date().toISOString(),
          };
          turn.workItems.push(subItem);
          created = true;
        }
        subItem.text += event.delta;
        if (created || hadColdStart) {
          sm.broadcast({ type: 'turn_updated', sessionId, turn });
        } else {
          sm.broadcast({
            type: 'turn_delta',
            sessionId,
            turnId,
            target: 'subagent_prose',
            itemId: subItem.id,
            delta: event.delta,
            parentToolUseId: subItem.parentToolUseId,
            subagentName: subItem.subagentName,
            subagentId: subItem.subagentId,
          });
        }
      } else {
        const placed = startNewMessage(sm, state);
        for (const item of turn.workItems) {
          if (item.type === 'prose' && item.streaming) item.streaming = false;
        }
        turn.answerText += event.delta;
        if (hadColdStart || placed) {
          sm.broadcast({ type: 'turn_updated', sessionId, turn });
        } else {
          sm.broadcast({
            type: 'turn_delta',
            sessionId,
            turnId,
            target: 'answer',
            itemId: event.itemId,
            delta: event.delta,
          });
        }
      }
      sm.scheduleTurnPersist(state, false);
      break;
    }

    case 'text_complete': {
      turn.status = 'running';
      const hadColdStart = Boolean(turn.coldStartNotice);
      turn.coldStartNotice = null;
      sm.closeActiveThinkingItems(turn);

      let broadcasted = false;
      if (event.parentToolUseId || event.subagentId || event.subagentName) {
        const itemId = event.itemId || `subagent-${event.parentToolUseId}`;
        let subItem = turn.workItems.find(
          (w): w is WorkBlockSubagentProseItem => w.type === 'subagent_prose' && w.id === itemId,
        );
        if (!subItem) {
          subItem = {
            id: itemId,
            type: 'subagent_prose',
            text: event.text,
            streaming: false,
            parentToolUseId: event.parentToolUseId ?? null,
            subagentName: event.subagentName || 'Subagent',
            subagentId: event.subagentId ?? null,
            createdAt: new Date().toISOString(),
          };
          turn.workItems.push(subItem);
        } else {
          subItem.text = event.text || subItem.text;
          subItem.streaming = false;
        }
        sm.broadcast({ type: 'turn_updated', sessionId, turn });
        broadcasted = true;
      } else if (event.text) {
        startNewMessage(sm, state);
        // If harness sent finalized text without deltas (or cleaner final text), adopt it
        if (!turn.answerText || event.text.length >= turn.answerText.length) {
          turn.answerText = event.text;
          sm.broadcast({ type: 'turn_updated', sessionId, turn });
          broadcasted = true;
        }
      }
      if (hadColdStart && !broadcasted) {
        sm.broadcast({ type: 'turn_updated', sessionId, turn });
      }
      sm.scheduleTurnPersist(state, true);
      break;
    }

    case 'step_start': {
      turn.status = 'running';
      const hadColdStart = Boolean(turn.coldStartNotice);
      turn.coldStartNotice = null;
      const promoted = !fromSubagent(event.step) && sm.promotePendingAnswerBeforeWork(turn);
      sm.closeActiveThinkingItems(turn);

      const step: StepItem = {
        ...event.step,
        id: event.step.id || crypto.randomUUID(),
        sessionId,
        turnId,
        startedAt: event.step.startedAt || new Date().toISOString(),
      };

      const existingWrapper = turn.workItems.find(
        (w): w is WorkBlockStepItem => w.type === 'step' && w.step.id === step.id,
      );
      if (existingWrapper) {
        existingWrapper.step = { ...existingWrapper.step, ...step };
      } else {
        turn.workItems.push({
          id: `step-item-${step.id}`,
          type: 'step',
          step,
        });
      }

      if (promoted || hadColdStart) {
        sm.broadcast({ type: 'turn_updated', sessionId, turn });
      }
      sm.changes.stepChanged(turnId, step);
      if (step.status !== 'running') void sm.updateFilesSoFar(state);
      sm.broadcast({ type: 'step_started', sessionId, turnId, step });
      sm.scheduleTurnPersist(state, true);
      break;
    }

    case 'step_update': {
      const wrapper = turn.workItems.find(
        (w): w is WorkBlockStepItem => w.type === 'step' && w.step.id === event.stepId,
      );
      if (wrapper) {
        wrapper.step = {
          ...wrapper.step,
          ...event.patch,
          id: wrapper.step.id,
          sessionId,
          turnId,
        };
        sm.changes.stepChanged(turnId, wrapper.step);
        sm.broadcast({ type: 'step_updated', sessionId, turnId, step: wrapper.step });
        sm.scheduleTurnPersist(state, false);
      }
      break;
    }

    case 'step_output_delta': {
      const wrapper = turn.workItems.find(
        (w): w is WorkBlockStepItem => w.type === 'step' && w.step.id === event.stepId,
      );
      if (wrapper) {
        const prev = wrapper.step.output ?? '';
        const nextOutput = prev + event.delta;
        // Cap persisted streaming command output at 1MB to keep JSON copies responsive
        wrapper.step.output =
          nextOutput.length > 1024 * 1024 ? nextOutput.slice(-1024 * 1024) : nextOutput;
        wrapper.step.liveOutput =
          event.liveLine ?? lastNonEmptyLine(event.delta) ?? wrapper.step.liveOutput ?? null;
        sm.broadcast({
          type: 'step_output_delta',
          sessionId,
          turnId,
          stepId: event.stepId,
          delta: event.delta,
          liveLine: wrapper.step.liveOutput ?? undefined,
        });
        sm.scheduleTurnPersist(state, false);
      }
      break;
    }

    case 'step_complete': {
      const wrapper = turn.workItems.find(
        (w): w is WorkBlockStepItem => w.type === 'step' && w.step.id === event.stepId,
      );
      if (wrapper) {
        const completedAt = event.patch.completedAt ?? new Date().toISOString();
        const durationMs =
          event.patch.durationMs ??
          Math.max(0, Date.parse(completedAt) - Date.parse(wrapper.step.startedAt));
        wrapper.step = {
          ...wrapper.step,
          ...event.patch,
          id: wrapper.step.id,
          sessionId,
          turnId,
          completedAt,
          durationMs,
          liveOutput: null,
        };
        sm.changes.stepChanged(turnId, wrapper.step);
        void sm.updateFilesSoFar(state);
        sm.broadcast({ type: 'step_updated', sessionId, turnId, step: wrapper.step });
        sm.scheduleTurnPersist(state, true);
      }
      break;
    }

    case 'plan_updated': {
      turn.plan = event.plan;
      sm.broadcast({ type: 'turn_updated', sessionId, turn });
      sm.scheduleTurnPersist(state, true);
      break;
    }

    case 'context_usage': {
      const session = sm.store.getSession(sessionId);
      if (session) {
        session.contextUsage = event.usage;
        sm.store.upsertSession(session);
      }
      sm.broadcast({
        type: 'context_usage_updated',
        sessionId,
        contextUsage: event.usage,
      });
      break;
    }

    case 'rate_limit': {
      // The turn keeps what it was told; whether it ends refused is what holds the chat (finalizeTurn, sessions/limits.ts).
      if (event.rateLimit === null) {
        // The harness says the limit no longer holds: a warning or refusal said earlier in this turn is gone.
        if (!turn.rateLimit) break;
        turn.rateLimit = null;
        if (turn.status === 'rate_limited') turn.status = 'running';
      } else {
        // A harness's words go through the same cleaning as its errors (review B, finding 3).
        turn.rateLimit = redactedJson(sm, event.rateLimit) ?? { message: 'Rate limited.' };
        // Close to a limit isn't at it: the turn goes on, also after a refusal the harness now says is over.
        if (!event.rateLimit.warning) turn.status = 'rate_limited';
        else if (turn.status === 'rate_limited') turn.status = 'running';
      }
      sm.broadcast({ type: 'turn_updated', sessionId, turn });
      sm.scheduleTurnPersist(state, true);
      break;
    }

    case 'tokens_used': {
      // A sign-in's tokens count for the account the turn began on, while it is still the one signed in.
      const account =
        event.source.kind === 'sign-in'
          ? sm.reportedLimits.accountOf(harnessId, state.limitsGeneration)
          : null;
      sm.tokenUsage.record({
        key:
          event.source.kind === 'provider'
            ? providerTokensKey(event.source.providerId)
            : account && signInTokensKey(harnessId, account),
        sessionId,
        tokens: event.tokens,
        runningTotal: event.runningTotal,
        chatIsNew: state.harnessChatIsNew,
      });
      break;
    }

    case 'usage_limits': {
      // A turn that began on another sign-in (signed in as someone else since) speaks for that one, not this one.
      sm.reportedLimits.record(harnessId, event.limits, Date.now(), state.limitsGeneration);
      break;
    }

    case 'agent_activity': {
      const agents = turn.agents ?? [];
      const previous = agents.find((agent) => agent.id === event.agent.id);
      if (!previous) {
        // An agent of an earlier reply: harnesses report it to the reply that runs now, and it would never end there.
        const owner = sm.background
          .of(sessionId)
          .find((s) => s !== state && s.turn.agents?.some((agent) => agent.id === event.agent.id));
        if (owner) return handleConnectorEvent(sm, owner, event);
        if (!event.active) break;
      }
      if (state.stopped && event.active) break;
      turn.agents = agents.filter((agent) => agent.id !== event.agent.id);
      if (event.active) {
        turn.agents.push({
          ...previous,
          ...event.agent,
          startedAt: previous?.startedAt ?? event.agent.startedAt,
        });
      }
      if (harnessTraits(harnessId).continuesAfterTurn) {
        if (event.programEnded && !turn.agents.length && turn.completedAt) {
          void backgroundCutOff(sm, state);
          break;
        }
        const waited = turn.waitsForAgents;
        sm.background.agentsChanged(state);
        // Saved before anyone hears of it: after a kill the reply must not look finished.
        if (turn.waitsForAgents !== waited) sm.scheduleTurnPersist(state, true);
        // One that asks for nobody any more: the chat that asked was stopped or deleted before this was known.
        if (event.active && state.completed && !sm.helperChats.mayReturn(state)) {
          void stopBackground(sm, state);
          break;
        }
        if (state.completed) showBackground(sm, sessionId);
        sm.helperChats.changed(sessionId);
      }
      sm.broadcast({ type: 'turn_updated', sessionId, turn });
      // Once the last background agent leaves, reopening the chat gets
      // its revision from disk. Activity itself stays out of the copy.
      if (state.completed && !turn.agents.length) sm.scheduleTurnPersist(state, true);
      break;
    }

    case 'harness_event': {
      if (!turn.harnessEvents) turn.harnessEvents = [];
      if (turn.harnessEvents.some((previous) => previous.id === event.event.id)) break;
      const compacting = compactionChange(event.event);
      // One compaction is one row in the reply: Claude Code repeats "compacting" while it works, and
      // Codex can report the end twice (item completed, then thread/compacted). Drop the repeats.
      if (
        compacting !== null &&
        repeatsCompaction(turn.workItems, compacting, event.event.timestamp)
      )
        break;
      turn.harnessEvents.push(event.event);
      if (compacting === true) sm.compactingSessions.add(sessionId);
      else if (compacting === false) sm.compactingSessions.delete(sessionId);
      // Compaction sits where it happened in the reply for every harness (Codex and Pi send it outside the work).
      if (event.inWork || compacting !== null) {
        sm.promotePendingAnswerBeforeWork(turn);
        turn.workItems.push({
          type: 'prose',
          id: event.event.id,
          text: event.event.label,
          createdAt: event.event.timestamp,
          harnessEvent: event.event,
        });
      }
      sm.broadcast({ type: 'turn_updated', sessionId, turn });
      sm.scheduleTurnPersist(state, state.completed);
      break;
    }

    case 'error': {
      const safeMsg = sm.store.redact(event.message);
      turn.error = safeMsg;
      sm.store.recordError(`turn:${harnessId}`, safeMsg);
      if (event.fatal) {
        turn.status = 'failed';
        endTurnRun(sm, state);
      }
      sm.broadcast({ type: 'turn_updated', sessionId, turn });
      sm.scheduleTurnPersist(state, true);
      break;
    }

    case 'completed': {
      if (event.answerText && !turn.answerText) {
        turn.answerText = event.answerText;
      }
      if (event.modelUsed !== undefined) turn.modelUsed = event.modelUsed;
      if (event.effortUsed !== undefined) turn.effortUsed = event.effortUsed;
      if (event.status) {
        turn.status = event.status;
      } else if (state.userInterrupted) {
        turn.status = 'interrupted';
      } else if (turn.rateLimit && turn.status === 'rate_limited') {
        turn.status = 'rate_limited';
      } else if (turn.error) {
        turn.status = 'failed';
      } else {
        turn.status = 'completed';
      }
      endTurnRun(sm, state);
      sm.scheduleTurnPersist(state, true);
      break;
    }
  }
}

/** A copy of a harness's record without any secret Sink holds; null when the cleaning cut through its shape. */
function redactedJson<T>(sm: SessionManager, value: T): T | null {
  try {
    return JSON.parse(sm.store.redact(JSON.stringify(value))) as T;
  } catch {
    return null;
  }
}
