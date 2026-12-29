import { useMemo } from 'react';
import type { ApprovalRequest } from '@sink/shared';
import { keyboardApproval } from '../../lib/keyboard-approval';
import { useSink } from '../../state/store';
import { useEditLayout } from './EditLayoutContext';

/** The request on the screen that Approve and Deny on the keyboard answer, or null. */
export function useKeyboardApproval(): ApprovalRequest | null {
  const { pendingApprovals, activeSession } = useSink();
  const { invariants, openIconPopup } = useEditLayout();
  const place = invariants.hideInlineComposerInChat ? 'composer' : 'chat';
  const allShown = invariants.hideInlineApprovalsInChat;
  const chatShown =
    invariants.isPanelShownInFull(place) || openIconPopup?.panelId === place
      ? (activeSession?.id ?? null)
      : null;
  return useMemo(
    () => keyboardApproval(pendingApprovals, { allShown, chatShown }),
    [pendingApprovals, allShown, chatShown],
  );
}
