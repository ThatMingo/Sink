import { useEffect, useState } from 'react';
import type { UndoPreview } from '@sink/shared';
import { api } from '../state/api';
import { SinkDialog, SoftBox } from './primitives';

const ACTIONS = {
  restore: 'restored',
  'bring back': 'brought back',
  remove: 'removed',
  'move back': 'moved back',
};

function List({ title, items }: { title: string; items: { name: string; note: string }[] }) {
  if (items.length === 0) return null;
  return (
    <SoftBox
      gap={4}
      padding="8px 10px"
      box={{
        maxHeight: 180,
        background: 'var(--surface-4)',
        borderRadius: 'var(--radius-12)',
      }}
    >
      <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-3)' }}>{title}</span>
      {items.map((i) => (
        <span key={i.name} style={{ display: 'flex', gap: 8, fontSize: 13, minWidth: 0 }}>
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, overflowWrap: 'anywhere' }}>
            {i.name}
          </span>
          <span style={{ color: 'var(--text-3)' }}>{i.note}</span>
        </span>
      ))}
    </SoftBox>
  );
}

/** What is taken back, and what stays with the reason. */
export function UndoList({ plan }: { plan: UndoPreview }) {
  return (
    <>
      <List
        title="Files"
        items={plan.files.map((f) => ({ name: f.name, note: ACTIONS[f.action] }))}
      />
      <List
        title="Branches"
        items={plan.branches.map((b) => ({ name: b.name, note: ACTIONS[b.action] }))}
      />
      <List
        title="Skipped"
        items={[...plan.skippedFiles, ...plan.skippedBranches].map((s) => ({
          name: s.name,
          note: s.reason,
        }))}
      />
    </>
  );
}

export function UndoTurnDialog({
  sessionId,
  turnId,
  onClose,
}: {
  sessionId: string;
  turnId: string;
  onClose: () => void;
}) {
  const [preview, setPreview] = useState<UndoPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let open = true;
    api
      .previewUndoTurn(sessionId, turnId)
      .then((p) => open && setPreview(p))
      .catch(
        (err) => open && setError(err instanceof Error ? err.message : 'Unable to check the turn.'),
      );
    return () => {
      open = false;
    };
  }, [sessionId, turnId]);

  const changes = preview ? preview.files.length + preview.branches.length : 0;
  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.undoTurn(sessionId, turnId);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to undo the turn.');
      setBusy(false);
    }
  };

  return (
    <SinkDialog
      open
      kind="confirm"
      width={450}
      title="Undo turn?"
      body={
        !preview
          ? error
            ? undefined
            : 'Checking what changed since the turn…'
          : changes > 0
            ? 'This puts back what the turn changed. Files and branches that changed again since stay as they are.'
            : 'Nothing can be undone. Everything the turn changed has changed again since.'
      }
      warning={error ?? undefined}
      okLabel={busy ? 'Undoing…' : 'Undo turn'}
      okDisabled={busy || changes === 0}
      onCancel={onClose}
      onConfirm={() => void confirm()}
    >
      {preview ? <UndoList plan={preview} /> : null}
    </SinkDialog>
  );
}
