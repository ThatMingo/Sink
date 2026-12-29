import { useState } from 'react';
import { SINK_STARTING, type AgentsBoxStatus } from '@sink/shared';
import type { ToastItem } from '../components/ToastBanner';

const AGENTS_BOX_TITLE: Record<AgentsBoxStatus['state'], string> = {
  ready: 'The agents’ box did not restart',
  starting: 'The agents’ box is starting',
  not_started: 'The agents’ box did not start',
  restarting: 'The agents’ box is restarting',
  no_answer: 'The agents’ box doesn’t answer',
  problem: 'Sink can’t work with the agents’ box',
};

const WAIT = 'Agents, the Terminal, Run and Test work again once it is up.';

/**
 * Why nothing can be sent now, for the message box, or null. Only what a wait ends, or what needs a hand on the server:
 * a box that is silent for a moment takes the message a little later.
 */
export function agentsBoxWait(status: AgentsBoxStatus | null): string | null {
  switch (status?.state) {
    case 'starting':
      return SINK_STARTING;
    case 'restarting':
      return 'The agents’ box is restarting. You can send once it is up.';
    case 'not_started':
      return 'The agents’ box did not start, so agents can’t work. Look at the notification.';
    default:
      return null;
  }
}

/** What the notice says, or null when all is well (docs/NEW DOCS/SETTINGS.md, "Workspace"). */
export function agentsBoxNotice({
  state,
  message,
}: AgentsBoxStatus): Pick<ToastItem, 'tone' | 'title' | 'body'> | null {
  const title = AGENTS_BOX_TITLE[state];
  switch (state) {
    case 'ready':
      return message ? { tone: 'warning', title, body: message } : null;
    case 'starting':
    case 'restarting':
      return { tone: 'info', title, body: message ? `${WAIT} ${message}` : WAIT };
    case 'not_started':
      return { tone: 'warning', title, body: message ?? undefined };
    case 'no_answer':
      return {
        tone: 'warning',
        title,
        body:
          message ??
          'Agents, the Terminal, Run and Test can’t work now. A restart helps; projects and chats stay.',
      };
    case 'problem':
      return { tone: 'warning', title, body: message ?? undefined };
  }
}

/**
 * The line that says the agents' box is starting or doesn't answer: first among the notifications, for as long as it is
 * so. Dismissed, it comes back only when something changes.
 */
export function useAgentsBoxNotice(status: AgentsBoxStatus | null, onRestart: () => void) {
  const [dismissed, setDismissed] = useState<AgentsBoxStatus | null>(null);
  const said = status && status !== dismissed ? agentsBoxNotice(status) : null;
  const id = 'agents-box';
  return {
    withNotice: (toasts: ToastItem[]): ToastItem[] =>
      said
        ? [
            {
              ...said,
              id,
              createdAt: 0,
              ...(status?.state === 'no_answer'
                ? { actionLabel: 'Restart Workspace', onAction: onRestart }
                : {}),
            },
            ...toasts,
          ]
        : toasts,
    dismiss: (toastId: string): boolean => {
      if (toastId !== id) return false;
      setDismissed(status);
      return true;
    },
  };
}
