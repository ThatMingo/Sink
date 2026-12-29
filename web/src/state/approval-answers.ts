import type { ApprovalFormAnswers, ApprovalRequest } from '@sink/shared';

/** What the user typed or ticked in a waiting request, and hasn't sent. */
export interface UnsentAnswer {
  inputValue?: string;
  formAnswers?: ApprovalFormAnswers;
}

// Only in this page's memory, because an answer can be a password. A card goes away with its chat's page; what was
// filled in waits here until the request is answered or gone.
const unsent = new Map<string, UnsentAnswer>();

export const unsentAnswer = (approvalId: string): UnsentAnswer => unsent.get(approvalId) ?? {};

export function keepUnsentAnswer(approvalId: string, part: UnsentAnswer): void {
  unsent.set(approvalId, { ...unsent.get(approvalId), ...part });
}

/** Forgets the answers of requests that no longer wait. */
export function forgetAnswersExcept(waiting: ApprovalRequest[]): void {
  const ids = new Set(waiting.map((a) => a.id));
  for (const id of unsent.keys()) if (!ids.has(id)) unsent.delete(id);
}
