// Stop, Steer and the queue of messages waiting for the agent.
import crypto from 'node:crypto';
import type { Attachment, QueuedMessage, Session, UpdateQueuedMessageRequest } from '@sink/shared';
import type { SessionManager } from '../session-manager.js';
import { isPhoneMessageId } from '../phone-message-ids.js';
import { StoreError } from '../store.js';
import { assertOthersRest, putInList } from './versions.js';
import { stopAllBackground, stopLeftovers, stopWhileSaving } from './background.js';
import { type ActiveTurnState, emptyDraft, QueueItemNotTaken } from './helpers.js';

export async function interruptSession(
  sm: SessionManager,
  sessionId: string,
  expectedTurnId?: string,
): Promise<void> {
  const now = sm.activeTurns.get(sessionId);
  // One that ended and is just being saved is no running reply any more.
  const active = now?.completed ? undefined : now;
  if (!active || (expectedTurnId && active.turnId !== expectedTurnId)) {
    // Its reply ended, but its background agents still work, and it would go on after them.
    const left = sm.background
      .of(sessionId)
      .filter((s) => !expectedTurnId || s.turnId === expectedTurnId);
    // What an agent asked for is stopped also when nothing is known to work any more: only its program can be sure.
    const saving = !active && now?.askedBy && !left.includes(now) ? now : undefined;
    const stopSaving = saving && (!expectedTurnId || saving.turnId === expectedTurnId);
    if (expectedTurnId && !left.length && !stopSaving)
      throw new StoreError('That turn has already ended.', 409);
    const helpers = active ? undefined : sm.helperChats.stopHelpersOf(sessionId);
    await stopAllBackground(sm, left);
    if (stopSaving) await stopWhileSaving(sm, saving);
    return helpers;
  }

  active.userInterrupted = true;
  sm.cancelApprovalsForTurn(sessionId, active.turnId);
  // Stop on a chat also stops the helpers its agent asked, at the same time.
  const helpersStopped = sm.helperChats.stopHelpersOf(sessionId);

  const connector = sm.connector(active.harnessId);
  try {
    await connector.interruptTurn(sessionId, expectedTurnId);
  } catch (err) {
    const safeMsg = sm.store.redact(err instanceof Error ? err.message : String(err));
    sm.store.recordError(`interrupt:${active.harnessId}`, safeMsg);
  }

  active.controller.abort();
  await stopLeftovers(sm, active);
  // What an agent asked here earlier and still works in the background: one Stop ends all of it.
  await stopAllBackground(
    sm,
    sm.background.of(sessionId).filter((state) => state !== active && state.askedBy),
  );
  await helpersStopped;
}

