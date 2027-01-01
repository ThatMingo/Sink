import crypto from 'node:crypto';
// Running and ending a turn, undo, rate limits, and sending the next queued message.
import { findMadePictures } from './turn-pictures.js';
import { harnessTraits, type Session, type Turn, type UndoPreview } from '@sink/shared';
import type { ConnectorTurnEvent, SendTurnContext } from '../connectors/types.js';
import type { SessionManager } from '../session-manager.js';
import { StoreError } from '../store.js';
import { goesToSignIn } from '../limit-holds.js';
import { refreshLimitHolds, takeLimitNews, updateLimitHold } from './limits.js';
import { effortForTurn, QueueItemNotTaken } from './helpers.js';
import { dropQueuedAlreadySent } from './queue.js';
import { placeMessage } from './send.js';
import { type ActiveTurnState, markTurnEnded } from './helpers.js';
import { currentListsRun } from './harnesses.js';
import { holdChat, whichWorks } from './versions.js';
import { backgroundDone, closeWhenFree, endStoppedWork, stopBackground } from './background.js';

export function undoableTurn(
  sm: SessionManager,
  sessionId: string,
  turnId: string,
): { session: Session; turn: Turn } {
  const session = sm.store.getSession(sessionId);
  const turn = sm.store.getSessionTurns(sessionId).find((t) => t.id === turnId);
  if (!session || !turn) throw new StoreError('Turn not found', 404);
  if (session.readOnly) throw new StoreError(session.readOnlyReason || 'Session is read-only', 409);
  const working = whichWorks(sm, session);
  if (working)
    throw new StoreError(
      working === 'this'
        ? 'The session is working'
        : 'The agent still works in another version of this chat. Undo the turn once it is done.',
      409,
    );
  const held = sm.heldChats.get(sessionId);
  if (held)
    throw new StoreError(
      held === 'undo'
        ? 'Undo turn is already running'
        : 'A message of this chat is being edited. Undo the turn once it is done.',
      409,
    );
  if (turn.undone) throw new StoreError('The turn is already undone', 409);
  return { session, turn };
}

export async function undoTurn(
  sm: SessionManager,
  sessionId: string,
  turnId: string,
): Promise<{ turn: Turn; undone: UndoPreview }> {
  const { session, turn } = sm.undoableTurn(sessionId, turnId);
  const letGo = holdChat(sm, session, 'undo');
  try {
    const done = await undoHeldTurn(sm, session, turn);
    if (!done) throw new StoreError('Sink has no record of what this turn changed', 404);
    return done;
  } finally {
    letGo();
  }
}

/** The undo itself, in a chat that is held (`holdChat`). Null without a record of what the turn changed. */
export async function undoHeldTurn(
  sm: SessionManager,
  session: Session,
  { id: turnId, externalTurnId }: Turn,
): Promise<{ turn: Turn; undone: UndoPreview } | null> {
  const sessionId = session.id;
  const project = sm.store.getProject(session.projectId);
  const connector = sm.connectors[session.harnessId];
  if (connector?.undoTurn && project) {
    await connector.undoTurn({
      sessionId,
      externalSessionId: session.externalSessionId,
      externalTurnId: externalTurnId ?? null,
      projectPath: project.path,
      dataDir: sm.config.dataDir,
    });
  }
  const undone = await sm.changes.undo(sessionId, turnId);
  if (!undone) return null;
  const turns = sm.store.getSessionTurns(sessionId);
  const saved = turns.find((t) => t.id === turnId)!;
  saved.undone = true;
  saved.canUndo = false;
  saved.undoSkipped = [...undone.skippedFiles, ...undone.skippedBranches];
  const reversed = new Set(undone.files.map((f) => f.name));
  saved.filesChanged = saved.filesChanged?.map((f) =>
    reversed.has(f.path) ? { ...f, undone: true } : f,
  );
  sm.store.saveSessionTurns(sessionId, turns);
  sm.broadcast({ type: 'turn_updated', sessionId, turn: saved });
  return { turn: saved, undone };
}

