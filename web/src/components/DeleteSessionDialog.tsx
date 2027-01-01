import { useState } from 'react';
import type { Session } from '@sink/shared';
import { deletableHelpers, helperCount } from '../lib/helper-rows';
import { SinkDialog, SinkToggle } from './primitives';

/** Asks before a chat is deleted, and whether the helper chats its agent asked for go too. */
export function DeleteSessionDialog({
  session,
  sessions,
  onDelete,
  onClose,
}: {
  session: Session;
  sessions: Session[];
  onDelete: (sessionId: string, withHelpers: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const [withHelpers, setWithHelpers] = useState(false);
  const [busy, setBusy] = useState(false);
  const helpers = deletableHelpers(sessions, session.id);
  const hasVersions = sessions.some((s) => s.olderVersionOf === session.id);
  const label = `Also delete its ${helperCount(helpers)}`;
  return (
    <SinkDialog
      open
      kind="delete"
      danger
      title="Delete session?"
      body={`Delete "${session.customLabel || session.title || 'this session'}" from Sink and its harness store? This cannot be undone.${hasVersions ? ' Its earlier versions stay in the list as normal chats.' : ''}`}
      okLabel={busy ? 'Deleting…' : 'Delete'}
      okDisabled={busy}
      onCancel={onClose}
      onConfirm={() => {
        setBusy(true);
        // A failure is said in a message (onDelete); the dialog stays open.
        onDelete(session.id, withHelpers && helpers.length > 0)
          .then(onClose, () => {})
          .finally(() => setBusy(false));
      }}
    >
      {helpers.length ? (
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
              Keep off and they stay in the list as normal chats. Working ones are stopped.
            </span>
          </div>
          <SinkToggle checked={withHelpers} onChange={setWithHelpers} label={label} />
        </div>
      ) : null}
    </SinkDialog>
  );
}
