// Edit a sent message and Retry a turn (CHAT.md): the chat goes on from before that message. As it was, it stays as an
// older version, under the new one in the list.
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
import type {
  Attachment,
  EditMessageRequest,
  EditMessageResponse,
  EditPreview,
  ForkMessageResponse,
  Session,
  SessionDraft,
  Turn,
} from '@sink/shared';
import type { DraftUpdateInput } from '../state/draft-helpers';
import { refusedByServer, requestJson } from '../state/api';
import { setEditing, useEditing } from '../state/editing';
import { newPhoneMessageId } from '../state/phone-drafts';
import { type SendMessagePayload, useSink } from '../state/store';
import { editMessageTopic } from '../state/workspace-events';
import { ChatDivider, ForkContext } from './ForkChat';
import { SinkButton, SinkDialog, SinkIconButton, SinkToggle } from './primitives';
import { UndoList } from './UndoTurnDialog';

type NewMessage = Omit<EditMessageRequest, 'files' | 'phoneMessageId'>;

interface Edits {
  /** Sends it; null when the user pressed Cancel at the question about the files. */
  send: (
    turn: { sessionId: string; id: string },
    message: NewMessage,
    retry: boolean,
  ) => Promise<Session | null>;
  /** Makes the fork after this turn, with its first message. */
  fork: (turn: { sessionId: string; id: string }, message: NewMessage) => Promise<Session>;
  retry: (turn: Turn) => void;
  /** The turn that is being retried; the harness takes a moment. */
  retrying: string | null;
}
const EditContext = createContext<Edits | null>(null);

interface Question {
  plan: EditPreview;
  retry: boolean;
  answer: (files: EditMessageRequest['files'] | null) => void;
}

const turnPath = (sessionId: string, turnId: string, what: 'edit' | 'fork') =>
  `/api/sessions/${encodeURIComponent(sessionId)}/turns/${encodeURIComponent(turnId)}/${what}`;

/** `opens`: shows a chat as soon as the list has it. */
export function EditProvider({
  opens,
  children,
}: {
  opens: (sessionId: string) => void;
  children: ReactNode;
}) {
  const { pushToast, sayIfFails } = useSink();
  const [retrying, setRetrying] = useState<string | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  /** The same message sent again after its answer got lost keeps its id: the server never takes it twice. */
  const ids = useRef(new Map<string, string>());

  const post = useCallback(
    async <T extends { session: Session }>(at: string, message: object): Promise<T> => {
      const key = JSON.stringify([at, message]);
      const phoneMessageId = ids.current.get(key) ?? newPhoneMessageId('desk2');
      ids.current.set(key, phoneMessageId);
      try {
        const answer = await requestJson<T>(at, {
          method: 'POST',
          body: JSON.stringify({ ...message, phoneMessageId }),
        });
        ids.current.delete(key);
        opens(answer.session.id);
        return answer;
      } catch (err) {
        if (refusedByServer(err)) ids.current.delete(key);
        throw err;
      }
    },
    [opens],
  );
  const fork = useCallback<Edits['fork']>(
    async ({ sessionId, id }, message) =>
      (await post<ForkMessageResponse>(turnPath(sessionId, id, 'fork'), message)).session,
    [post],
  );
  const send = useCallback<Edits['send']>(
    async ({ sessionId, id }, message, retry) => {
      const at = turnPath(sessionId, id, 'edit');
      const plan = await requestJson<EditPreview>(at);
      const canTakeBack = plan.files.length + plan.branches.length > 0;
      const files = canTakeBack
        ? await new Promise<EditMessageRequest['files'] | null>((answer) =>
            setQuestion({ plan, retry, answer }),
          ).finally(() => setQuestion(null))
        : 'keep';
      if (!files) return null;
      const { session, skipped } = await post<EditMessageResponse>(at, { ...message, files });
      if (skipped.length > 0)
        pushToast({
          tone: 'info',
          title: 'Some files stayed as they are',
          body: skipped.map((s) => `${s.name} (${s.reason})`).join(', '),
        });
      else if (!canTakeBack) {
        const body = whatStays(plan);
        if (body) pushToast({ tone: 'info', title: 'The files stay as they are', body });
      }
      return session;
    },
    [post, pushToast],
  );
  const retry = useCallback<Edits['retry']>(
    (turn) => {
      setRetrying(turn.id);
      const { text, attachments } = turn.userMessage;
      const sent = send(turn, { text, attachments }, true).then(() => undefined);
      void sayIfFails('Could not retry', sent).finally(() => setRetrying(null));
    },
    [sayIfFails, send],
  );
  const edits = useMemo<Edits>(
    () => ({ send, fork, retry, retrying }),
    [send, fork, retry, retrying],
  );
  return (
    <EditContext.Provider value={edits}>
      {children}
      {question ? <FilesQuestion {...question} /> : null}
    </EditContext.Provider>
  );
}