export async function executeTurn(
  sm: SessionManager,
  state: ActiveTurnState,
  session: Session,
  projectPath: string,
): Promise<void> {
  const connector = sm.connector(session.harnessId);
  const settings = sm.store.getSettings();

  // Pi and Claude Code can emit reports and start additional native runs after the first run
  // settles (background subagents). Deliver those events after the original turn write, in
  // their wire order.
  const continues = harnessTraits(session.harnessId).continuesAfterTurn;
  let firstRunSettled = false;
  // The end of a run is being saved, or no run has ended yet. Files are looked at for that, so it takes a moment.
  let saving = true;
  // The harness said so often that it goes on, and Sink hasn't come to it yet.
  let returns = 0;
  let resolveOriginalTurn!: () => void;
  let continuation = new Promise<void>((resolve) => {
    resolveOriginalTurn = resolve;
  });
  const onEvent = (event: ConnectorTurnEvent) => {
    if (state.stopped && state.askedBy && state.completed) {
      if (event.type === 'turn_resumed') return void endStoppedWork(sm, state, []);
      if (event.type === 'agent_activity' && event.active)
        return void endStoppedWork(sm, state, [event.agent.id]);
    }
    // What works in the background is known at once, not only after the save: Stop, or the end of Sink, can come
    // meanwhile. (Once the harness goes on, its events belong to what comes next and keep their order.)
    if (event.type === 'turn_resumed') {
      returns += 1;
      // Stopped, or asked for by a chat that was: it never goes on (`applyFollowup`).
      if (firstRunSettled && !state.stopped && sm.helperChats.mayReturn(state)) {
        // The saved reply may be newer than this one (Undo turn): saving over it would lose that.
        sm.store.currentTurn(state.turn);
        sm.background.willReturn(state);
        sm.scheduleTurnPersist(state, true);
      }
    }
    const known = event.type === 'agent_activity' && saving && returns === 0;
    if (firstRunSettled && !known) {
      continuation = continuation
        .then(async () => {
          if (event.type === 'turn_resumed') returns -= 1;
          if (event.type === 'completed') saving = true;
          try {
            await sm.applyFollowup(state, event);
          } finally {
            saving = false;
          }
        })
        .catch((err) =>
          sm.store.recordError(`${session.harnessId}-followup`, sm.store.redact(String(err))),
        );
      return;
    }
    sm.handleConnectorEvent(state, event);
    if (continues && event.type === 'completed') firstRunSettled = true;
  };

  state.listsRun = currentListsRun(sm, session.harnessId);
  const ctx: SendTurnContext = {
    sessionId: session.id,
    turnId: state.turnId,
    projectId: session.projectId,
    projectPath,
    externalSessionId: session.externalSessionId,
    externalSessionPath: session.externalSessionPath,
    text: state.turn.userMessage.text,
    attachments: state.turn.userMessage.attachments,
    model: session.model,
    effort: effortForTurn(session, sm.store.getCapabilities(session.harnessId)),
    approvalMode: session.approvalMode,
    permissionModes: session.permissionModes,
    extraControlValues: session.extraControlValues,
    litellm: sm.litellm.getRuntimeConfig(),
    dataDir: sm.config.dataDir,
    detailedLog: settings.general.detailedLog,
    openAgentDoor: (waitMs, keep) => sm.helperChats.door.issue(session.id, waitMs, keep),
    asksNobody: !sm.helperChats.mayAsk(session),
    markChat: sm.packageRequests ? (keep) => sm.packageRequests!.mark(session.id, keep) : undefined,
    openAgentGit: sm.agentGit ? (keep) => sm.agentGit!.issue(session.id, keep) : undefined,
    signal: state.controller.signal,
    onEvent,
    requestApproval: async (req) => {
      if (firstRunSettled) await continuation;
      return sm.handleApprovalRequest(state, req);
    },
  };

  try {
    await sm.changes.startTurn(session.id, state.turnId, projectPath);
    // Stopped before the harness got anything.
    if (!state.userInterrupted) await connector.sendTurn(ctx);
  } catch (err) {
    if (!state.userInterrupted && !state.controller.signal.aborted) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      const safeMsg = sm.store.redact(rawMsg);
      state.turn.error = state.turn.error || safeMsg;
      state.turn.status = 'failed';
      sm.store.recordError(`turn:${session.harnessId}`, safeMsg);
    }
  } finally {
    try {
      await sm.finalizeTurn(state);
    } finally {
      saving = false;
      resolveOriginalTurn();
    }
  }
}

/**
 * The agent starts again by itself after its run ended (a background subagent finished). The reply that ended
 * the run was already shown as the answer: it stays a reply, and the new work shows after it in its own Work
 * block. It used to be filed as text between steps, so it folded away into the Work (owner, 2026-12-08).
 */
