import { useEffect, useState } from 'react';
import type { Project } from '@sink/shared';
import { api } from '../state/api';
import { SinkDialog, SinkIcon, SinkToggle, type SinkIconName } from './primitives';

interface RunningWork {
  key: string;
  icon: SinkIconName;
  kind: string;
  what: string;
}

/** What removing the project stops: its Terminal shells, Run commands and test run. */
async function runningIn(projectId: string): Promise<RunningWork[]> {
  const [{ shells }, { executions }, { execution: test }] = await Promise.all([
    api.listTerminalShells(projectId),
    api.listRunExecutions(projectId),
    api.getTestExecution(projectId),
  ]);
  return [
    // The answer also has the shells of no project.
    ...shells
      .filter((s) => s.projectId === projectId && s.state === 'running')
      .map((s) => ({
        key: s.id,
        icon: 'terminal' as const,
        kind: 'Terminal',
        what: s.runningCommand ?? 'no command running',
      })),
    ...executions
      .filter((r) => r.state === 'starting' || r.state === 'running')
      .map((r) => ({ key: r.id, icon: 'run' as const, kind: 'Run', what: r.label })),
    ...(test?.state === 'running'
      ? [{ key: test.id, icon: 'test' as const, kind: 'Test', what: test.command }]
      : []),
  ];
}

/** Asks before a project is removed from Sink: what still runs there and ends with it, and what Sink keeps. */
export function RemoveProjectDialog({
  project,
  onRemove,
  onClose,
}: {
  project: Project;
  onRemove: (projectId: string, deleteSinkData: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const [deleteData, setDeleteData] = useState(false);
  const [busy, setBusy] = useState(false);
  // null while Sink is asked.
  const [running, setRunning] = useState<RunningWork[] | 'unknown' | null>(null);

  useEffect(() => {
    let current = true;
    void runningIn(project.id).then(
      (found) => {
        if (current) setRunning(found);
      },
      () => {
        if (current) setRunning('unknown');
      },
    );
    return () => {
      current = false;
    };
  }, [project.id]);

  return (
    <SinkDialog
      open
      kind="confirm"
      danger
      title={`Remove "${project.name}" from Sink?`}
      body="Your files on disk will not be deleted. You can re-add this folder anytime."
      okLabel={busy ? 'Removing…' : 'Remove'}
      okDisabled={busy || running === null}
      onCancel={onClose}
      onConfirm={() => {
        setBusy(true);
        // A failure is said in a message (onRemove); the dialog stays open.
        onRemove(project.id, deleteData)
          .then(onClose, () => {})
          .finally(() => setBusy(false));
      }}
    >
      {running === 'unknown' ? (
        <span style={{ fontSize: 13, color: 'var(--text-2)' }}>
          Sink could not check what still runs in this project. Removing it stops its Terminals, Run
          commands and tests.
        </span>
      ) : running?.length ? (
        <div data-sink-remove-running="" style={{ display: 'flex', flexDirection: 'column' }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1)' }}>
            Still running, and stopped when you remove it:
          </span>
          <ul
            className="sink-soft-edges"
            style={{
              listStyle: 'none',
              margin: '6px 0 0',
              padding: 0,
              maxHeight: 29 * 6,
              overflowY: 'auto',
            }}
          >
            {running.map((work) => (
              <li
                key={work.key}
                style={{ display: 'flex', alignItems: 'center', gap: 8, height: 29, fontSize: 14 }}
              >
                <SinkIcon icon={work.icon} size={15} color="var(--text-3)" />
                <span style={{ color: 'var(--text-2)' }}>{work.kind}</span>
                <span
                  title={work.what}
                  style={{
                    minWidth: 0,
                    fontSize: 12,
                    color: 'var(--text-3)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {work.what}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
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
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1)' }}>
            Also delete Sink session copies & drafts
          </span>
          <span style={{ fontSize: 12, color: 'var(--text-3)' }}>
            Keep off to preserve Sink metadata if you re-open this folder later.
          </span>
        </div>
        <SinkToggle
          checked={deleteData}
          onChange={setDeleteData}
          label="Delete Sink session copies and drafts"
        />
      </div>
    </SinkDialog>
  );
}
