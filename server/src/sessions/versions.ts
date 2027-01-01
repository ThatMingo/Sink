// The versions of a chat (CHAT.md, "Edit message"): each edit or retry goes on in a chat of its own. One of them stands
// in the list, the others are its older versions. The screen leafs through them under the edited message.
// For the user they are one chat, working in one folder: what one of them may do depends on all of them.
import type { MessageVersions, Session, Turn } from '@sink/shared';
import type { SessionManager } from '../session-manager.js';
import { StoreError } from '../store.js';

/** All versions of this chat, the one in the list first. */
export function versionsOf(sm: SessionManager, session: Session): Session[] {
  const inList = (session.olderVersionOf && sm.store.getSession(session.olderVersionOf)) || session;
  return [inList, ...sm.store.listSessions().filter((s) => s.olderVersionOf === inList.id)];
}

/** Also while only its background agents work: they still change files, and the harness goes on after them. */
const busy = (sm: SessionManager, id: string): boolean =>
  sm.activeTurns.has(id) || sm.background.of(id).length > 0;

/** Also while only its helper chats work: the agent goes on after them. */
export function works(sm: SessionManager, chats: Session[]): boolean {
  const ids = new Set(chats.map((s) => s.id));
  return (
    chats.some((s) => busy(sm, s.id)) ||
    sm.store
      .listSessions()
      .some(
        (s) => s.helperOf && ids.has(s.helperOf.sessionId) && (busy(sm, s.id) || s.helperOf.owed),
      )
  );
}

/** Which version works now: this one, another one, or none. */
export function whichWorks(sm: SessionManager, session: Session): 'this' | 'another' | null {
  if (busy(sm, session.id)) return 'this';
  return versionsOf(sm, session).some((s) => busy(sm, s.id)) ? 'another' : null;
}

/** Whether another version keeps this one from starting: two agents would change the same files, one of them unseen. */
export function othersWork(sm: SessionManager, session: Session): boolean {
  const others = versionsOf(sm, session).filter((s) => s.id !== session.id);
  // The user writes in an older version: the one in the list may also wait for its helpers.
  return session.olderVersionOf ? works(sm, others) : others.some((s) => busy(sm, s.id));
}

export function assertOthersRest(sm: SessionManager, session: Session): void {
  if (othersWork(sm, session))
    throw new StoreError(
      'The agent still works in another version of this chat. Send your message once it is done.',
      409,
    );
}

/**
 * Holds the chat while its files or its versions are changed: no message starts in any version until the returned
 * function is called. Then what waited in the queue goes on, in the version that stands in the list by then.
 */
export function holdChat(sm: SessionManager, session: Session, why: 'undo' | 'edit'): () => void {
  const ids = versionsOf(sm, session).map((s) => s.id);
  for (const id of ids) sm.heldChats.set(id, why);
  return () => {
    for (const id of ids) sm.heldChats.delete(id);
    const now = sm.store.getSession(session.id);
    if (now) sm.armQueueWait(versionsOf(sm, now)[0]!.id);
  };
}

/**
 * This version stands in the list from now on, with the name, the pin and the queue of the one before. `versions`: the
 * chat's versions so far, for one that is new among them.
 */
export function putInList(
  sm: SessionManager,
  sessionId: string,
  versions = versionsOf(sm, sm.store.getSession(sessionId)!),
): void {
  const before = versions[0]!;
  if (before.id === sessionId) return;
  const save = (s: Session) =>
    sm.broadcast({ type: 'session_updated', session: sm.store.upsertSession(s) });
  const next = sm.store.getSession(sessionId)!;
  save({
    ...next,
    ...(next.olderVersionOf ? { olderVersionOf: null } : {}),
    pinned: before.pinned,
    customLabel: before.customLabel || next.customLabel,
    queuedMessages: [
      ...next.queuedMessages,
      ...before.queuedMessages.map((q) => ({ ...q, sessionId })),
    ],
  });
  for (const s of versions) if (s.id !== sessionId) save({ ...s, ...asOlderVersion(s, sessionId) });
}

/** Nobody sees its row any more, so it has nothing to say there. */
const asOlderVersion = (s: Session, inListId: string): Partial<Session> => ({
  olderVersionOf: inListId,
  pinned: false,
  queuedMessages: [],
  signs: { ...s.signs, newMessages: false, failed: false },
});

/** The copies of a turn keep its start; the harness's id says it too where Sink's own record was made anew. */
const sameTurn = (a: Turn, b: Turn): boolean =>
  a.startedAt === b.startedAt || Boolean(a.externalTurnId && a.externalTurnId === b.externalTurnId);

/** For each message of this chat that has other versions: which chats to show for them, the oldest first. */
export function messageVersions(sm: SessionManager, sessionId: string): MessageVersions[] {
  const session = sm.store.getSession(sessionId);
  if (!session) throw new StoreError('Session not found', 404);
  // The one in the list first, then the last used: what stands for a version that was itself edited later on.
  const [inList, ...older] = versionsOf(sm, session);
  older.sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt));
  let alike = [inList!, ...older].map(({ id }) => ({ id, turns: sm.store.getSessionTurns(id) }));
  const own = alike.find((c) => c.id === sessionId)!;
  const found: MessageVersions[] = [];
  for (const [i, turn] of own.turns.entries()) {
    if (alike.length < 2) break;
    const versions: { id: string; turn: Turn }[] = [{ id: sessionId, turn }];
    for (const { id, turns } of alike) {
      const other = turns[i];
      if (other && !versions.some((v) => sameTurn(v.turn, other)))
        versions.push({ id, turn: other });
    }
    if (versions.length > 1)
      found.push({
        turnId: turn.id,
        versions: versions
          .sort((a, b) => a.turn.startedAt.localeCompare(b.turn.startedAt))
          .map((v) => ({ sessionId: v.id, turnId: v.turn.id })),
      });
    alike = alike.filter((c) => c.turns[i] && sameTurn(c.turns[i], turn));
  }
  return found;
}