function keepReplyBeforeResume(turn: Turn): void {
  if (!turn.answerText) return;
  const now = new Date().toISOString();
  placeMessage(turn, {
    id: crypto.randomUUID(),
    type: 'prose',
    text: turn.answerText,
    streaming: false,
    createdAt: now,
    replyEndedAt: turn.completedAt ?? now,
  });
  turn.answerText = '';
}

export async function applyFollowup(
  sm: SessionManager,
  state: ActiveTurnState,
  event: ConnectorTurnEvent,
): Promise<void> {
  const session = sm.store.getSession(state.sessionId);
  if (!session) {
    sm.background.forget(state);
    return;
  }
  // Stopped for good: what its program still said before it ended changes nothing. Used tokens count all the same.
  if (state.completed && state.stopped && event.type !== 'tokens_used') return;
  if (event.type === 'turn_resumed') {
    // The owner's own reply runs: what the harness says now goes into that one.
    if (sm.activeTurns.has(session.id)) {
      sm.background.returned(state);
      if (!sm.background.has(state.turnId)) await backgroundDone(sm, state);
      return;
    }
    if (!sm.helperChats.mayReturn(state)) return stopBackground(sm, state);
    const saved = sm.store.currentTurn(state.turn);
    if (saved) state.turn = saved;
    if (!saved) return sm.background.forget(state);
    const project = sm.store.getProject(session.projectId);
    if (project)
      sm.changes.resumeTurn(
        session.id,
        state.turnId,
        project.path,
        state.turn.workItems.flatMap((w) =>
          w.type === 'step' && !['running', 'unknown'].includes(w.step.status) ? [w.step.id] : [],
        ),
      );
    keepReplyBeforeResume(state.turn);
    state.turn.status = 'running';
    state.turn.completedAt = null;
    // Its other background agents work on meanwhile.
    sm.background.returned(state);
    state.turn.durationMs = null;
    state.controller = new AbortController();
    state.userInterrupted = false;
    state.completed = false;
    sm.activeTurns.set(session.id, state);
    session.activeTurnId = state.turnId;
    session.signs.working = true;
    session.signs.agentsWorking = sm.background.of(session.id).length > 0;
    session.signs.failed = false;
    if (state.askedBy) sm.helperChats.goesOn(session, state.turnId);
    sm.broadcast({ type: 'session_updated', session: sm.store.upsertSession(session) });
    sm.broadcast({ type: 'turn_started', sessionId: session.id, turn: state.turn });
    sm.scheduleTurnPersist(state, true);
    return;
  }
  const active = sm.activeTurns.get(session.id);
  // Tokens reported after the turn ended were still used (the Usage Panel); they change nothing in the turn.
  if (state.completed && event.type === 'tokens_used') return sm.handleConnectorEvent(state, event);
  if (state.completed && (event.type === 'harness_event' || event.type === 'agent_activity')) {
    const saved = sm.store.currentTurn(state.turn);
    if (!saved) return;
    state.turn = saved;
  } else if (active !== state) {
    return;
  }
  sm.handleConnectorEvent(state, event);
  sm.helperChats.changed(session.id);
  if (!state.completed && event.type === 'completed') await sm.finalizeTurn(state);
}

/**
 * The turn's run has ended (the harness said "completed", a fatal error, or the turn is being finalized): notes
 * the end time and settles everything still open in the turn at that same moment. A saved turn that says it
 * ended never shows a step still running, thinking or reply text still streaming, or a background agent that
 * this harness ends with the turn. A result that comes later still replaces the settled state.
 */
export function endTurnRun(
  sm: SessionManager,
  state: ActiveTurnState,
  now = new Date().toISOString(),
): void {
  const { turn } = state;
  markTurnEnded(turn, now);
  turn.coldStartNotice = null;
  sm.closeActiveThinkingItems(turn);
  // Pi and Claude Code keep background agents going after the turn; they report when each ends.
  if (
    !harnessTraits(state.harnessId).continuesAfterTurn ||
    (harnessTraits(state.harnessId).endsBackgroundAgentsOnStopOrError &&
      (state.userInterrupted || Boolean(turn.error)))
  ) {
    turn.agents = [];
    sm.background.forget(state);
  }
  // It has an end time now, so what still works for it is what it waits for.
  sm.background.mark(state);
  for (const item of turn.workItems) {
    if (item.type === 'prose' || item.type === 'subagent_prose') {
      item.streaming = false;
    } else if (item.type === 'step' && item.step.status === 'running') {
      // SINK-38: No result from the harness is no evidence that the step worked.
      item.step.status = state.userInterrupted ? 'cancelled' : 'unknown';
      item.step.completedAt = now;
      item.step.liveOutput = null;
    }
  }
}

