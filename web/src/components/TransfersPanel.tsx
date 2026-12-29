import { useEffect, useState } from 'react';
import {
  cancelTransfer,
  clearFinishedTransfers,
  clearTransfer,
  describeTransfer,
  refreshTransfers,
  retryTransfer,
  saveHeldDownload,
  transferPct,
  useTransfers,
  type TransferRow,
} from '../state/transfers';
import {
  SinkEmptyState,
  SinkIcon,
  SinkIconButton,
  SinkPanelHeader,
  SinkProgress,
} from './primitives';
import { PANEL_PAD } from './panelPadding';

/** SINK-WEB.md "Transfers": every upload and download, with progress. */
export function TransfersPanel() {
  const rows = useTransfers();
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  // Shown in full: ask for the latest list (another device may have started one).
  useEffect(() => {
    refreshTransfers();
  }, []);

  const running = rows.filter((r) => r.state === 'running').length;
  const finished = rows.length - running;

  return (
    <div
      data-sink-transfers-panel=""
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
        title="Transfers"
        count={running > 0 ? running : undefined}
        action={finished > 0 ? 'Clear finished' : undefined}
        onAction={finished > 0 ? () => void clearFinishedTransfers() : undefined}
      />

      {rows.length === 0 ? (
        <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
          <SinkEmptyState
            title="No transfers"
            line="Downloads and uploads show here while they run."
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
          {rows.map((row) => (
            <TransferRowView
              key={row.id}
              row={row}
              hovered={hoveredId === row.id}
              onHover={(on) =>
                setHoveredId((prev) => (on ? row.id : prev === row.id ? null : prev))
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}

function TransferRowView({
  row,
  hovered,
  onHover,
}: {
  row: TransferRow;
  hovered: boolean;
  onHover: (on: boolean) => void;
}) {
  const pct = transferPct(row);
  const line = describeTransfer(row);
  const failed = row.state === 'failed' && !row.resumeByDrop;
  // DESIGN.md SinkProgress: fill text-3; a failed transfer in failed.
  const progressColor = failed ? 'var(--failed)' : 'var(--text-3)';
  return (
    <div
      data-sink-transfer-row={row.id}
      data-state={row.state}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      style={{
        display: 'grid',
        gridTemplateColumns: '20px minmax(0, 1fr) auto',
        alignItems: 'center',
        columnGap: 8,
        minHeight: 48,
        padding: '6px 6px 6px 8px',
        borderRadius: 'var(--radius-10)',
        background: hovered ? 'var(--surface-3)' : 'transparent',
      }}
    >
      <SinkIcon
        icon={row.kind === 'download' ? 'download' : 'upload'}
        size={16}
        color={failed ? 'var(--failed)' : 'var(--text-3)'}
      />
      <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span
          title={row.path ? `${row.path}` : row.name}
          style={{
            fontSize: 13,
            color: 'var(--text-1)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {row.name}
        </span>
        {row.state === 'running' || row.state === 'failed' ? (
          <SinkProgress
            size="S"
            pct={pct ?? (row.state === 'running' ? indeterminatePct(row) : 0)}
            color={progressColor}
            ariaLabel={
              pct === null ? `${row.name}: size not known yet` : `${row.name}: ${Math.round(pct)}%`
            }
          />
        ) : null}
        <span
          data-sink-transfer-line=""
          style={{
            fontSize: 12,
            color: failed ? 'var(--failed)' : 'var(--text-3)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
          title={line}
        >
          {line}
        </span>
      </div>
      <div style={{ display: 'flex', gap: 2 }}>
        {row.state === 'running' ? (
          <SinkIconButton
            icon="x"
            size="S"
            label="Cancel"
            data-sink-transfer-cancel=""
            onClick={() => void cancelTransfer(row.id)}
          />
        ) : null}
        {row.readyToSave ? (
          <SinkIconButton
            icon="download"
            size="S"
            label="Save"
            onClick={() => void saveHeldDownload(row.id)}
          />
        ) : null}
        {(row.state === 'failed' || row.state === 'canceled') && !row.resumeByDrop ? (
          <SinkIconButton
            icon="retry"
            size="S"
            label={row.leavesSink ? 'Open file' : 'Retry'}
            data-sink-transfer-retry=""
            onClick={() => void retryTransfer(row.id, { keepUserGesture: row.leavesSink })}
          />
        ) : null}
        {row.state !== 'running' ? (
          <SinkIconButton
            icon="x"
            size="S"
            label="Clear"
            data-sink-transfer-clear=""
            onClick={() => void clearTransfer(row.id)}
          />
        ) : null}
      </div>
    </div>
  );
}

/**
 * A zip made on the fly doesn't know its size until the files are listed; the
 * bar shows a small sliver so it's clear something is happening.
 */
function indeterminatePct(_row: TransferRow): number {
  return 4;
}