/** Said when files may have changed and Sink can take nothing back: otherwise nobody would know. */
function whatStays({ skippedFiles, skippedBranches, commands }: EditPreview): string | null {
  const skipped = [...skippedFiles, ...skippedBranches];
  if (skipped.length > 0)
    return `Sink can't take these back: ${skipped.map((s) => `${s.name} (${s.reason})`).join(', ')}.`;
  return commands ? "If a command changed files, Sink can't take that back." : null;
}

/** Asked only when Sink can take back changes of the replies that are left behind. */
function FilesQuestion({ plan, retry, answer }: Question) {
  const [back, setBack] = useState(false);
  const label = 'Take back the changed files too';
  return (
    <SinkDialog
      open
      kind="confirm"
      width={450}
      title={retry ? 'Retry this message?' : 'Send the edited message?'}
      body="The chat goes on from this message. What came after it stays in an earlier version of the chat."
      okLabel={retry ? 'Retry' : 'Send'}
      onCancel={() => answer(null)}
      onConfirm={() => answer(back ? 'undo' : 'keep')}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          padding: '10px 12px',
          background: 'var(--surface-4)',
          borderRadius: 'var(--radius-12)',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1)' }}>{label}</span>
          <span style={{ fontSize: 12, color: 'var(--text-3)' }}>
            Keep off and the files stay as they are now. Files you changed since always stay.
            {plan.commands ? ' So does what a command changed.' : ''}
          </span>
        </div>
        <SinkToggle checked={back} onChange={setBack} label={label} />
      </div>
      {back ? <UndoList plan={plan} /> : null}
    </SinkDialog>
  );
}

/** Why Edit and Retry can't be pressed in this chat now; undefined when they can. */
export const EditRefusedContext = createContext<string | undefined>(undefined);

const WORKS = 'works once the agent is done.';

/** **Edit** under a sent message: puts it into the message box. */
export function EditButton({ turn, phone }: { turn: Turn; phone: boolean }) {
  const refused = useContext(EditRefusedContext);
  const { id: turnId, sessionId, userMessage } = turn;
  return (
    <SinkIconButton
      icon="pencil"
      size="M"
      minSize={phone ? 'B' : undefined}
      tone="quiet"
      label={refused ? `Edit ${WORKS}` : 'Edit message'}
      disabled={Boolean(refused)}
      onClick={() =>
        editMessageTopic.emit({
          sessionId,
          turnId,
          text: userMessage.text,
          attachments: userMessage.attachments,
        })
      }
    />
  );
}

/** **Retry** under a reply: sends the same message again, from before it. */
export function RetryButton({ turn, phone }: { turn: Turn; phone: boolean }) {
  const refused = useContext(EditRefusedContext);
  const edits = useContext(EditContext);
  if (!edits) return null;
  return (
    <SinkIconButton
      icon="retry"
      size="M"
      minSize={phone ? 'B' : undefined}
      tone="quiet"
      label={refused ? `Retry ${WORKS}` : 'Retry'}
      disabled={Boolean(refused) || edits.retrying !== null}
      onClick={() => edits.retry(turn)}
    />
  );
}