/**
 * The notice that an agent finished or failed (Settings, Notifications), once nothing of the reply is left to come: one
 * that waits for its background agents isn't finished. A helper's end is told to the agent that asked, not to the owner,
 * unless that one has stopped working and nobody would hear of it.
 */
export function tellEnded(sm: SessionManager, { sessionId, turnId, turn }: ActiveTurnState): void {
  const session = sm.store.getSession(sessionId);
  if (!session || sm.helperChats.bossIsWaiting(session, turnId)) return;
  const { agentFinished, agentFailed } = sm.store.getSettings().notifications;
  const finished = turn.status === 'completed' && !turn.waitsForAgents;
  const failed = turn.status === 'failed' || turn.status === 'rate_limited';
  if (!(finished && agentFinished) && !(failed && agentFailed)) return;
  const projectName = sm.store.getProject(session.projectId)?.name ?? 'Project';
  const title = session.customLabel || session.title;
  sm.broadcast({
    type: 'notification',
    kind: finished ? 'agent_finished' : 'agent_failed',
    sessionId,
    projectId: session.projectId,
    title: `${projectName} — ${finished ? 'Finished' : 'Failed'}`,
    body: finished ? title : turn.error || turn.rateLimit?.message || title,
  });
}

export async function finalizeTurn(sm: SessionManager, state: ActiveTurnState): Promise<void> {
  if (state.completed) return;
  state.completed = true;
  // A turn that ends has stopped compacting, whether or not the harness said so.
  sm.compactingSessions.delete(state.sessionId);

  if (state.persistTimer) {
    clearTimeout(state.persistTimer);
    state.persistTimer = null;
  }

  // Cancel any dangling pending approvals for this turn
  sm.cancelApprovalsForTurn(state.sessionId, state.turnId);

  const { turn, sessionId } = state;
  const now = new Date().toISOString();
  // Keeps the end time the harness's "completed" already saved, so the saved turn's end never moves; settles
  // anything that came in since.
  endTurnRun(sm, state, now);

  // Ensure terminal status
  if (turn.status === 'starting' || turn.status === 'running') {
    if (state.userInterrupted || state.controller.signal.aborted) {
      turn.status = 'interrupted';
    } else if (turn.error) {
      turn.status = 'failed';
    } else {
      turn.status = 'completed';
    }
  }

  if (sm.closing && turn.status === 'interrupted') turn.interruptedByServerRestart = true;

  const changed = await sm.changes.finishTurn(state.turnId).catch((err) => {
    sm.store.recordError('changed-files', err instanceof Error ? err.message : String(err));
    return null;
  });
  // When that failed, what was known so far stays shown.
  if (changed) turn.filesChanged = changed.files.length > 0 ? changed.files : undefined;
  turn.canUndo = changed?.canUndo ?? false;
  if (turn.canUndo && turn.undone) {
    // Undone, and then the harness went on and changed more: that can be undone too.
    turn.undone = undefined;
    turn.undoSkipped = undefined;
  }

  const project = sm.store.getProject(sm.store.getSession(sessionId)?.projectId ?? '');
  // Without the agents' box, what was known so far stays.
  if (project)
    turn.pictures = await findMadePictures(turn, project.path).catch(() => turn.pictures);

  // Before the chat is free for its next message: that one must not go to a program that is about to end.
  await closeWhenFree(sm, sessionId);

  // The final save and the completion message describe the same revision.
  if (turn.liveRevision !== undefined) turn.liveRevision++;
  sm.persistTurn(state);
  sm.activeTurns.delete(sessionId);

  // Update session metadata & signs
  const latestSession = sm.store.getSession(sessionId);
  let savedSession: Session | null = null;
  if (latestSession) {
    latestSession.activeTurnId = null;
    latestSession.lastActivityAt = now;
    latestSession.signs.working = false;
    latestSession.signs.agentsWorking = sm.background.of(sessionId).length > 0;

    const isFailed = turn.status === 'failed' || turn.status === 'rate_limited';
    const viewed = sm.isSessionViewedByAnyClient(sessionId);

    if (isFailed) {
      latestSession.signs.failed = !viewed;
      latestSession.signs.newMessages = false;
    } else if (turn.status === 'completed' && !viewed) {
      latestSession.signs.newMessages = true;
    }

    savedSession = sm.store.upsertSession(latestSession);
  }

  sm.broadcast({ type: 'turn_completed', sessionId, turn });
  if (savedSession) {
    sm.broadcast({ type: 'session_updated', session: savedSession });
  }
  sm.broadcast({
    type: 'harness_status_updated',
    harnesses: sm.getHarnessStatuses(),
  });

  sm.helperChats.changed(sessionId);

  tellEnded(sm, state);

  // How the reply ended is what holds this chat or frees it (sessions/limits.ts): refused by a limit, this chat waits,
  // on this model, route and account; went through, this chat's refusal of this model ends. Nothing else changes.
  if (savedSession && turn.status === 'rate_limited' && turn.rateLimit && !turn.rateLimit.warning)
    takeLimitNews(sm, {
      sessionId: savedSession.id,
      harnessId: savedSession.harnessId,
      model: state.model,
      generation: state.limitsGeneration,
      info: turn.rateLimit,
    });
  else if (savedSession && turn.status === 'completed')
    takeLimitNews(sm, {
      sessionId: savedSession.id,
      harnessId: savedSession.harnessId,
      model: state.model,
      generation: state.limitsGeneration,
      info: null,
    });
  // Queue auto-drain: ONLY after a turn that went through or one a limit refused (never on user stop or error), and
  // only once no limit holds the chat back (else it waits for the reset).
  if (savedSession && (turn.status === 'completed' || turn.status === 'rate_limited'))
    sm.armQueueWait(savedSession.id);
}

