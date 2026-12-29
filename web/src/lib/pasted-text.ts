import { createContext } from 'react';

/** A paste longer than this becomes a card in the message box; a shorter one stays text the user can edit. */
const CARD_OVER_LINES = 25;
const CARD_OVER_CHARS = 2000;
/** In a sent message, a paste longer than this shows only its start until **Show more**. */
const FOLD_OVER_LINES = 60;
const FOLD_OVER_CHARS = 5000;
const START_LINES = 20;
const START_CHARS = 1500;

export function countLines(text: string): number {
  return text.split(/\r?\n/).length;
}

export function pasteBecomesCard(text: string): boolean {
  return text.length > CARD_OVER_CHARS || countLines(text) > CARD_OVER_LINES;
}

/** The first lines of a very long pasted text, or null when it shows in full. */
export function startOfLongPaste(text: string): string | null {
  const lines = text.split(/\r?\n/);
  if (text.length <= FOLD_OVER_CHARS && lines.length <= FOLD_OVER_LINES) return null;
  const start = lines.slice(0, START_LINES).join('\n');
  if (start.length <= START_CHARS) return start.trimEnd();
  // Long lines: end after a whole word, or, in text without spaces, never inside an emoji.
  const cut = start.slice(0, START_CHARS + 1);
  const space = cut.search(/\s\S*$/);
  if (space > START_CHARS / 2) return `${cut.slice(0, space).trimEnd()} …`;
  return `${cut.slice(0, START_CHARS).replace(/[\uD800-\uDBFF]$/, '')}…`;
}

/** Makes a change in the transcript that keeps `anchor` where it is on the screen, also while the Chat follows a reply. */
export type HoldPlace = (anchor: HTMLElement, change: () => void) => void;
export const HoldPlaceContext = createContext<HoldPlace | null>(null);

/** A sent message's words as the user sent them: the typed text, then each long pasted text, in the bubble's order. */
export function sentWords(typed: string, pasted: string[]): string {
  return [typed, ...pasted].filter(Boolean).join('\n\n');
}
