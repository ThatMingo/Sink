import { SinkIcon, SinkProgress } from './primitives';
import type { CompactionState } from '../lib/compaction';

const LABELS: Record<CompactionState, string> = {
  running: 'Compacting context…',
  done: 'Context compacted',
  aborted: 'Context compaction aborted',
  stopped: 'Compacting stopped',
};

/**
 * One row for one compaction of the context, in the reply where it happened (desktop and phone).
 * While the harness compacts: the label and a moving bar, since no harness reports how far along it is.
 * When it ends the same row turns into its done state.
 */
export function CompactionRow({ state, detail }: { state: CompactionState; detail?: string }) {
  const running = state === 'running';
  const failed = state === 'aborted';
  return (
    <div
      data-compaction-row={state}
      role={running ? 'status' : undefined}
      style={{
        fontSize: 12,
        color: 'var(--text-3)',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        minWidth: 0,
      }}
    >
      {running ? null : (
        <span style={{ flexShrink: 0, display: 'inline-flex' }}>
          <SinkIcon
            icon={failed ? 'warning' : 'check'}
            size={12}
            color={failed ? 'var(--warning)' : 'var(--text-3)'}
          />
        </span>
      )}
      <span style={{ fontWeight: 600, whiteSpace: 'nowrap', flexShrink: 0 }}>{LABELS[state]}</span>
      {running ? (
        <SinkProgress
          indeterminate
          size="S"
          width={160}
          ariaLabel="Compacting context"
          style={{ flexShrink: 1, minWidth: 48 }}
        />
      ) : null}
      {detail ? (
        <span
          title={detail}
          style={{
            minWidth: 0,
            flex: '1 1 0',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          · {detail}
        </span>
      ) : null}
    </div>
  );
}
