import { useState } from 'react';
import type { AlsoDelete, Session } from '@sink/shared';
import { deletableHelpers, forksOf, helperCount } from '../lib/helper-rows';
import { SinkDialog, SinkToggle } from './primitives';

/** Asks before a chat is deleted, and whether the helper chats its agent asked for and its forks go too. */
export function DeleteSessionDialog({
  session,
  sessions,
  onDelete,
  onClose,
}: {
  session: Session;
  sessions: Session[];
  onDelete: (sessionId: string, also: AlsoDelete) => Promise<void>;
  onClose: () => void;
}) {
  const [withHelpers, setWithHelpers] = useState(false);
  const [withForks, setWithForks] = useState(false);
  const [busy, setBusy] = useState(false);
  const helpers = deletableHelpers(sessions, session.id);
  const forks = forksOf(sessions, session.id);
  const versions = sessions.some((s) => s.olderVersionOf === session.id);
  return (
    <SinkDialog
      open
      kind="delete"
      danger
      title="Delete session?"
      body={`Delete "${session.customLabel || session.title || 'this session'}"${versions ? ' and all its versions' : ''} from Sink and its harness store? This cannot be undone.`}
      okLabel={busy ? 'Deleting…' : 'Delete'}
      okDisabled={busy}
      onCancel={onClose}
      onConfirm={() => {
        setBusy(true);
        // A failure is said in a message (onDelete); the dialog stays open.
        onDelete(session.id, {
          helpers: withHelpers && helpers.length > 0,
          forks: withForks && forks.length > 0,
        })
          .then(onClose, () => {})
          .finally(() => setBusy(false));
      }}
    >
      {helpers.length > 0 ? (
        <AlsoRow
          label={`Also delete its ${helperCount(helpers)}`}
          line="Keep off and they stay in the list as normal chats. Working ones are stopped."
          checked={withHelpers}
          onChange={setWithHelpers}
        />
      ) : null}
      {forks.length > 0 ? (
        <AlsoRow
          label={`Also delete its ${forks.length === 1 ? 'fork' : `${forks.length} forks`}`}
          line="Keep off and forks stay in the list. While they do, the harness may keep its own copy of this chat."
          checked={withForks}
          onChange={setWithForks}
        />
      ) : null}
    </SinkDialog>
  );
}

function AlsoRow({
  label,
  line,
  checked,
  onChange,
}: {
  label: string;
  line: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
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
        <span style={{ fontSize: 12, color: 'var(--text-3)' }}>{line}</span>
      </div>
      <SinkToggle checked={checked} onChange={onChange} label={label} />
    </div>
  );
}
