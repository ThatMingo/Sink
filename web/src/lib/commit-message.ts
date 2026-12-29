import { useCallback, useRef, useState } from 'react';
import type { SinkContextValue } from '../state/store';
import { emptiedAfter } from './after-save';

/** Write message asked the chat's own agent: the chat whose next reply holds the message, and what takes it. */
export interface AwaitedMessage {
  sessionId: string;
  /** The chat's turns before the question. */
  prevCount: number;
  put: (reply: string) => void;
}

/** The commit message in an agent's reply: without the code fence some models put around it. */
const messageIn = (reply: string): string =>
  reply
    .trim()
    .replace(/^```[^\n]*\n?/, '')
    .replace(/\n?```$/, '')
    .trim();

/**
 * The Git Panel's commit message box. A commit or Write message takes a while and the owner can type meanwhile, so
 * neither ever replaces words they didn't start from (the same rule as `after-save.ts`; GPT's last M3 check, F1).
 */
export function useCommitMessage(pushToast: SinkContextValue['pushToast']) {
  const [commitMessage, show] = useState('');
  const now = useRef('');
  const setCommitMessage = useCallback((text: string) => {
    now.current = text;
    show(text);
  }, []);
  /** After a commit with `sent`: the box is empty, unless something else was typed since. */
  const committed = useCallback(
    (sent: string) => setCommitMessage(emptiedAfter(sent, now.current)),
    [setCommitMessage],
  );
  /** Write message starts now; the answer puts the written message in the box, if the box is still as it is now. */
  const startWriting = useCallback(() => {
    const before = now.current;
    return (reply: string) => {
      const written = messageIn(reply);
      if (now.current === before) return setCommitMessage(written);
      pushToast({
        tone: 'info',
        title: 'Your own commit message was kept',
        body: `You typed while this one was written: ${written}`,
        stay: true,
      });
    };
  }, [pushToast, setCommitMessage]);
  return { commitMessage, setCommitMessage, committed, startWriting };
}
