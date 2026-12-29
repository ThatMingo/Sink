import { useCallback, useEffect, useState } from 'react';
import { canRevealPanel, type RunningProcessEntry, type SinkSettings } from '@sink/shared';
import { api } from '../state/api';
import { useSink } from '../state/store';
import { requestOpenPreview } from '../state/workspace-events';
import { useEditLayout } from './layout/EditLayoutContext';
import {
  SinkDialog,
  SinkEmptyState,
  SinkIconButton,
  SinkPanelHeader,
  SinkTooltip,
} from './primitives';
import { PANEL_PAD } from './panelPadding';

export interface RunningProcessesPanelProps {
  settings: SinkSettings;
}

export function formatRamBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return '—';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  if (mb >= 10) return `${Math.round(mb)} MB`;
  return `${mb.toFixed(1)} MB`;
}

export function RunningProcessesPanel({ settings }: RunningProcessesPanelProps) {
  const sink = useSink();
  const edit = useEditLayout();
  const [processes, setProcesses] = useState<RunningProcessEntry[]>([]);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [confirmStop, setConfirmStop] = useState<RunningProcessEntry | null>(null);

  const previewEnabled = settings.modules.enabled.preview !== false;
  const canOpenPreview =
    previewEnabled && canRevealPanel(edit.storedLayout, 'preview', settings.modules.enabled);

  const refresh = useCallback(async () => {
    if (document.hidden) return;
    try {
      const res = await api.listRunningProcesses();
      setProcesses(res.processes);
    } catch {
      // ignore transient poll failure
    }
  }, []);

  // RUN.md line 51: numbers update ONLY while Running Processes Panel is shown in full, at most once every 2 seconds
  useEffect(() => {
    void refresh();
    const interval = setInterval(() => {
      void refresh();
    }, 2000);
    return () => clearInterval(interval);
  }, [refresh]);

  const performStop = useCallback(
    async (entry: RunningProcessEntry) => {
      try {
        await api.stopRunningProcess(entry.stopKind, entry.targetId);
        await refresh();
      } catch (err) {
        sink.pushToast({
          tone: 'error',
          title: `Could not stop ${entry.name}`,
          body: err instanceof Error ? err.message : undefined,
        });
      }
    },
    [refresh, sink],
  );

  const handleStopClick = useCallback(
    (entry: RunningProcessEntry) => {
      // RUN.md line 54 & processes.py line 48: ask before stopping an agent's process while its session is working
      if (entry.source === 'harness' && entry.harnessWorking) {
        setConfirmStop(entry);
        return;
      }
      void performStop(entry);
    },
    [performStop],
  );

  const gridCols = 'minmax(0, 1fr) 124px 68px 28px';

  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        padding: PANEL_PAD,
        boxSizing: 'border-box',
        overflow: 'hidden',
        minWidth: 0,
        minHeight: 0,
      }}
    >
      <SinkPanelHeader
        title="Running Processes"
        count={processes.length > 0 ? processes.length : undefined}
      />

      {processes.length === 0 ? (
        <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
          <SinkEmptyState
            title="No running processes"
            line="Servers and watchers started from Sink show here."
          />
        </div>
      ) : (
        <div
          className="sink-soft-edges"
          style={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            overflowY: 'auto',
          }}
        >
          {/* Column headers (`processes.py` lines 33–34) */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: gridCols,
              alignItems: 'center',
              columnGap: 8,
              padding: '0 6px 0 10px',
              fontSize: 12,
              fontWeight: 600,
              color: 'var(--text-3)',
              flexShrink: 0,
            }}
          >
            <span>Process</span>
            <span>Port</span>
            <span style={{ textAlign: 'right' }}>RAM</span>
            <span />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {processes.map((proc) => {
              const hovered = hoveredId === proc.id;
              const primaryPort = proc.ports[0];
              return (
                <div
                  key={proc.id}
                  onMouseEnter={() => setHoveredId(proc.id)}
                  onMouseLeave={() => setHoveredId((prev) => (prev === proc.id ? null : prev))}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: gridCols,
                    alignItems: 'center',
                    columnGap: 8,
                    minHeight: 42,
                    // A process another row started sits right under it, a step in (issue 217).
                    padding: proc.startedBy ? '4px 6px 4px 26px' : '4px 6px 4px 10px',
                    borderRadius: 'var(--radius-10)',
                    background: hovered ? 'var(--surface-3)' : 'transparent',
                  }}
                >
                  <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column' }}>
                    <span
                      title={proc.command}
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: 12,
                        color: 'var(--text-1)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {proc.name}
                    </span>
                    <span
                      style={{
                        fontSize: 12,
                        color: 'var(--text-3)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {proc.projectName} · {proc.sourceLabel}
                    </span>
                  </div>

                  {primaryPort ? (
                    <span style={{ display: 'flex', alignItems: 'center', gap: 2, minWidth: 0 }}>
                      <span
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: 12,
                          color: 'var(--text-2)',
                          marginRight: 4,
                        }}
                      >
                        {proc.ports.join(', ')}
                      </span>
                      {canOpenPreview ? (
                        <SinkTooltip label="Open in Preview">
                          <SinkIconButton
                            icon="eye"
                            size="S"
                            label="Open in Preview"
                            onClick={() => {
                              edit.revealPanelById('preview');
                              requestOpenPreview({
                                projectId: proc.projectId ?? undefined,
                                url: `http://localhost:${primaryPort}/`,
                              });
                            }}
                          />
                        </SinkTooltip>
                      ) : null}
                    </span>
                  ) : (
                    <span style={{ fontSize: 13, color: 'var(--text-4)' }}>—</span>
                  )}

                  <span
                    style={{
                      textAlign: 'right',
                      fontSize: 13,
                      color: 'var(--text-2)',
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    {formatRamBytes(proc.ramBytes)}
                  </span>

                  <SinkTooltip label="Stop">
                    <SinkIconButton
                      icon="stop"
                      size="S"
                      label="Stop"
                      onClick={() => handleStopClick(proc)}
                    />
                  </SinkTooltip>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Confirmation when stopping a working agent's process (`processes.py` line 48) */}
      <SinkDialog
        open={Boolean(confirmStop)}
        kind="confirm"
        title={confirmStop ? `Stop ${confirmStop.name}?` : ''}
        body={
          confirmStop
            ? `${confirmStop.sourceLabel} started this process, and its session is working. Stopping the process can break the turn.`
            : ''
        }
        okLabel="Stop"
        onCancel={() => setConfirmStop(null)}
        onConfirm={() => {
          const target = confirmStop;
          setConfirmStop(null);
          if (target) void performStop(target);
        }}
      />
    </div>
  );
}
