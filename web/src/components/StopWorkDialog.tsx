import { useEffect, useState } from 'react';
import {
  harnessColor,
  harnessInfo,
  type SinkSettings,
  type RunningWorkSummary,
} from '@sink/shared';
import { api } from '../state/api';
import { SinkDialog, SinkSign } from './primitives';

export type StopWorkKind = 'stop' | 'restart';

export interface StopWorkDialogProps {
  /** Stop all running work, or Restart Workspace: both end what runs, so both show it first. Null: closed. */
  open: StopWorkKind | null;
  /** The agents' box doesn't answer, so what runs there can't be known. */
  boxSilent?: boolean;
  harnesses: SinkSettings['harnesses'];
  /** The phone's touch size. */
  buttonMinSize?: 'B';
  onClose: () => void;
  onConfirmStopAll: () => Promise<void>;
  onConfirmRestart: () => Promise<unknown>;
}

function formatElapsed(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  return `${hr}h ${min % 60}m`;
}

export function StopWorkDialog({
  open,
  boxSilent = false,
  harnesses,
  buttonMinSize,
  onClose,
  onConfirmStopAll,
  onConfirmRestart,
}: StopWorkDialogProps) {
  const [summary, setSummary] = useState<RunningWorkSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .getRunningWork()
      .then((res) => {
        if (!cancelled) setSummary(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to inspect running work.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const restart = open === 'restart';
  const activeTurns = summary?.activeTurns ?? [];
  const runningProcesses = summary?.runningProcesses ?? [];
  const pendingApprovalCount = summary?.pendingApprovalCount ?? 0;
  // Every program Sink started that still runs (Run, Test, Terminal, what agents left running), by the Workspace's
  // record. Null: the Workspace couldn't be asked, so something may still run.
  const programs = summary?.programs;
  const programsUnknown = summary !== null && programs === null;
  const hasAnythingRunning =
    activeTurns.length > 0 ||
    runningProcesses.length > 0 ||
    pendingApprovalCount > 0 ||
    (programs?.length ?? 0) > 0 ||
    programsUnknown;

  const handleConfirm = async () => {
    if (stopping) return;
    setStopping(true);
    setError(null);
    try {
      await (restart ? onConfirmRestart() : onConfirmStopAll());
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : restart
            ? 'Could not restart it.'
            : 'Failed to stop running work.',
      );
    } finally {
      setStopping(false);
    }
  };

  return (
    <SinkDialog
      open={open !== null}
      kind="confirm"
      danger
      width={450}
      buttonMinSize={buttonMinSize}
      title={restart ? 'Restart Workspace?' : 'Stop all running work?'}
      body={
        loading
          ? 'Checking active agents and harness processes…'
          : restart
            ? `The agents’ box restarts, which usually takes less than half a minute. ${hasAnythingRunning ? 'Everything that runs in it stops.' : 'Nothing runs in it now.'} Projects, chats and installed programs stay.`
            : hasAnythingRunning
              ? 'Closing your browser tab never stops server-side agents. Stopping all work interrupts active turns, closes running harness processes and stops every program Sink started.'
              : 'No agents, harness processes or programs Sink started are running.'
      }
      warning={
        error ??
        (programsUnknown
          ? boxSilent
            ? 'The agents’ box doesn’t answer, so Sink can’t say which programs still run in it.'
            : 'Sink could not check which programs still run.'
          : pendingApprovalCount > 0
            ? `${pendingApprovalCount} waiting ${pendingApprovalCount === 1 ? 'approval' : 'approvals'} will be cancelled.`
            : undefined)
      }
      cancelLabel={restart ? 'Cancel' : hasAnythingRunning ? 'Keep running' : 'Close'}
      okLabel={
        restart
          ? stopping
            ? 'Restarting…'
            : 'Restart Workspace'
          : stopping
            ? 'Stopping…'
            : 'Stop all work'
      }
      okDisabled={loading || stopping || (!restart && !hasAnythingRunning)}
      onCancel={onClose}
      onConfirm={() => void handleConfirm()}
    >
      {!loading && activeTurns.length > 0 ? (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            padding: '8px 10px',
            background: 'var(--surface-4)',
            borderRadius: 'var(--radius-12)',
          }}
        >
          <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-3)' }}>
            Active turns ({activeTurns.length})
          </span>
          {activeTurns.map((t) => {
            const meta = harnessInfo(t.harnessId, harnesses.added);
            const color = harnessColor(t.harnessId, harnesses);
            return (
              <div
                key={t.sessionId}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  minHeight: 28,
                  fontSize: 13,
                }}
              >
                <SinkSign kind="badge" size="xs" text={meta.badge} harness={color} />
                <span
                  style={{
                    flex: 1,
                    minWidth: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    color: 'var(--text-1)',
                    fontWeight: 600,
                  }}
                >
                  {t.sessionTitle}
                </span>
                <span style={{ fontSize: 12, color: 'var(--text-3)', flexShrink: 0 }}>
                  {t.projectName} · {formatElapsed(t.startedAt)}
                </span>
              </div>
            );
          })}
        </div>
      ) : null}

      {!loading && runningProcesses.length > 0 ? (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            padding: '8px 10px',
            background: 'var(--surface-4)',
            borderRadius: 'var(--radius-12)',
          }}
        >
          <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-3)' }}>
            Running harness processes ({runningProcesses.length})
          </span>
          {runningProcesses.map((p) => {
            const meta = harnessInfo(p.harnessId, harnesses.added);
            const color = harnessColor(p.harnessId, harnesses);
            return (
              <div
                key={p.processId}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  minHeight: 26,
                  fontSize: 13,
                }}
              >
                <SinkSign kind="badge" size="xs" text={meta.badge} harness={color} />
                <span
                  style={{
                    flex: 1,
                    minWidth: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    color: 'var(--text-2)',
                  }}
                >
                  {p.projectName || p.projectPath}
                </span>
                <span style={{ fontSize: 12, color: 'var(--text-3)', flexShrink: 0 }}>
                  {p.working ? 'Working' : 'Idle'}
                </span>
              </div>
            );
          })}
        </div>
      ) : null}

      {!loading && programs && programs.length > 0 ? (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            padding: '8px 10px',
            background: 'var(--surface-4)',
            borderRadius: 'var(--radius-12)',
          }}
        >
          <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-3)' }}>
            Programs Sink started ({programs.length})
          </span>
          {programs.map((p) => (
            <div
              key={p.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                minHeight: 26,
                fontSize: 13,
              }}
            >
              <span
                style={{
                  flex: 1,
                  minWidth: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  color: 'var(--text-2)',
                }}
              >
                {p.name}
              </span>
              <span style={{ fontSize: 12, color: 'var(--text-3)', flexShrink: 0 }}>
                {p.processCount === 1 ? '1 process' : `${p.processCount} processes`}
              </span>
            </div>
          ))}
        </div>
      ) : null}
    </SinkDialog>
  );
}
