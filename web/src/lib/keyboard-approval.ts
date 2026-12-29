import type { ApprovalRequest } from '@sink/shared';

/**
 * The request that the Approve and Deny shortcuts answer (CHAT.md "Approvals"): the oldest one on the screen that has
 * those answers. A shortcut never answers something the user can't see, nor a question.
 */
export function keyboardApproval(
  approvals: ApprovalRequest[],
  screen: {
    /** The Approvals Panel is on the screen: it shows the requests of every chat, and the chat shows none. */
    allShown: boolean;
    /** The chat on the screen, when it shows its own oldest request above the message box. */
    chatShown: string | null;
  },
): ApprovalRequest | null {
  const waiting = approvals
    .filter((a) => a.status === 'pending')
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const onScreen = screen.allShown
    ? waiting
    : waiting.filter((a) => a.sessionId === screen.chatShown).slice(0, 1);
  return onScreen.find((a) => !a.isFreeformQuestion && !a.inputSpec && !a.form?.length) ?? null;
}