/** The longest one timer waits before the wait is worked out again from the clock (a timer can't wait a month). */
const QUEUE_WAIT_STEP_MS = 60 * 60 * 1000;
/** Sent this long after the reset, so the harness's own clock agrees the limit is over. */
const QUEUE_WAIT_MARGIN_MS = 1500;
/** A chat with a waiting queue that couldn't be read is looked at again after this. */
const UNREADABLE_AGAIN_MS = 30_000;

/**
 * The queue follows the chat's one answer on its limits (`Session.limitHold`, sessions/limits.ts), the same one the
 * Composer and the phone follow: free, or wait until a time (the owner's Steer sends now). While it waits, a timer works the
 * answer out again then (however far away: a weekly limit too). Once nothing holds the chat back, a queue that a limit
 * stopped is sent.
 * A queue left after a failed or stopped turn stays where it is (the owner decides).
 *
 * What the chat's helpers answered after its agent stopped waiting goes the same way, behind the owner's messages.
 */
export function armQueueWait(sm: SessionManager, sessionId: string): void {
  const existing = sm.rateLimitTimers.get(sessionId);
  if (existing) clearTimeout(existing);
  sm.rateLimitTimers.delete(sessionId);
  // The next start of Sink goes on with it (`resumeQueueWaits`).
  if (sm.closing) return;

  // The answer as of now (a time may have passed since it was last worked out).
  const session = updateLimitHold(sm, sessionId);
  if (!session || session.readOnly) return;
  if (sm.activeTurns.has(sessionId) || sm.heldChats.has(sessionId)) return;
  if (!session.queuedMessages.length && !sm.helperChats.hasNews(session)) return;
  const hold = session.limitHold;
  if (!hold) {
    // Why the queue stopped: after a turn that went through or was refused by a limit, it goes on now.
    let last: Turn | undefined;
    try {
      last = sm.store.getSessionTurns(sessionId).at(-1);
    } catch {
      // The chat can't be read now (reported where it is read): its queue stays, and is looked at again. Nothing may be
      // thrown here: from a timer it would end Sink, and with it every reply that waits to be saved.
      const again = setTimeout(() => armQueueWait(sm, sessionId), UNREADABLE_AGAIN_MS);
      again.unref();
      sm.rateLimitTimers.set(sessionId, again);
      return;
    }
    if (!last || last.status === 'completed' || last.status === 'rate_limited')
      sm.drainNextQueuedMessage(sessionId);
    return;
  }
  // The answer only ever holds a time that is still ahead.
  const delayMs = Date.parse(hold.until) + QUEUE_WAIT_MARGIN_MS - Date.now();
  const timer = setTimeout(
    () => {
      sm.rateLimitTimers.delete(sessionId);
      armQueueWait(sm, sessionId);
    },
    Math.max(QUEUE_WAIT_MARGIN_MS, Math.min(delayMs, QUEUE_WAIT_STEP_MS)),
  );
  timer.unref();
  sm.rateLimitTimers.set(sessionId, timer);
}

