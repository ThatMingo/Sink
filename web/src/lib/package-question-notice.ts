import { useState } from 'react';
import { debianPageOf, type PackageQuestion } from '@sink/shared';
import type { ToastItem } from '../components/ToastBanner';

export const DEBIAN_PAGE_LABEL = 'About it, on Debian’s own page';

/**
 * A program asked for outside a chat (`sink-install` in the Terminal): among the notifications until it is answered,
 * the oldest one first. Dismissed, it is still in Settings → Workspace.
 */
export function usePackageQuestionNotice(
  questions: PackageQuestion[],
  answer: (id: string, allow: boolean) => void,
) {
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const question = questions.find((q) => !dismissed.has(q.id));
  const idOf = (q: PackageQuestion) => `package-question-${q.id}`;
  return {
    withNotice: (toasts: ToastItem[]): ToastItem[] =>
      question
        ? [
            {
              id: idOf(question),
              tone: 'approval',
              title: `Install a program: ${question.name}`,
              body: 'Asked for outside a chat, in the Terminal for example.',
              link: { label: DEBIAN_PAGE_LABEL, href: debianPageOf(question.name) },
              choices: [
                { label: 'Allow', kind: 'main', onChoose: () => answer(question.id, true) },
                {
                  label: 'Deny',
                  kind: 'destructive',
                  onChoose: () => answer(question.id, false),
                },
              ],
              createdAt: 0,
            },
            ...toasts,
          ]
        : toasts,
    dismiss: (toastId: string): boolean => {
      const hidden = questions.find((q) => idOf(q) === toastId);
      if (hidden) setDismissed(new Set([...dismissed, hidden.id]));
      return Boolean(hidden);
    },
  };
}
