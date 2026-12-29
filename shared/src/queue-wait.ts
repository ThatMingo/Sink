// Whether a chat is held back by a limit now (CHAT.md "Agent reply" and "Queue"). The server decides it from the
// limits that cover the chat's requests (server/src/limit-holds.ts) and keeps the answer on the chat
// (`Session.limitHold`); the server's queue, the Composer and the phone all follow that one answer (GPT's third M3
// re-check). A refused reply stays as it was written: history, never read to decide what happens now.
import type { Session } from './types.js';

/**
 * Which models of a subscription a limit holds back. Absent: every model of that subscription. Claude's weekly Opus and
 * Sonnet limits hold back only that family (GPT's review of the plan).
 */
export type LimitScope = 'opus' | 'sonnet';

/**
 * The server's answer for one chat, from every limit that covers its requests now: held until a time. Absent or null:
 * nothing holds the chat back.
 */
export interface SessionLimitHold {
  /** When the hold ends by itself (the owner's Steer sends before that). */
  until: string;
  /** The refusal gave no time: `until` is when Sink tries again, not when the limit is known to end. */
  guessed?: true;
  /** Which limit, in plain words ("weekly limit"), when known. */
  limitName: string | null;
}

/** Which models a limit holds back, from the harness's name for the limit (Claude Code's `rateLimitType`). */
export function limitScopeOf(limitType: string | null | undefined): LimitScope | undefined {
  if (limitType === 'seven_day_opus') return 'opus';
  if (limitType === 'seven_day_sonnet') return 'sonnet';
  return undefined;
}

/** Whether the chat is held back now: the server's answer, with its time (if any) still ahead. */
export function limitHolds(
  session: Pick<Session, 'limitHold'> | null | undefined,
  nowMs = Date.now(),
): boolean {
  const hold = session?.limitHold;
  if (!hold) return false;
  const until = Date.parse(hold.until);
  return !Number.isFinite(until) || until > nowMs;
}

/** The time the chat's queue waits for, while it is still ahead; null when nothing holds it. */
export function queueWaitsUntil(
  session: Pick<Session, 'limitHold'> | null | undefined,
  nowMs = Date.now(),
): string | null {
  const until = session?.limitHold?.until ?? null;
  return until && limitHolds(session, nowMs) ? until : null;
}
