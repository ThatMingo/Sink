// Why a chat can only be read now, and when it opens again (PROJECTS-SESSIONS.md).
//
// Most reasons end with something of their own: a turn outside Sink, or a harness deleted in Settings. Two pass by
// themselves and are marked with a cause, so they never outlive what they came from: `harness` (it isn't connected),
// which ends the moment the harness connects, and `look` (its chats could not be read), which ends with the next good
// look.
import type { HarnessId, Session } from '@sink/shared';
import type { SessionManager } from '../session-manager.js';

/** Locks a chat; true when that changed something. */
export function lockSession(
  session: Session,
  reason: string,
  cause?: Session['readOnlyCause'],
): boolean {
  if (session.readOnly && session.readOnlyReason === reason && session.readOnlyCause === cause)
    return false;
  session.readOnly = true;
  session.signs.readOnly = true;
  session.readOnlyReason = reason;
  session.readOnlyCause = cause;
  return true;
}

/** Opens a chat; true when it was locked. */
export function unlockSession(session: Session): boolean {
  if (!session.readOnly) return false;
  session.readOnly = false;
  session.signs.readOnly = false;
  session.readOnlyReason = null;
  delete session.readOnlyCause;
  return true;
}

/**
 * Why this harness's chats are locked now: null while it is connected, and while Sink still asks (then nothing is
 * known). Ask it right where the lock is set: an answer from before a slow question locks chats of a harness that is
 * back (owner, 2026-12-28).
 */
export function harnessLock(sm: SessionManager, id: HarnessId): string | null {
  const status = sm.harnessStatuses.get(id);
  if (!status || status.connectionState === 'connected' || status.connectionState === 'checking')
    return null;
  return status.disconnectReason || status.statusLabel || 'Harness unavailable';
}

/** The harness is connected: the chats that were locked only because it wasn't open again. */
export function openHarnessChats(sm: SessionManager, id: HarnessId): void {
  openChats(sm, (s) => s.harnessId === id && s.readOnlyCause === 'harness');
}

/** A project's chats of a harness could be read again: those locked because they couldn't be open. */
export function openReadChats(sm: SessionManager, projectId: string, id: HarnessId): void {
  openChats(
    sm,
    (s) => s.projectId === projectId && s.harnessId === id && s.readOnlyCause !== undefined,
  );
}

function openChats(sm: SessionManager, which: (session: Session) => boolean): void {
  for (const session of sm.store.listSessions()) {
    if (which(session) && unlockSession(session))
      sm.broadcast({ type: 'session_updated', session: sm.store.upsertSession(session) });
  }
}