/** The message box while a sent message is edited in it. */
export function useEditInComposer({
  sessionId,
  draft,
  onDraftChange,
  focus,
}: {
  sessionId: string | undefined;
  draft: SessionDraft;
  onDraftChange: (target: { kind: 'session'; id: string }, input: DraftUpdateInput) => void;
  focus: () => void;
}) {
  const edits = useContext(EditContext);
  const editing = useEditing(sessionId);
  const latest = useRef({ draft, editing, focus, onDraftChange });
  latest.current = { draft, editing, focus, onDraftChange };

  const fill = useCallback((id: string, text: string, attachments: Attachment[]) => {
    const updatedAt = new Date().toISOString();
    latest.current.onDraftChange({ kind: 'session', id }, (prev) => ({
      ...prev,
      text,
      attachments,
      updatedAt,
    }));
  }, []);

  useEffect(
    () =>
      editMessageTopic.subscribe((ev) => {
        if (ev.sessionId !== sessionId) return;
        const { draft: now, editing: other } = latest.current;
        const before = other?.before ?? { text: now.text, attachments: now.attachments };
        setEditing(sessionId, { turnId: ev.turnId, before, ...(ev.fork ? { fork: {} } : {}) });
        fill(sessionId, ev.text, ev.attachments);
        latest.current.focus();
      }),
    [sessionId, fill],
  );

  const stop = () => {
    if (!sessionId || !editing) return;
    setEditing(sessionId, null);
    fill(sessionId, editing.before.text, editing.before.attachments);
  };
  const send = async (payload: SendMessagePayload) => {
    if (!sessionId || !editing || !edits) return;
    const at = { sessionId, id: editing.turnId };
    const message: NewMessage = {
      text: payload.text,
      attachments: payload.attachments,
      model: payload.model ?? null,
      effort: payload.effort,
      permissionModes: payload.permissionModes,
    };
    const { text, attachments } = editing.before;
    if (editing.fork) {
      await edits.fork(at, message);
      // What was being written before belongs to this chat.
      setEditing(sessionId, null);
      fill(sessionId, text, attachments);
      return;
    }
    const next = await edits.send(at, message, false);
    if (!next) return;
    setEditing(sessionId, null);
    fill(sessionId, '', []);
    // What was being written before goes along to the chat that goes on.
    if (text || attachments.length > 0) fill(next.id, text, attachments);
  };
  return {
    editing: Boolean(editing && edits),
    send,
    note: editing ? <EditingNote fork={Boolean(editing.fork)} onCancel={stop} /> : null,
  };
}

function EditingNote({ fork, onCancel }: { fork: boolean; onCancel: () => void }) {
  return (
    <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
      <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 600, color: 'var(--text-2)' }}>
        {fork
          ? 'Your message starts a new chat from here.'
          : 'Editing a sent message. The chat goes on from there.'}
      </span>
      <SinkButton kind="secondary" size="S" label="Cancel" onClick={onCancel} />
    </div>
  );
}

/** At the end of a chat's older version: where it goes on. */
export function OlderVersionLine({ session }: { session: Session | null }) {
  return session?.olderVersionOf ? <GoesOnIn sessionId={session.olderVersionOf} /> : null;
}

function GoesOnIn({ sessionId }: { sessionId: string }) {
  const forks = useContext(ForkContext);
  const next = useSink().sessions.find((s) => s.id === sessionId);
  if (!next || !forks) return null;
  return (
    <ChatDivider>
      <span style={{ display: 'block', textAlign: 'center', textWrap: 'balance' }}>
        An earlier version, from before an edit.{' '}
        <button
          type="button"
          onClick={() => forks.open(next.projectId, next.id)}
          style={{
            padding: 0,
            border: 'none',
            background: 'none',
            font: 'inherit',
            color: 'inherit',
            textDecoration: 'underline',
            cursor: 'pointer',
          }}
        >
          Open the newest
        </button>
      </span>
    </ChatDivider>
  );
}
