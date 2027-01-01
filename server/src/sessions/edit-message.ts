// Edit a sent message, and Retry a turn (CHAT.md): the chat goes on from before that message, with other words or the
// same ones. It is a fork that takes the chat's name and place; the chat as it was stays whole, as its older version.
import type {
  EditMessageRequest,
  EditMessageResponse,
  EditPreview,
  Session,
  Turn,
} from '@sink/shared';
import type { SessionManager } from '../session-manager.js';
import { StoreError } from '../store.js';
import { forkableChat, forkAfter, saveForkedChat } from './fork-chat.js';
import { versionsOf } from './delete-chat.js';
import { deriveSessionTitle } from './helpers.js';
import { deleteSession } from './session-ops.js';

/** Chats in which a message is being edited: a second press must not fork them again. */
const editing = new WeakMap<SessionManager, Set<string>>();

/** Also while only its background agents work: they still change files, and the harness goes on after them. */
const works = (sm: SessionManager, { id }: Session): boolean =>
  sm.activeTurns.has(id) || sm.background.of(id).length > 0;

function assertFree(sm: SessionManager, session: Session): void {
  if (versionsOf(sm, session).some((version) => works(sm, version)))
    throw new StoreError('The agent is working. Edit the message once it is done.', 409);
  if (sm.undoing.has(session.id))
    throw new StoreError('Undo turn is running. Edit the message once it is done.', 409);
  if (session.helperOf)
    throw new StoreError("A helper chat's messages can't be edited: its answers went on.", 409);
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

const undoable = (turns: Turn[]) => turns.filter((t) => t.canUndo && !t.undone).reverse();

/** What "Take them back too" would do: Undo turn for the edited turn and each later one, newest first. */
export async function previewEditMessage(
  sm: SessionManager,
  sessionId: string,
  turnId: string,
): Promise<EditPreview> {
  const session = sm.store.getSession(sessionId);
  if (!session) throw new StoreError('Session not found', 404);
  assertFree(sm, session);
  const turns = sm.store.getSessionTurns(sessionId);
  const gone = leftBehind(turns, turnId);
  const all: EditPreview = {
    files: [],
    skippedFiles: [],
    branches: [],
    skippedBranches: [],
    commands: gone.some((t) =>
      t.workItems.some((i) => i.type === 'step' && i.step.kind === 'command'),
    ),
  };
  // What a later turn changed again looks "changed since" from an earlier one: the newest turn's word counts.
  const files = new Set<string>();
  const branches = new Set<string>();
  for (const turn of undoable(gone)) {
    const one = await sm.changes.previewUndo(sessionId, turn.id);
    if (!one) continue;
    const news = (seen: Set<string>) => (item: { name: string }) => !seen.has(item.name);
    all.files.push(...one.files.filter(news(files)));
    all.skippedFiles.push(...one.skippedFiles.filter(news(files)));
    all.branches.push(...one.branches.filter(news(branches)));
    all.skippedBranches.push(...one.skippedBranches.filter(news(branches)));
    for (const { name } of [...one.files, ...one.skippedFiles]) files.add(name);
    for (const { name } of [...one.branches, ...one.skippedBranches]) branches.add(name);
  }
  // Changes the chat shows, without a way back: Sink never had a copy, or it stayed with the chat this one was forked from.
  const forkedAt = turns.findIndex((t) => t.id === session.forkedFrom?.turnId);
  for (const turn of gone) {
    if (turn.canUndo || turn.undone) continue;
    const reason =
      turns.indexOf(turn) <= forkedAt ? 'changed before the fork' : 'Sink has no copy from before';
    for (const { path: name, undone } of turn.filesChanged ?? [])
      if (!undone && !files.has(name)) {
        files.add(name);
        all.skippedFiles.push({ name, reason });
      }
  }
  return all;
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

/**
 * The chat as it was, and its other versions, stand under the one that goes on. That one takes over the queue, and the
 * helpers it still knows.
 */
function becomeOlderVersions(
  sm: SessionManager,
  sessionId: string,
  nextId: string,
  turnIds: ReadonlyMap<string, string>,
): void {
  const versions = new Set(versionsOf(sm, sm.store.getSession(sessionId)!).map((s) => s.id));
  for (const s of sm.store.listSessions()) {
    let changed: Partial<Session> | null = null;
    const askedIn = s.helperOf?.sessionId === sessionId && turnIds.get(s.helperOf.askedInTurnId);
    if (versions.has(s.id)) changed = { olderVersionOf: nextId, pinned: false, queuedMessages: [] };
    else if (askedIn)
      changed = { helperOf: { ...s.helperOf!, sessionId: nextId, askedInTurnId: askedIn } };
    if (changed)
      sm.broadcast({
        type: 'session_updated',
        session: sm.store.upsertSession({ ...s, ...changed }),
      });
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
  const busy = editing.get(sm) ?? new Set();
  editing.set(sm, busy);
  if (busy.has(sessionId)) throw new StoreError('This message is already being sent', 409);
  busy.add(sessionId);
  try {
    if (!message.text.trim() && !message.attachments?.length)
      throw new StoreError('Message text or attachment is required', 400);
    const asked = sm.store.getSession(sessionId);
    if (!asked) throw new StoreError('Session not found', 404);
    assertFree(sm, asked);
    const chat = await forkableChat(sm, sessionId);
    const { session, turns } = chat;
    const gone = leftBehind(turns, turnId);
    const kept = turns.slice(0, turns.length - gone.length);
    const last = kept.at(-1);
    const forked = last
      ? await forkAfter(sm, chat, last, session.customLabel || session.title)
      : null;
    // The harness took a moment.
    const now = sm.store.getSession(sessionId);
    if (!now) throw new StoreError('Session not found', 404);
    const [inList] = versionsOf(sm, now);
    const { saved, turnIds } = saveForkedChat(sm, { ...chat, session: now }, forked, kept, {
      keepsUndo: true,
      pinned: inList!.pinned,
      queuedMessages: inList!.queuedMessages,
      // Codex names a fork after its newest message: the chat keeps the name it has.
      ...(last
        ? { customLabel: inList!.customLabel || now.customLabel || now.title }
        : { title: deriveSessionTitle(message.text, message.attachments ?? []) }),
    });
    // A forked chat keeps its line about that, as long as the turn is there that it stands after.
    const line = now.forkedFrom && turnIds.get(now.forkedFrom.turnId);
    const next = line
      ? sm.store.upsertSession({ ...saved, forkedFrom: { ...now.forkedFrom!, turnId: line } })
      : saved;

    const skipped = new Map<string, string>();
    let sent;
    try {
      assertFree(sm, now);
      if (files === 'undo')
        for (const turn of undoable(sm.store.getSessionTurns(sessionId).slice(kept.length))) {
          const { undone } = await sm.undoTurn(sessionId, turn.id);
          for (const { name, reason } of [...undone.skippedFiles, ...undone.skippedBranches])
            if (!skipped.has(name)) skipped.set(name, reason);
        }
      sent = await sm.sendTurn(next.id, { ...message, mode: 'send' });
    } catch (err) {
      // Nothing was sent: the chat stays as it was, and no second one is left behind.
      await deleteSession(sm, next.id).catch((e: unknown) =>
        sm.store.recordError('edit-message', sm.store.redact(String(e))),
      );
      throw err;
    }
    becomeOlderVersions(sm, sessionId, next.id, turnIds);
    return {
      session: sm.store.getSession(next.id)!,
      turn: sent.turn,
      skipped: [...skipped].map(([name, reason]) => ({ name, reason })),
    };
  } finally {
    busy.delete(sessionId);
  }
}
