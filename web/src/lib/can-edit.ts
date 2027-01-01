import { harnessTraits, type Session, type Turn } from '@sink/shared';

/**
 * Whether the chat can go on from before this message (**Edit**, **Retry**): it is the user's own, and the harness can
 * fork the chat after the reply before it. The first message needs no fork. A helper chat's answers already went on.
 */
export function canEdit(
  session: Session | null,
  turns: readonly Turn[],
  at: number,
  /** The screen doesn't have the older messages yet (phone). */
  hasOlder = false,
): boolean {
  const { fromSessionId, helperAnswers } = turns[at]!.userMessage;
  if (!session || session.readOnly || session.helperOf || fromSessionId || helperAnswers)
    return false;
  if (!harnessTraits(session.harnessId).forksChats) return false;
  return at === 0 ? !hasOlder : Boolean(turns[at - 1]!.externalTurnId);
}