/**
 * At start: every chat gets its answer again (a time may have passed while Sink was off), and a waiting queue follows
 * it. A chat saved by an older Sink gets its refusal once from its refused last reply, on the model that reply used
 * (GPT's fourth M3 re-check, medium 2: never on the model chosen since), and on the account signed in now only when
 * that reply went to the harness's sign-in and the chat still uses that model.
 */
export function resumeQueueWaits(sm: SessionManager): void {
  dropQueuedAlreadySent(sm);
  sm.helperChats.dropAlreadySent();
  for (const session of sm.store.listSessions()) {
    const kept = (session as Session & { limitVerdict?: OldVerdict | null }).limitVerdict;
    if (kept !== undefined) {
      delete (session as Session & { limitVerdict?: unknown }).limitVerdict;
      sm.store.upsertSession(session);
    }
    if (!kept?.refused && !(session.limitHold === undefined && session.queuedMessages.length))
      continue;
    let last: Turn | undefined;
    try {
      last = sm.store.getSessionTurns(session.id).at(-1);
    } catch {
      continue; // A transcript that can't be read is reported where it is read.
    }
    const lastRefused = last?.status === 'rate_limited' && !last.rateLimit?.warning;
    // The older Sink's word on the chat, or else its refused last reply; nothing else holds it.
    if (!kept?.refused && !lastRefused) continue;
    // The model the refused reply used; one that didn't say (an older Sink) counts only while the chat keeps its model.
    const model = (lastRefused ? last?.modelUsed : undefined) ?? session.model ?? '';
    const signIn = goesToSignIn(model);
    sm.limitHolds.refuse({
      sessionId: session.id,
      model,
      signIn,
      ...(signIn ? { generation: sm.reportedLimits.generation(session.harnessId) } : {}),
      limitName: (kept?.refused ? kept.limitName : last?.rateLimit?.limitName) ?? null,
      resetsAt: (kept?.refused ? kept.resetsAt : last?.rateLimit?.resetsAt) ?? null,
      receivedAt:
        (kept?.refused ? kept.at : (last?.completedAt ?? last?.startedAt)) ??
        new Date().toISOString(),
    });
  }
  refreshLimitHolds(sm, 'all');
}

/** The word on a chat's limit that Sink kept on the chat on 2026-12-20 (before limit-holds.ts). */
interface OldVerdict {
  refused?: boolean;
  resetsAt?: string | null;
  limitName?: string | null;
  at: string;
}

export function drainNextQueuedMessage(sm: SessionManager, sessionId: string): void {
  const session = sm.store.getSession(sessionId);
  if (!session || session.readOnly || sm.activeTurns.has(sessionId)) return;
  // Already on its way: a second call while the first is still starting its turn waits for it. A queued message being
  // steered into the turn that just ended goes first, once the harness answered (steerSession sends the queue on).
  if (sm.drainingQueues.has(sessionId) || sm.steeringSessions.has(sessionId)) return;

  const nextItem = session.queuedMessages[0];
  if (!nextItem && !sm.helperChats.hasNews(session)) return;
  sm.drainingQueues.add(sessionId);

  // Only the message's id goes along: sendTurn takes it out of the queue, with its words of that moment, in the same
  // save that starts its turn (SINK-39; GPT's fourth M3 re-check). If it can't be sent, it stays and the user is told.
  let next: 'again' | 'wait' | null = null;
  void sm
    .sendTurn(
      sessionId,
      { text: '', mode: 'send' },
      { automatic: true, ...(nextItem ? { queueItemId: nextItem.id } : { helperNews: true }) },
    )
    .catch((err) => {
      if (err instanceof QueueItemNotTaken) {
        // Deleted or taken meanwhile: the next one goes. A limit came meanwhile: the queue waits for it. A reply
        // started meanwhile: its end sends the queue on.
        next = err.reason === 'gone' ? 'again' : err.reason === 'held' ? 'wait' : null;
        return;
      }
      const safeMsg = sm.store.redact(err instanceof Error ? err.message : String(err));
      sm.store.recordError('queue-drain', safeMsg);
      sm.broadcast({
        type: 'error',
        message: nextItem
          ? `The queued message could not be sent and stays in the queue: ${safeMsg}`
          : `A helper is done, but its answer could not be sent to the agent that asked: ${safeMsg}`,
      });
    })
    .finally(() => {
      sm.drainingQueues.delete(sessionId);
      if (next === 'again') drainNextQueuedMessage(sm, sessionId);
      else if (next === 'wait') sm.armQueueWait(sessionId);
    });
}
