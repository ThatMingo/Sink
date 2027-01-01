// Deleting a chat (PROJECTS-SESSIONS.md): with all its versions from before an edit or a retry, and where the user says
// so with its helper chats and its forks.
import type { AlsoDelete, Session } from '@sink/shared';
import type { SessionManager } from '../session-manager.js';
import { StoreError } from '../store.js';
import { deleteSession } from './session-ops.js';

/** All versions of this chat, the one in the list first. */
export function versionsOf(sm: SessionManager, session: Session): Session[] {
  const newest = (session.olderVersionOf && sm.store.getSession(session.olderVersionOf)) || session;
  return [newest, ...sm.store.listSessions().filter((s) => s.olderVersionOf === newest.id)];
}

/**
 * When one can't be deleted now, what is left stays one chat in the list, and the user sees why and can try again. A
 * helper chat whose harness can't delete chats stays, as everywhere.
 */
export async function deleteChat(
  sm: SessionManager,
  sessionId: string,
  { helpers = false, forks = false }: Partial<AlsoDelete> = {},
): Promise<void> {
  const session = sm.store.getSession(sessionId);
  if (!session) throw new StoreError('Session not found', 404);
  const chats = new Map(versionsOf(sm, session).map((s) => [s.id, s]));
  const own = [...chats.keys()];
  if (forks) {
    const isFork = (s: Session) =>
      s.forkedFrom && chats.has(s.forkedFrom.sessionId) && !chats.has(s.id);
    // Again until no more are found: forks of forks.
    for (let found; (found = sm.store.listSessions().find(isFork));)
      for (const version of versionsOf(sm, found)) chats.set(version.id, version);
  }

  if (helpers) {
    for (const id of own) {
      // First the one who asks: a chat that still works could ask for another helper meanwhile.
      await sm.interruptSession(id);
      // Also asks still on their way, which the list below doesn't have yet.
      await sm.helperChats.stopHelpersOf(id);
    }
    const asked = sm.store
      .listSessions(session.projectId)
      .filter(
        (s) =>
          s.helperOf &&
          own.includes(s.helperOf.sessionId) &&
          sm.connectors[s.harnessId]?.deleteSession,
      );
    for (const helper of asked) await deleteIfThere(sm, helper.id);
  }
  // A harness can need the older chat for the newer one that was forked from it: the newest first.
  const newestFirst = [...chats.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  for (const { id } of newestFirst) await deleteIfThere(sm, id);
}

/** Gone already when the user deleted it on another device just now. */
async function deleteIfThere(sm: SessionManager, id: string): Promise<void> {
  if (sm.store.getSession(id)) await deleteSession(sm, id);
}
