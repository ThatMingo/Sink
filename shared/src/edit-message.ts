// Edit a sent message and Retry a turn (CHAT.md): what the screen asks and gets.
import type { SendMessageRequest, Session, Turn } from './types.js';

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
