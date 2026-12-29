// Work a chat still does after its reply ended: a harness keeps background subagents going and then goes on by itself
// (`continuesAfterTurn`). It is unfinished work like a running reply: it counts, it shows, it can be stopped, it is cut
// off when Sink or its program ends, and a stopped or deleted chat never comes back from it.
import { harnessTraits } from '@sink/shared';
import type { SessionManager } from '../session-manager.js';
import type { ActiveTurnState } from './helpers.js';
import { endTurnRun, tellEnded } from './turns.js';

/** A harness that goes on by itself once its last background agent ended needs a moment to begin. */
const RETURN_GRACE_MS = 5_000;

export class BackgroundWork {
  /** Replies with background agents at work, also while the reply itself still runs. */
  private readonly withAgents = new Map<string, ActiveTurnState>();
  /**
   * Replies the harness goes on with any moment: it said so (no timer; `times`: it can say it again, for a further agent,
   * before Sink came to the first), or their last background agent just ended.
   */
  private readonly returning = new Map<
    string,
    { state: ActiveTurnState; timer?: NodeJS.Timeout; times?: number }
  >();
  /** Chats whose program must end as soon as the owner's own work in it is done (`endAgents`). */
  readonly closeLater = new Set<string>();

  /** `done`: the harness didn't go on, so nothing of this reply is left. */
  constructor(private readonly done: (state: ActiveTurnState) => void) {}

  /**
   * The one place that says, in the saved reply, whether it ended but still waits for its background agents. Every
   * change below ends here, so the saved reply can't say anything else than what is known.
   */
  mark(state: ActiveTurnState): void {
    const waits = Boolean(state.turn.completedAt) && this.has(state.turnId);
    state.turn.waitsForAgents = waits || undefined;
  }

  /** After the harness told that a background agent of this reply works or ended. */
  agentsChanged(state: ActiveTurnState): void {
    // It said that it goes on, and Sink hasn't come to that yet: that stays so, whatever its agents do meanwhile.
    const goesOn = Boolean(this.returning.get(state.turnId)?.times);
    if (state.turn.agents?.length) {
      if (!goesOn) this.forget(state);
      this.withAgents.set(state.turnId, state);
    } else if (this.withAgents.delete(state.turnId) && state.turn.completedAt && !goesOn) {
      const timer = setTimeout(() => {
        this.returning.delete(state.turnId);
        this.mark(state);
        this.done(state);
      }, RETURN_GRACE_MS);
      timer.unref();
      this.returning.set(state.turnId, { state, timer });
    }
    this.mark(state);
  }

  /** The harness said that it goes on with this ended reply. It takes a moment until that shows (`applyFollowup`). */
  willReturn(state: ActiveTurnState): void {
    const before = this.returning.get(state.turnId);
    clearTimeout(before?.timer);
    this.returning.set(state.turnId, { state, times: (before?.times ?? 0) + 1 });
    this.mark(state);
  }

  /** It went on, or can't. Other background agents of this reply work on. */
  returned(state: ActiveTurnState): void {
    const now = this.returning.get(state.turnId);
    clearTimeout(now?.timer);
    if (now?.times && now.times > 1) now.times--;
    else this.returning.delete(state.turnId);
    this.mark(state);
  }

  /** Nothing of this reply works in the background any more. */
  forget(state: ActiveTurnState): void {
    this.withAgents.delete(state.turnId);
    clearTimeout(this.returning.get(state.turnId)?.timer);
    this.returning.delete(state.turnId);
    this.mark(state);
  }

  /** The reply with background agents at work, for the screen. */
  get(turnId: string): ActiveTurnState | undefined {
    return this.withAgents.get(turnId);
  }

  has(turnId: string): boolean {
    return this.withAgents.has(turnId) || this.returning.has(turnId);
  }

  all(): ActiveTurnState[] {
    const returning = [...this.returning.values()].map((r) => r.state);
    return [...new Set([...this.withAgents.values(), ...returning])];
  }

