// The versions of an edited or retried message (CHAT.md, "Edit message"): arrows under it leaf through them. Each
// version is a chat of its own underneath, and only one of them stands in the list.
import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type { MessageVersions, Session, Turn } from '@sink/shared';
import { chatInList } from '../lib/helper-rows';
import { requestJson } from '../state/api';
import { useSink } from '../state/store';
import { ForkContext } from './ForkChat';
import { SinkIconButton } from './primitives';

/** Where a chat is scrolled to when it opens. `at` is only known once it was there. */
interface Spot {
  atBottom: boolean;
  top: number;
  anchor: { turnId: string; offset: number; at: number };
}

interface Versions {
  of: Map<string, MessageVersions['versions']>;
  show: (version: MessageVersions['versions'][number], from: HTMLElement) => void;
}
const VersionsContext = createContext<Versions | null>(null);

export function VersionsProvider({
  session,
  turns,
  boxRef,
  places,
  children,
}: {
  session: Session | null;
  turns: Turn[];
  /** The box the chat scrolls in. */
  boxRef: RefObject<HTMLElement | null>;
  /** Where each chat was left: the message with the arrows stays where it is on the screen. */
  places: { set: (sessionId: string, spot: Spot) => void };
  children: ReactNode;
}) {
  const { sessions } = useSink();
  const forks = useContext(ForkContext);
  const [found, setFound] = useState<MessageVersions[]>([]);
  const id = session?.id;
  // Asked again when a version comes or goes, and when this one gets another message.
  const all = useMemo(() => {
    const inList = id && chatInList(sessions, id);
    return sessions.flatMap((s) => (s.olderVersionOf && s.olderVersionOf === inList ? [s.id] : []));
  }, [sessions, id]).join(' ');
  const count = turns.length;
  useEffect(() => {
    if (!id || !all || !count) return setFound([]);
    let open = true;
    requestJson<{ messages: MessageVersions[] }>(`/api/sessions/${encodeURIComponent(id)}/versions`)
      .then(({ messages }) => open && setFound(messages))
      // Without an answer there are no arrows; they come with the next message or the next look at the chat.
      .catch(() => undefined);
    return () => {
      open = false;
    };
  }, [id, all, count]);

  const projectId = session?.projectId;
  const versions = useMemo<Versions>(
    () => ({
      of: new Map(found.map((m) => [m.turnId, m.versions])),
      show: ({ sessionId, turnId }, from) => {
        const box = boxRef.current;
        const row = from.closest('[data-turn-box]');
        if (box && row) {
          const offset = row.getBoundingClientRect().top - box.getBoundingClientRect().top;
          places.set(sessionId, {
            atBottom: false,
            top: 0,
            anchor: { turnId, offset, at: Number.NaN },
          });
        }
        if (projectId) forks?.open(projectId, sessionId);
      },
    }),
    [found, boxRef, places, projectId, forks],
  );
  return <VersionsContext.Provider value={versions}>{children}</VersionsContext.Provider>;
}

export const useHasVersions = (turnId: string): boolean =>
  Boolean(useContext(VersionsContext)?.of.has(turnId));

/** **‹ 2 of 3 ›** under a message that has other versions. */
export function VersionArrows({ turn, phone }: { turn: Turn; phone: boolean }) {
  const versions = useContext(VersionsContext);
  const all = versions?.of.get(turn.id);
  if (!versions || !all) return null;
  const at = all.findIndex((v) => v.sessionId === turn.sessionId);
  const arrow = (icon: 'chevL' | 'chevR', label: string, to: number) => (
    <SinkIconButton
      icon={icon}
      size="M"
      minSize={phone ? 'B' : undefined}
      tone="quiet"
      label={label}
      disabled={!all[to]}
      onClick={(e) => versions.show(all[to]!, e.currentTarget)}
    />
  );
  return (
    <span
      role="group"
      aria-label="Versions"
      // Before Reply: the other buttons stay where they are under every message.
      style={{ display: 'flex', alignItems: 'center', order: -1 }}
    >
      {arrow('chevL', 'Previous version', at - 1)}
      <span
        style={{
          fontSize: phone ? 'var(--phone-type-secondary)' : 12,
          color: 'var(--text-3)',
          whiteSpace: 'nowrap',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {at + 1} of {all.length}
      </span>
      {arrow('chevR', 'Next version', at + 1)}
    </span>
  );
}