export async function steerSession(
  sm: SessionManager,
  sessionId: string,
  text: string,
  attachments?: Attachment[],
  queueItemId?: string,
): Promise<boolean> {
  if (queueItemId) {
    if (!sm.store.getSession(sessionId)?.queuedMessages.some((q) => q.id === queueItemId)) {
      throw new QueueItemNotTaken('gone');
    }
    // The queue itself took this very message while Steer was on its way: it goes once, as asked.
    const sendingIt = () => sm.activeTurns.get(sessionId)?.turn.userMessage.id === queueItemId;
    if (!sm.activeTurns.has(sessionId)) {
      // CHAT.md: outside a turn, Steer on a queued message sends it as a new message. Only its id goes: it is taken
      // from the queue, as it is then, in the save that starts its turn.
      try {
        await sm.sendTurn(sessionId, { text: '', mode: 'send' }, { queueItemId });
        return true;
      } catch (err) {
        if (!(err instanceof QueueItemNotTaken)) throw err;
        if (err.reason === 'gone' && sendingIt()) return true;
        // A reply started meanwhile (the queue went on): the message goes into that reply instead, below.
        if (err.reason !== 'busy') throw err;
      }
    }
  }

  const active = sm.activeTurns.get(sessionId);
  if (!active) {
    throw new StoreError('No active turn to steer', 409);
  }

  const connector = sm.connector(active.harnessId);
  if (!connector.steerTurn) {
    throw new StoreError(`${connector.displayName} does not support mid-turn steering`, 400);
  }

  // A queued message stays in the queue, its one copy, until the harness took it: while it is on its way it can't be
  // edited (an edit is told so) or sent again, and a crash meanwhile leaves it queued, never lost. Once taken, it leaves
  // the queue in one save; if the harness doesn't take it, nothing changed.
  let effectiveText = text;
  let effectiveAttachments = attachments ?? [];
  if (queueItemId) {
    const item = sm.store.getSession(sessionId)?.queuedMessages.find((q) => q.id === queueItemId);
    if (!item || sm.steeringItems.has(queueItemId)) throw new QueueItemNotTaken('gone');
    effectiveText = item.text;
    effectiveAttachments = item.attachments;
  }
  const hydrated = sm.hydrateAttachments(effectiveAttachments);
  if (!effectiveText.trim() && hydrated.length === 0) {
    throw new StoreError('Steering text or attachment is required', 400);
  }
  sm.assertAttachmentsAccepted(active.harnessId, hydrated, active.model);

  if (queueItemId) {
    sm.steeringSessions.add(sessionId);
    sm.steeringItems.add(queueItemId);
  }
  const steerId = crypto.randomUUID();
  let ok: boolean;
  try {
    ok = await connector.steerTurn(sessionId, effectiveText, hydrated, steerId);
    // Taken, and handed back by a Stop before that answer was read: the agent never got it.
    if (active.handedBack?.has(steerId)) ok = false;
    if (ok && queueItemId) {
      const session = sm.store.getSession(sessionId);
      if (session?.queuedMessages.some((q) => q.id === queueItemId)) {
        session.queuedMessages = session.queuedMessages.filter((q) => q.id !== queueItemId);
        const updated = sm.store.upsertSession(session);
        sm.broadcast({ type: 'session_updated', session: updated });
      }
    }
  } finally {
    if (queueItemId) {
      sm.steeringItems.delete(queueItemId);
      sm.steeringSessions.delete(sessionId);
    }
  }

  if (ok) sm.recordSteeredMessage(active, steerId, effectiveText, hydrated);
  // The turn ended while the message was being steered in: the queue waited for this (in its order), and goes on now.
  if (
    queueItemId &&
    sm.activeTurns.get(sessionId) !== active &&
    (active.turn.status === 'completed' || active.turn.status === 'rate_limited')
  )
    sm.armQueueWait(sessionId);

  return ok;
}

export function requeueUndelivered(
  sm: SessionManager,
  state: ActiveTurnState,
  steerIds: string[],
): void {
  const session = sm.store.getSession(state.sessionId);
  if (!session) return;
  const back: QueuedMessage[] = [];
  for (const steerId of steerIds) {
    const items = state.turn.workItems;
    const at = items.findIndex((i) => i.type === 'steer' && i.id === steerId);
    const item = items[at];
    if (item?.type !== 'steer') {
      (state.handedBack ??= new Set()).add(steerId);
      continue;
    }
    items.splice(at, 1);
    back.push({
      id: crypto.randomUUID(),
      sessionId: state.sessionId,
      text: item.text,
      attachments: item.attachments,
      createdAt: item.createdAt,
      updatedAt: new Date().toISOString(),
    });
  }
  if (back.length === 0) return;
  session.queuedMessages = [...back, ...session.queuedMessages];
  const updated = sm.store.upsertSession(session);
  sm.broadcast({ type: 'session_updated', session: updated });
  sm.broadcast({ type: 'turn_updated', sessionId: state.sessionId, turn: state.turn });
  sm.persistTurn(state);
}

export function recordSteeredMessage(
  sm: SessionManager,
  state: ActiveTurnState,
  id: string,
  text: string,
  attachments: Attachment[],
): void {
  state.turn.workItems.push({
    id,
    type: 'steer',
    text,
    attachments,
    createdAt: new Date().toISOString(),
    ...(state.turn.answerText ? { duringMessage: true } : {}),
  });
  sm.broadcast({ type: 'turn_updated', sessionId: state.sessionId, turn: state.turn });
  sm.persistTurn(state);
}

