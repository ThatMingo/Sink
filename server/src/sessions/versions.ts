// The versions of a chat (CHAT.md, "Edit message"): each edit or retry goes on in a chat of its own. One of them stands
// in the list, the others are its older versions. The screen leafs through them under the edited message.
import type { MessageVersions, SendMessageRequest, Session, Turn } from '@sink/shared';
import type { SessionManager } from '../session-manager.js';
import { StoreError } from '../store.js';
import { type SendOrigin, sendTurn } from './send.js';

/** All versions of this chat, the one in the list first. */
export function versionsOf(sm: SessionManager, session: Session): Session[] {
  const inList = (session.olderVersionOf && sm.store.getSession(session.olderVersionOf)) || session;
  return [inList, ...sm.store.listSessions().filter((s) => s.olderVersionOf === inList.id)];
}

/** Also while only its background agents or helper chats work: they still change files, and the agent goes on after them. */
export function works(sm: SessionManager, chats: Session[]): boolean {
  const busy = (id: string) => sm.activeTurns.has(id) || sm.background.of(id).length > 0;
  const ids = new Set(chats.map((s) => s.id));
  return (
    chats.some((s) => busy(s.id)) ||
    sm.store
      .listSessions()
      .some((s) => s.helperOf && ids.has(s.helperOf.sessionId) && (busy(s.id) || s.helperOf.owed))
  );
}

/** This version stands in the list from now on, with the name, the pin and the queue of the one before. */
export function putInList(sm: SessionManager, sessionId: string): void {
  const versions = versionsOf(sm, sm.store.getSession(sessionId)!);
  const before = versions[0]!;
  if (before.id === sessionId) return;
  for (const s of versions) {
    const own: Partial<Session> =
      s.id === sessionId
        ? {
            olderVersionOf: null,
            pinned: before.pinned,
            customLabel: before.customLabel || s.customLabel,
            queuedMessages: [
              ...s.queuedMessages,
              ...before.queuedMessages.map((q) => ({ ...q, sessionId })),
            ],
          }
        : asOlderVersion(s, sessionId);
    sm.broadcast({ type: 'session_updated', session: sm.store.upsertSession({ ...s, ...own }) });
  }
}

/** Nobody sees its row any more, so it has nothing to say there. */
export const asOlderVersion = (s: Session, inListId: string): Partial<Session> => ({
  olderVersionOf: inListId,
  pinned: false,
  queuedMessages: [],
  signs: { ...s.signs, newMessages: false, failed: false },
});

/** The user writes in an older version: the chat goes on there. */
export async function sendInVersion(
  sm: SessionManager,
  sessionId: string,
  req: SendMessageRequest,
  origin: SendOrigin,
): ReturnType<typeof sendTurn> {
  const session = sm.store.getSession(sessionId);
  if (!session?.olderVersionOf || origin.automatic || origin.helperNews)
    return sendTurn(sm, sessionId, req, origin);
  const others = versionsOf(sm, session).filter((s) => s.id !== sessionId);
  if (works(sm, others))
    throw new StoreError(
      'The agent still works in another version of this chat. Send your message once it is done.',
      409,
    );
  const result = await sendTurn(sm, sessionId, req, origin);
  putInList(sm, sessionId);
  return { ...result, session: sm.store.getSession(sessionId)! };
}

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
