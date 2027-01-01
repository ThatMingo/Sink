// **Fork from here** (CHAT.md): the new chat is made with its first message, so a fork nobody wrote in never exists.
import type { ForkMessageRequest, ForkMessageResponse } from '@sink/shared';
import type { SessionManager } from '../session-manager.js';
import { StoreError } from '../store.js';
import { sentBefore } from './edit-message.js';
import { forkChat } from './fork-chat.js';
import { assertSendable } from './send.js';
import { deleteSession } from './session-ops.js';

/** Messages on their way: the same one sent again meanwhile must not make a second chat. */
const sending = new WeakMap<SessionManager, Set<string>>();

export async function forkAndSend(
  sm: SessionManager,
  sessionId: string,
  turnId: string,
  message: ForkMessageRequest,
): Promise<ForkMessageResponse> {
  const before = sentBefore(sm, message.phoneMessageId);
  if (before) return { session: before.session, turn: before.turn };
  const onTheWay = sending.get(sm) ?? new Set();
  sending.set(sm, onTheWay);
  const key = message.phoneMessageId ?? '';
  if (key && onTheWay.has(key)) throw new StoreError('This message is already being sent', 409);
  onTheWay.add(key);
  try {
    const session = sm.store.getSession(sessionId);
    if (!session) throw new StoreError('Session not found', 404);
    await assertSendable(sm, session, message);
    const fork = await forkChat(sm, sessionId, turnId, message.model);
    try {
      const { turn } = await sm.sendTurn(fork.id, { ...message, mode: 'send' });
      return { session: sm.store.getSession(fork.id)!, turn };
    } catch (err) {
      await deleteSession(sm, fork.id).catch((e: unknown) =>
        sm.store.recordError('fork-chat', sm.store.redact(String(e))),
      );
      throw err;
    }
  } finally {
    onTheWay.delete(key);
  }
}
