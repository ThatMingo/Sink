import type { Turn } from './types.js';

/** The last thing a turn wrote (one that went on after a background agent keeps its earlier replies). */
export function finalReply(turn: Turn): string {
  if (turn.answerText.trim()) return turn.answerText;
  const earlier = turn.workItems.findLast((w) => w.type === 'prose' && w.text.trim() !== '');
  return earlier?.type === 'prose' ? earlier.text : turn.preWorkText;
}
