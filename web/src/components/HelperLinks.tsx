import type { HarnessStatus, HelperMark, Session, StepItem, Turn } from '@sink/shared';
import { type ReactNode, useContext, useMemo, useRef } from 'react';
import {
  askedBy,
  askerOf,
  type HelperLinks,
  HelperLinksContext,
  helperOfStep,
  helperWords,
  HelperWordsContext,
  runningAsks,
} from '../lib/helper-links';
import { BackToChatHeader } from './BackToChatHeader';

type Helper = Session & { helperOf: HelperMark };

/** Lets the steps of a chat open the helper chats they asked. `open` is how this screen shows a chat. */
export function HelperLinksProvider({
  sessions,
  turns,
  harnesses,
  open,
  children,
}: {
  sessions: readonly Session[];
  /** The replies of each chat, as far as this screen has them. */
  turns: Readonly<Record<string, Turn[]>>;
  harnesses: readonly HarnessStatus[];
  open: HelperLinks['open'];
  children: ReactNode;
}) {
  const names = new Map(harnesses.map((h) => [h.id, h.displayName]));
  const helpers = sessions
    .filter((s): s is Helper => Boolean(s.helperOf))
    .map((s) => ({ ...s, harnessName: names.get(s.harnessId), waitsForOwner: s.signs.approval }));
  // Chats change many times a second while agents work; the steps only need to know when a helper came, went, was
  // asked again or waits for the owner, and what the chat that asked is called.
  const asked = new Set(helpers.map((h) => h.helperOf.sessionId));
  const askers = sessions.filter((s) => asked.has(s.id));
  const asks = askers.flatMap((s) => runningAsks(turns[s.id] ?? []));
  const same = JSON.stringify([
    helpers.map((h) => [h.id, h.helperOf, h.harnessName, h.waitsForOwner]),
    asks,
    helpers.map((h) => [h.customLabel, h.title]),
    askers.map((s) => [s.id, s.customLabel, s.title]),
  ]);
  const latest = useRef({ helpers, askers, asks, open });
  latest.current = { helpers, askers, asks, open };
  const links = useMemo<HelperLinks>(
    () => ({
      helpers: latest.current.helpers,
      askers: latest.current.askers,
      asks: latest.current.asks,
      open: (projectId, sessionId) => latest.current.open(projectId, sessionId),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `same` stands for the helpers, see above
    [same],
  );
  const newest = helperWords(helpers, turns);
  const words = useRef(newest);
  if (JSON.stringify(words.current) !== JSON.stringify(newest)) words.current = newest;
  return (
    <HelperLinksContext.Provider value={links}>
      <HelperWordsContext.Provider value={words.current}>{children}</HelperWordsContext.Provider>
    </HelperLinksContext.Provider>
  );
}

/** Under a step that waits for a helper: the helper's latest words, on one line. */
export function HelperWords({ step }: { step: StepItem }) {
  const links = useContext(HelperLinksContext);
  const words = useContext(HelperWordsContext);
  const helper = links && helperOfStep(step, links.helpers, links.asks);
  const latest = helper && words[helper.id];
  if (!latest) return null;
  return (
    <div
      data-helper-words
      style={{
        margin: '1px 0 4px 23px',
        fontSize: 12,
        color: 'var(--text-3)',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      }}
    >
      {latest}
    </div>
  );
}

/** The way back from a helper chat to the chat that asked (desktop); null for any other chat. */
export function useBackToAsker(session: Session | null): ReactNode {
  const links = useContext(HelperLinksContext);
  const asker = links && askerOf(session, links.askers);
  if (!asker) return null;
  return (
    <BackToChatHeader title={askedBy(asker)} onBack={() => links.open(asker.projectId, asker.id)} />
  );
}