  /** Ended replies of this chat that still have work, also one that is just being saved. */
  of(sessionId: string): ActiveTurnState[] {
    return this.all().filter((s) => s.sessionId === sessionId && s.completed);
  }
}

/** The chat list says that a chat works while only its subagents do. */
export function showBackground(sm: SessionManager, sessionId: string, failed = false): void {
  const session = sm.store.getSession(sessionId);
  if (!session) return;
  const works = sm.background.of(sessionId).length > 0;
  if (works === Boolean(session.signs.agentsWorking) && !failed) return;
  session.signs.agentsWorking = works;
  if (failed) session.signs.failed = true;
  sm.broadcast({ type: 'session_updated', session: sm.store.upsertSession(session) });
}

/** The ended reply has nothing left to do: saved, shown, and told to whoever waits for it. */
async function settle(
  sm: SessionManager,
  state: ActiveTurnState,
  { ended = false, failed = false } = {},
): Promise<void> {
  let told = false;
  // One that is just being saved is saved and shown with this in a moment (`finalizeTurn`).
  if (sm.activeTurns.get(state.sessionId) !== state) {
    const saved = sm.store.getSession(state.sessionId) && sm.store.currentTurn(state.turn);
    if (saved) {
      sm.scheduleTurnPersist(state, true);
      // Only now it is as finished as any other reply, so now it is told like one.
      told = ended;
      const type = ended ? 'turn_completed' : 'turn_updated';
      sm.broadcast({ type, sessionId: state.sessionId, turn: saved });
    }
  }
  showBackground(sm, state.sessionId, failed);
  if (told) tellEnded(sm, state);
  sm.helperChats.changed(state.sessionId);
  await closeWhenFree(sm, state.sessionId);
}

/** The harness didn't go on after its last background agent: the reply is as finished as it will be. */
export function backgroundDone(sm: SessionManager, state: ActiveTurnState): Promise<void> {
  // A reply that failed was told when it did.
  return settle(sm, state, { ended: state.turn.status === 'completed' });
}

/** The program ended while its background agents worked: the reply never got what it waited for. */
export function backgroundCutOff(sm: SessionManager, state: ActiveTurnState): Promise<void> {
  const { turn } = state;
  state.stopped = true;
  sm.background.forget(state);
  const cut = turn.status === 'completed';
  if (cut) {
    turn.status = 'failed';
    turn.error = `${sm.harnessName(state.harnessId)} ended while its subagents were still working.`;
  }
  const unseen = !sm.isSessionViewedByAnyClient(state.sessionId);
  const failed = cut && unseen && !sm.activeTurns.has(state.sessionId);
  return settle(sm, state, { ended: cut, failed });
}

/**
 * Closes the program that works for this chat, and with it every subagent in it. The next message starts a new one,
 * which goes on with the same conversation. Only for harnesses with a program per chat, as those that go on after a turn.
 */
async function closeProgramOf(
  sm: SessionManager,
  { sessionId, harnessId }: Pick<ActiveTurnState, 'sessionId' | 'harnessId'>,
): Promise<void> {
  sm.background.closeLater.delete(sessionId);
  const connector = sm.connectors[harnessId];
  if (!connector || !harnessTraits(harnessId).continuesAfterTurn) return;
  const own = connector
    .listRunningProcesses()
    .filter((p) => p.activeSessionIds.includes(sessionId));
  const closed = await Promise.allSettled(own.map((p) => connector.closeProcess(p.processId)));
  for (const result of closed)
    if (result.status === 'rejected')
      sm.store.recordError(`interrupt:${harnessId}`, sm.store.redact(String(result.reason)));
}

/** Other work in this chat that nobody stopped: the owner's own, or a later task. It goes on. */
function otherWork(sm: SessionManager, state: ActiveTurnState): boolean {
  if (!state.askedBy) return false;
  const active = sm.activeTurns.get(state.sessionId);
  const all = [...(active ? [active] : []), ...sm.background.of(state.sessionId)];
  return all.some(
    (s) => s !== state && !s.stopped && !s.userInterrupted && sm.helperChats.mayReturn(s),
  );
}