export async function addQueuedMessage(
  sm: SessionManager,
  sessionId: string,
  text: string,
  attachments: Attachment[] = [],
  phoneMessageId?: string,
): Promise<{ item: QueuedMessage; session: Session }> {
  let session = sm.store.getSession(sessionId);
  if (!session) {
    throw new StoreError('Session not found', 404);
  }
  assertOthersRest(sm, session);
  const hydrated = sm.hydrateAttachments(attachments);
  sm.assertAttachmentsAccepted(session.harnessId, hydrated, session.model);
  // Written in an older version: the chat goes on there, with what waited in the queue.
  const wasOlder = Boolean(session.olderVersionOf);
  if (wasOlder) {
    putInList(sm, sessionId);
    session = sm.store.getSession(sessionId)!;
  }
  const now = new Date().toISOString();
  const item: QueuedMessage = {
    id: crypto.randomUUID(),
    sessionId,
    text,
    attachments: hydrated,
    createdAt: now,
    updatedAt: now,
  };

  const queueWasEmpty = session.queuedMessages.length === 0;
  session.queuedMessages.push(item);
  if (phoneMessageId)
    session.phoneMessageIds = [...(session.phoneMessageIds ?? []), phoneMessageId];
  if (!isPhoneMessageId(phoneMessageId)) session.draft = emptyDraft();
  const updated = sm.store.saveSessionEdit(session);
  sm.broadcast({ type: 'session_updated', session: updated });

  // The turn the user queued behind may have ended while the request was on its way. While a limit holds the chat
  // back (its own word, the one the Composer showed "Queue" for), the queue waits for the reset; else it goes on.
  if ((queueWasEmpty || wasOlder) && !sm.activeTurns.has(sessionId)) sm.armQueueWait(sessionId);
  return { item, session: sm.store.getSession(sessionId) ?? updated };
}

export function updateQueuedMessage(
  sm: SessionManager,
  sessionId: string,
  itemId: string,
  req: UpdateQueuedMessageRequest,
): { item: QueuedMessage; session: Session } {
  const session = sm.store.getSession(sessionId);
  if (!session) {
    throw new StoreError('Session not found', 404);
  }
  const target = session.queuedMessages.find((q) => q.id === itemId);
  if (target && sm.steeringItems.has(itemId)) {
    throw new StoreError(
      'This queued message is being steered into the reply now, so the edit was not saved',
      409,
    );
  }
  if (!target) {
    // Sent (or deleted) already: the edit is refused, never reported as saved.
    throw new StoreError(
      'Queued message not found: it was already sent or deleted, so the edit was not saved',
      404,
    );
  }
  const nextAttachments =
    req.attachments !== undefined ? sm.hydrateAttachments(req.attachments) : target.attachments;
  // SINK-67: Reject empty queue edit with no attachments so queued items stay sendable.
  if (!req.text.trim() && nextAttachments.length === 0) {
    throw new StoreError('Message text or attachment is required', 400);
  }
  target.text = req.text;
  target.attachments = nextAttachments;
  target.updatedAt = new Date().toISOString();
  const updated = sm.store.saveSessionEdit(session);
  sm.broadcast({ type: 'session_updated', session: updated });
  return { item: { ...target }, session: updated };
}

export function removeQueuedMessage(
  sm: SessionManager,
  sessionId: string,
  itemId: string,
): Session {
  const session = sm.store.getSession(sessionId);
  if (!session) {
    throw new StoreError('Session not found', 404);
  }
  // On its way into the reply: a Remove would be told as done while the agent gets the message anyway.
  if (sm.steeringItems.has(itemId)) {
    throw new StoreError(
      'This queued message is being steered into the reply now, so it was not removed',
      409,
    );
  }
  const next = session.queuedMessages.filter((q) => q.id !== itemId);
  if (next.length === session.queuedMessages.length) {
    throw new StoreError('Queued message not found', 404);
  }
  session.queuedMessages = next;
  const updated = sm.store.saveSessionEdit(session);
  sm.broadcast({ type: 'session_updated', session: updated });
  return updated;
}

/**
 * At start: a queued message whose turn was saved, but not yet the chat without it (Sink stopped between the two
 * saves), leaves the queue now, so it is never sent twice. Its turn carries its id (sendTurn).
 */
export function dropQueuedAlreadySent(sm: SessionManager): void {
  for (const session of sm.store.listSessions()) {
    if (!session.queuedMessages.length) continue;
    let sent: Set<string>;
    try {
      sent = new Set(sm.store.getSessionTurns(session.id).map((t) => t.userMessage.id));
    } catch {
      continue; // A transcript that can't be read is reported where it is read; its queue stays as it is.
    }
    const left = session.queuedMessages.filter((q) => !sent.has(q.id));
    if (left.length === session.queuedMessages.length) continue;
    session.queuedMessages = left;
    sm.store.upsertSession(session);
  }
}
