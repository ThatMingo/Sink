// Fork (CHAT.md, "Agent reply"): a new chat with everything up to a reply. The first chat stays as it is. Pressing Fork
// shows the chat up to there; the new one is made with its first message.
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { harnessTraits, type QueuedMessage, type Session, type Turn } from '@sink/shared';
import { type Editing, setEditing, useEditing } from '../state/editing';
import { useSink } from '../state/store';
import { editMessageTopic } from '../state/workspace-events';
import { EditProvider } from './EditMessage';
import { SinkIconButton } from './primitives';
import { CanReplyContext } from './ReplyTo';

interface Forks {
  /** How this screen shows a chat. */
  open: (projectId: string, sessionId: string) => void;
}
export const ForkContext = createContext<Forks | null>(null);

export function ForkProvider({ open, children }: { open: Forks['open']; children: ReactNode }) {
  const { sessions } = useSink();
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

  const forks = useMemo<Forks>(
    () => ({ open: (project, session) => latest.current(project, session) }),
    [],
  );
  return (
    <ForkContext.Provider value={forks}>
      <EditProvider opens={setMade}>{children}</EditProvider>
    </ForkContext.Provider>
  );
}

/** The turns a fork being written starts with, and nothing of what came after; all of them when none is. */
export function useForkedTurns(sessionId: string | undefined, turns: Turn[]): Turn[] {
  const editing = useEditing(sessionId);
  const at = editing?.fork ? turns.findIndex((t) => t.id === editing.turnId) : -1;
  return useMemo(() => (at < 0 ? turns : turns.slice(0, at + 1)), [turns, at]);
}

interface ComposerOfChat {
  session: Session | null;
  turns?: Turn[];
  queue: QueuedMessage[];
  onUpdateSessionPrefs: (patch: { model?: string; effort?: string }) => Promise<void>;
  onUpdatePermissionModes?: (modes: Record<string, string>) => Promise<void>;
}

/** The message box of a fork that isn't made yet: what is chosen there is the new chat's, and no work of the first. */
export function useForkedComposer<P extends ComposerOfChat>(props: P): P {
  const { session, queue } = props;
  const editing = useEditing(session?.id);
  const turns = useForkedTurns(session?.id, props.turns ?? NO_TURNS);
  if (!session || !editing?.fork) return props;
  const choose = async (choice: Editing['fork']) =>
    setEditing(session.id, { ...editing, fork: { ...editing.fork, ...choice } });
  return {
    ...props,
    session: {
      ...session,
      ...editing.fork,
      activeTurnId: null,
      signs: { ...session.signs, working: false },
    },
    turns,
    queue: queue.length > 0 ? [] : queue,
    onUpdateSessionPrefs: (patch: { model?: string; effort?: string }) => choose(patch),
    onUpdatePermissionModes: (permissionModes: Record<string, string>) =>
      choose({ permissionModes }),
  };
}
const NO_TURNS: Turn[] = [];

/** Under the last reply of a fork being written. */
export function ForkStartsHere({ session }: { session: Session | null }) {
  return useEditing(session?.id)?.fork ? (
    <ChatDivider>
      <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
        <span>The new chat starts here</span>
        <span style={{ color: 'var(--text-3)' }}>It is made when you send a message</span>
      </span>
    </ChatDivider>
  ) : null;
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
      disabled={Boolean(waits)}
      onClick={() =>
        editMessageTopic.emit({
          sessionId: turn.sessionId,
          turnId: turn.id,
          fork: true,
          text: '',
          attachments: [],
        })
      }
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