/**
 * Ends these subagents: with their program, unless there is other work in it (`otherWork`). Then only they end, where the
 * harness can do that, and else the program closes as soon as that work is done.
 */
async function endAgents(sm: SessionManager, state: ActiveTurnState, ids: string[]): Promise<void> {
  if (!otherWork(sm, state)) return closeProgramOf(sm, state);
  if (ids.length) {
    const stopped = await sm.connectors[state.harnessId]
      ?.stopSubagents?.(state.sessionId, ids)
      .catch((err: unknown) => {
        sm.store.recordError(`interrupt:${state.harnessId}`, sm.store.redact(String(err)));
        return false;
      });
    if (stopped) return;
  }
  sm.background.closeLater.add(state.sessionId);
  // The owner's work may have ended while the harness was asked.
  await closeWhenFree(sm, state.sessionId);
}

/**
 * A stopped task of another agent shows life: its program was left open for other work in the chat, and it started one
 * more subagent there or goes on by itself. That ends like what Stop found.
 */
export async function endStoppedWork(
  sm: SessionManager,
  state: ActiveTurnState,
  ids: string[],
): Promise<void> {
  if (sm.store.getSession(state.sessionId)) await endAgents(sm, state, ids);
}

/** Closes the program of a chat whose stopped subagents still wait for that, once the owner's own work there is done. */
export async function closeWhenFree(sm: SessionManager, sessionId: string): Promise<void> {
  if (!sm.background.closeLater.has(sessionId)) return;
  const active = sm.activeTurns.get(sessionId);
  if ((active && !active.completed) || sm.background.of(sessionId).length) return;
  const session = sm.store.getSession(sessionId);
  if (session) await closeProgramOf(sm, { sessionId, harnessId: session.harnessId });
  else sm.background.closeLater.delete(sessionId);
}

/** Stops what an ended reply still does in the background, for good: the harness can't go on with it. */
export async function stopBackground(sm: SessionManager, state: ActiveTurnState): Promise<void> {
  state.stopped = true;
  state.userInterrupted = true;
  const ids = (state.turn.agents ?? []).map((a) => a.id);
  sm.background.forget(state);
  sm.cancelApprovalsForTurn(state.sessionId, state.turnId);
  if (sm.store.currentTurn(state.turn)) {
    endTurnRun(sm, state);
    state.turn.agents = [];
    state.turn.status = 'interrupted';
    if (sm.closing) state.turn.interruptedByServerRestart = true;
  }
  await settle(sm, state);
  await endAgents(sm, state, ids);
}

/**
 * Stop on a helper's reply that ended and is just being saved, with nothing known to work after it. Its program ends all
 * the same: a subagent it hasn't told about yet would go on, and only the program knows. The answer it gave stays.
 */
export async function stopWhileSaving(sm: SessionManager, state: ActiveTurnState): Promise<void> {
  if (!harnessTraits(state.harnessId).continuesAfterTurn) return;
  state.stopped = true;
  await endAgents(sm, state, []);
}

/** The same for several replies of one chat: none of them keeps the program open for another. */
export async function stopAllBackground(
  sm: SessionManager,
  states: readonly ActiveTurnState[],
): Promise<void> {
  for (const state of states) state.stopped = state.userInterrupted = true;
  for (const state of states) await stopBackground(sm, state);
}

/**
 * After Stop on a running reply that answers an agent: its background agents end too, also where the harness lets them
 * go on. (In a chat of the owner's own they go on there, and a second Stop ends them.)
 */
export async function stopLeftovers(sm: SessionManager, state: ActiveTurnState): Promise<void> {
  if (!state.askedBy) return;
  state.stopped = true;
  // Also with none known: its program may start another, or go on by itself, and nobody would see it.
  const ids = (state.turn.agents ?? []).map((a) => a.id);
  sm.background.forget(state);
  state.turn.agents = [];
  if (ids.length) await settle(sm, state);
  await endAgents(sm, state, ids);
}
