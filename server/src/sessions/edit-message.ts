// Edit a sent message, and Retry a turn (CHAT.md): the chat goes on from before that message, with other words or the
// same ones. It is a fork that takes the chat's name and place; the chat as it was stays whole, as its older version.
import type {
  EditMessageRequest,
  EditMessageResponse,
  EditPreview,
  Session,
  Turn,
  UndoPreview,
} from '@sink/shared';
import type { LeftByUndo } from '../change-tracker.js';
import type { SessionManager } from '../session-manager.js';
import { StoreError } from '../store.js';
import { forkableChat, forkAfter, saveForkedChat } from './fork-chat.js';
import { deriveSessionTitle } from './helpers.js';
import { assertSendable } from './send.js';
import { deleteSession } from './session-ops.js';
import { undoHeldTurn } from './turns.js';
import { holdChat, putInList, versionsOf, works } from './versions.js';

function assertFree(sm: SessionManager, session: Session): void {
  if (works(sm, versionsOf(sm, session)))
    throw new StoreError('The agent is working. Edit the message once it is done.', 409);
  if (session.helperOf)
    throw new StoreError("A helper chat's messages can't be edited: its answers went on.", 409);
}

/** Also a second press: it must not fork the chat again. */
function assertNotHeld(sm: SessionManager, session: Session): void {
  const held = sm.heldChats.get(session.id);
  if (held === 'undo')
    throw new StoreError('Undo turn is running. Edit the message once it is done.', 409);
  if (held) throw new StoreError('A message of this chat is already being sent', 409);
}

/** The turns that an edit of this one leaves behind, the edited one first. */
function leftBehind(turns: Turn[], turnId: string): Turn[] {
  const at = turns.findIndex((t) => t.id === turnId);
  if (at < 0) throw new StoreError('Turn not found', 404);
  const { fromSessionId, helperAnswers } = turns[at]!.userMessage;
  if (fromSessionId || helperAnswers)
    throw new StoreError('Only your own messages can be edited', 409);
  return turns.slice(at);
}

type Named = { name: string };
type Skipped = Named & { reason: string };

/**
 * What several undos, the newest turn first, come to for each file or branch. Where a turn's change can't be taken
 * back, the earlier ones to that file stay too, and nothing more is said about them.
 */
function inTheEnd<Done extends Named & { action: string }>(
  turns: { done: Done[]; skipped: Skipped[] }[],
): { done: Done[]; skipped: Skipped[] } {
  const back = new Map<string, { first: Done; last: Done }>();
  const stays = new Map<string, string>();
  for (const { done, skipped } of turns) {
    for (const item of done)
      if (!stays.has(item.name))
        back.set(item.name, { first: back.get(item.name)?.first ?? item, last: item });
    for (const { name, reason } of skipped)
      if (!stays.has(name))
        stays.set(name, back.has(name) ? `an earlier change stays: ${reason}` : reason);
  }
  return {
    done: [...back.values()].flatMap(({ first, last }) => {
      // Gone already, and made by the first of these turns: nothing is left to do.
      if (first.action === 'bring back' && last.action === 'remove') return [];
      return last.action === 'remove' ? [last] : [first];
    }),
    skipped: [...stays].map(([name, reason]) => ({ name, reason })),
  };
}

/** Takes back the turns that are left behind, the newest first: `undo` gives null for one without a record. */
async function takeBack(
  session: Session,
  turns: Turn[],
  gone: Turn[],
  undo: (turn: Turn) => Promise<UndoPreview | null>,
): Promise<UndoPreview> {
  // Changes the chat shows, without a way back: Sink never had a copy, or it stayed with the chat this one was forked from.
  const forkedAt = turns.findIndex((t) => t.id === session.forkedFrom?.turnId);
  const noWayBack = (turn: Turn): UndoPreview => ({
    files: [],
    skippedFiles: (turn.filesChanged ?? []).flatMap(({ path: name, undone }) =>
      undone
        ? []
        : [
            {
              name,
              reason:
                turns.indexOf(turn) <= forkedAt
                  ? 'changed before the fork'
                  : 'Sink has no copy from before',
            },
          ],
    ),
    branches: [],
    skippedBranches: [],
  });
  const all: UndoPreview[] = [];
  for (const turn of gone.filter((t) => !t.undone).reverse())
    all.push((turn.canUndo ? await undo(turn) : null) ?? noWayBack(turn));
  const files = inTheEnd(all.map((t) => ({ done: t.files, skipped: t.skippedFiles })));
  const branches = inTheEnd(all.map((t) => ({ done: t.branches, skipped: t.skippedBranches })));
  return {
    files: files.done,
    skippedFiles: files.skipped,
    branches: branches.done,
    skippedBranches: branches.skipped,
  };
}

