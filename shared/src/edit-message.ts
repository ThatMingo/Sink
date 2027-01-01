// Edit a sent message and Retry a turn (CHAT.md): what the screen asks and gets.
import type { SendMessageRequest, Session, Turn, UndoPreview } from './types.js';

/** What Sink can take back of the edited turn and the later ones, and what it can't (the skipped ones). */
export interface EditPreview extends UndoPreview {
  /** The agent ran commands there. Sink doesn't know which files a command changed. */
  commands: boolean;
}

export interface EditMessageRequest extends Omit<SendMessageRequest, 'mode'> {
  /** What happens to the files that the edited turn and the later ones changed. `undo`: Undo turn for each of them. */
  files: 'keep' | 'undo';
}

export interface EditMessageResponse {
  /** The chat that goes on from the edited message. The one before stays, under it in the list. */
  session: Session;
  turn?: Turn;
  /** With `undo`: what could not be taken back, with the reason. */
  skipped: { name: string; reason: string }[];
}

/** The first message of a fork: the new chat is made with it. */
export type ForkMessageRequest = Omit<SendMessageRequest, 'mode'>;

export interface ForkMessageResponse {
  session: Session;
  turn?: Turn;
}

/** What the user deletes together with a chat and all its versions. */
export interface AlsoDelete {
  /** The helper chats its agent asked for. */
  helpers: boolean;
  /** The chats forked from it, and those forked from them. */
  forks: boolean;
}

/** A message that was edited or retried, with all its versions, the oldest first; one of them is this message. */
export interface MessageVersions {
  turnId: string;
  /** The chat that shows this version, and the message there. */
  versions: { sessionId: string; turnId: string }[];
}
