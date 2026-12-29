import { useState } from 'react';
import { UPDATE_COMMAND, releasePage, type UpdateStatus } from '@sink/shared';
import type { ToastItem } from '../components/ToastBanner';

export const UPDATE_COMMAND_NAME = 'the update command';
const ID = 'new-version';
const SEEN_KEY = 'sink-new-version-seen';

function seenBefore(): string | null {
  try {
    return localStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
}

/**
 * "Sink 1.4.0 is available", last among the notifications. Dismissed, it doesn't come back in this browser until there
 * is another version; Settings → General still says it.
 */
export function useUpdateNotice(
  status: UpdateStatus | null,
  onCopyText: (text: string, label: string) => void,
) {
  const [seen, setSeen] = useState(seenBefore);
  const newer = status?.newer && status.newer !== seen ? status.newer : null;
  return {
    withNotice: (toasts: ToastItem[]): ToastItem[] =>
      newer
        ? [
            ...toasts,
            {
              id: ID,
              tone: 'info',
              title: `Sink ${newer} is available`,
              body: `You have ${status!.version}. To update, run the update command in Sink’s folder, on the computer Sink runs on.`,
              link: { label: 'What’s new', href: releasePage(newer) },
              actionLabel: 'Copy update command',
              onAction: () => onCopyText(UPDATE_COMMAND, UPDATE_COMMAND_NAME),
              createdAt: 0,
            },
          ]
        : toasts,
    dismiss: (toastId: string): boolean => {
      if (toastId !== ID) return false;
      setSeen(newer);
      try {
        localStorage.setItem(SEEN_KEY, newer ?? '');
      } catch {
        // Without the browser's storage it comes back after a reload.
      }
      return true;
    },
  };
}
