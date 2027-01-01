// Fork (CHAT.md, "Agent reply"): a new chat with everything up to a reply. The first chat stays as it is.
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { harnessTraits, type Session, type Turn } from '@sink/shared';
import { requestJson } from '../state/api';
import { useSink } from '../state/store';
import { EditProvider } from './EditMessage';
import { SinkIconButton } from './primitives';
import { CanReplyContext } from './ReplyTo';

interface Forks {
  fork: (turn: Turn) => void;
  /** The turn a new chat is being made from; the harness takes a moment. */
  busy: string | null;
  /** How this screen shows a chat. */
  open: (projectId: string, sessionId: string) => void;
}
export const ForkContext = createContext<Forks | null>(null);

export function ForkProvider({ open, children }: { open: Forks['open']; children: ReactNode }) {
  const { sessions, pushToast } = useSink();
  const [busy, setBusy] = useState<string | null>(null);
  const [made, setMade] = useState<string | null>(null);
  const latest = useRef(open);
  latest.current = open;

  // The new chat reaches the list by itself, before or after the answer.
  const there = made ? sessions.find((s) => s.id === made) : undefined;
  useEffect(() => {
    if (!there) return;
    setMade(null);
    latest.current(there.projectId, there.id);
  }, [there]);

  const fork = useCallback(
    (turn: Turn) => {
      setBusy(turn.id);
      const at = `${encodeURIComponent(turn.sessionId)}/turns/${encodeURIComponent(turn.id)}`;
      requestJson<{ session: Session }>(`/api/sessions/${at}/fork`, { method: 'POST' })
        .then(({ session }) => setMade(session.id))
        .catch((err: unknown) =>
          pushToast({
            tone: 'error',
            title: 'Could not fork the chat',
            body: err instanceof Error ? err.message : undefined,
          }),
        )
        .finally(() => setBusy(null));
    },
    [pushToast],
  );
  const forks = useMemo<Forks>(
    () => ({ fork, busy, open: (project, session) => latest.current(project, session) }),
    [fork, busy],
  );
  return (
    <ForkContext.Provider value={forks}>
      <EditProvider opens={setMade}>{children}</EditProvider>
    </ForkContext.Provider>
  );
}

/** **Fork from here** under a reply, where the harness can fork and knows this message. */
export function ForkButton({ turn, phone }: { turn: Turn; phone: boolean }) {
  const forks = useContext(ForkContext);
  const canReply = useContext(CanReplyContext);
  if (!forks || !canReply || !turn.externalTurnId || !harnessTraits(turn.harnessId).forksChats)
    return null;
  const waits = turn.waitsForAgents;
  return (
    <SinkIconButton
      icon="branch"
      size="M"
      minSize={phone ? 'B' : undefined}
      tone="quiet"
      label={waits ? 'Fork works once the agent is done with this reply.' : 'Fork from here'}
      disabled={Boolean(waits) || forks.busy !== null}
      onClick={() => forks.fork(turn)}
    />
  );
}

/** A line across the chat with a few words in it. */
export function ChatDivider({ children }: { children: ReactNode }) {
  const line = (
    <span style={{ flex: 1, minWidth: 12, height: 1, background: 'var(--line-marker)' }} />
  );
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '4px 0' }}>
      {line}
      <span style={{ minWidth: 0, fontSize: 12, fontWeight: 600, color: 'var(--text-1)' }}>
        {children}
      </span>
      {line}
    </div>
  );
}

/** In a forked chat, after the last reply that came along: where it comes from, and that the files are shared. */
export function ForkedFrom({ session, turnId }: { session: Session | null; turnId: string }) {
  const from = session?.forkedFrom;
  if (from?.turnId !== turnId) return null;
  return <ForkedFromLine sessionId={from.sessionId} />;
}

function ForkedFromLine({ sessionId }: { sessionId: string }) {
  const forks = useContext(ForkContext);
  const first = useSink().sessions.find((s) => s.id === sessionId);
  if (!first) return <ChatDivider>Forked from a chat that is deleted</ChatDivider>;
  const name = first.customLabel || first.title;
  return (
    <ChatDivider>
      <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
        <span style={{ display: 'flex', gap: 4, maxWidth: '100%' }}>
          <span style={{ flexShrink: 0 }}>Forked from</span>
          <button
            type="button"
            title={name}
            onClick={() => forks?.open(first.projectId, first.id)}
            style={{
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              padding: 0,
              border: 'none',
              background: 'none',
              font: 'inherit',
              color: 'inherit',
              textDecoration: 'underline',
              cursor: 'pointer',
            }}
          >
            {name}
          </button>
        </span>
        <span style={{ color: 'var(--text-3)', textAlign: 'center' }}>
          Both chats work in the same files
        </span>
      </span>
    </ChatDivider>
  );
}