/** What "Take them back too" would do: Undo turn for the edited turn and each later one, newest first. */
export async function previewEditMessage(
  sm: SessionManager,
  sessionId: string,
  turnId: string,
): Promise<EditPreview> {
  const session = sm.store.getSession(sessionId);
  if (!session) throw new StoreError('Session not found', 404);
  assertFree(sm, session);
  assertNotHeld(sm, session);
  const turns = sm.store.getSessionTurns(sessionId);
  const gone = leftBehind(turns, turnId);
  const left: LeftByUndo = { files: new Map(), branches: {} };
  return {
    ...(await takeBack(session, turns, gone, ({ id }) =>
      sm.changes.previewUndo(sessionId, id, left),
    )),
    commands: gone.some((t) =>
      t.workItems.some((i) => i.type === 'step' && i.step.kind === 'command'),
    ),
  };
}

/** The same message sent again after its answer got lost: the chat it began to go on in. */
export function sentBefore(
  sm: SessionManager,
  messageId: string | undefined,
): EditMessageResponse | null {
  const session = messageId
    ? sm.store.listSessions().find((s) => s.phoneMessageIds?.includes(messageId))
    : undefined;
  if (!session) return null;
  const turn = sm.store.getSessionTurns(session.id).find((t) => t.id === messageId);
  return { session, turn, skipped: [] };
}

/** The helpers asked in the turns that came along belong to the chat that goes on: it still knows them. */
function takeHelpers(
  sm: SessionManager,
  sessionId: string,
  nextId: string,
  turnIds: ReadonlyMap<string, string>,
): void {
  for (const s of sm.store.listSessions()) {
    const askedInTurnId =
      s.helperOf?.sessionId === sessionId && turnIds.get(s.helperOf.askedInTurnId);
    if (!askedInTurnId) continue;
    const helperOf = { ...s.helperOf!, sessionId: nextId, askedInTurnId };
    sm.broadcast({ type: 'session_updated', session: sm.store.upsertSession({ ...s, helperOf }) });
  }
}

export async function editMessage(
  sm: SessionManager,
  sessionId: string,
  turnId: string,
  { files, ...message }: EditMessageRequest,
): Promise<EditMessageResponse> {
  const before = sentBefore(sm, message.phoneMessageId);
  if (before) return before;
  const asked = sm.store.getSession(sessionId);
  if (!asked) throw new StoreError('Session not found', 404);
  assertNotHeld(sm, asked);
  assertFree(sm, asked);
  const letGo = holdChat(sm, asked, 'edit');
  try {
    const chat = await forkableChat(sm, sessionId);
    const { session, turns } = chat;
    const gone = leftBehind(turns, turnId);
    const kept = turns.slice(0, turns.length - gone.length);
    await assertSendable(sm, session, message);
    const last = kept.at(-1);
    const forked = last
      ? await forkAfter(sm, chat, last, session.customLabel || session.title, message.model)
      : null;
    // The harness took a moment.
    const now = sm.store.getSession(sessionId);
    if (!now) throw new StoreError('Session not found', 404);
    const { saved, turnIds } = saveForkedChat(sm, { ...chat, session: now }, forked, kept, {
      keepsUndo: true,
      // Codex names a fork after its newest message: the chat keeps the name it has.
      ...(last
        ? { customLabel: now.customLabel || now.title }
        : { title: deriveSessionTitle(message.text, message.attachments ?? []) }),
    });
    // A forked chat keeps its line about that, as long as the turn is there that it stands after.
    const line = now.forkedFrom && turnIds.get(now.forkedFrom.turnId);
    const next = line
      ? sm.store.upsertSession({ ...saved, forkedFrom: { ...now.forkedFrom!, turnId: line } })
      : saved;

    let skipped: EditMessageResponse['skipped'] = [];
    let sent;
    try {
      // A helper chat may have got a message meanwhile.
      assertFree(sm, now);
      if (files === 'undo') {
        const back = await takeBack(now, turns, gone, async (turn) => {
          const done = await undoHeldTurn(sm, now, turn);
          return done && done.undone;
        });
        skipped = [...back.skippedFiles, ...back.skippedBranches];
      }
      // It has no queue yet: what waits goes after this message, never before it.
      sent = await sm.sendTurn(next.id, { ...message, mode: 'send' });
    } catch (err) {
      // Nothing was sent: the chat stays as it was, and no second one is left behind.
      await deleteSession(sm, next.id).catch((e: unknown) =>
        sm.store.recordError('edit-message', sm.store.redact(String(e))),
      );
      throw err;
    }
    putInList(sm, next.id, versionsOf(sm, sm.store.getSession(sessionId) ?? now));
    takeHelpers(sm, sessionId, next.id, turnIds);
    return { session: sm.store.getSession(next.id)!, turn: sent.turn, skipped };
  } finally {
    letGo();
  }
}
