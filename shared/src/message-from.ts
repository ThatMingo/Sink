import type { TurnUserMessage } from './types.js';

/** Who wrote a message of a chat, in words for the owner; null for the owner's own. */
export function messageFrom({ fromSessionId, helperAnswers }: TurnUserMessage): string | null {
  if (fromSessionId) return 'Task from an agent';
  if (!helperAnswers) return null;
  return helperAnswers.every((a) => a.question) ? 'Question from a helper' : 'Answer from a helper';
}
