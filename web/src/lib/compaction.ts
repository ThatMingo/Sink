import type { HarnessStateEvent } from '@sink/shared';

export type CompactionKind = 'start' | 'end' | 'aborted';
/** running: the harness is compacting now; done / aborted: it said so; stopped: the turn ended without an end event. */
export type CompactionState = 'running' | 'done' | 'aborted' | 'stopped';

/**
 * What a harness event says about compacting the context. Same events as the server's compactionChange:
 * Claude Code: status "compacting" (repeated while it works), then compact_boundary.
 * Codex: compaction_start (contextCompaction item started), then contextCompaction or thread/compacted.
 * Pi: auto_compaction_start, then auto_compaction_end (aborted: true or an errorMessage when it gave up).
 * None of them reports how far along it is, so the row's bar is a moving (indeterminate) bar.
 */
export function compactionKind(
  event: Pick<HarnessStateEvent, 'type' | 'raw'> | null | undefined,
): CompactionKind | null {
  if (!event) return null;
  const raw =
    event.raw && typeof event.raw === 'object' ? (event.raw as Record<string, unknown>) : {};
  if (event.type === 'status') return raw.status === 'compacting' ? 'start' : null;
  if (event.type === 'auto_compaction_start' || event.type === 'compaction_start') return 'start';
  if (event.type === 'auto_compaction_end')
    return raw.aborted === true || typeof raw.errorMessage === 'string' ? 'aborted' : 'end';
  if (
    event.type === 'compact_boundary' ||
    event.type === 'contextCompaction' ||
    event.type === 'thread/compacted'
  )
    return 'end';
  return null;
}

export type FoldedNotice =
  | { kind: 'notice'; event: HarnessStateEvent }
  | { kind: 'compaction'; id: string; state: CompactionState; detail?: string };

/**
 * One compaction is one row: repeated "compacting" events fold into the open row, and the end event
 * turns that row into its done state in place. A row still open when the turn has ended shows "stopped".
 */
export function foldCompactionEvents(
  events: HarnessStateEvent[],
  working: boolean,
): FoldedNotice[] {
  const out: FoldedNotice[] = [];
  let open: Extract<FoldedNotice, { kind: 'compaction' }> | null = null;
  for (const event of events) {
    const kind = compactionKind(event);
    if (!kind) {
      out.push({ kind: 'notice', event });
    } else if (kind === 'start') {
      if (open) continue;
      open = { kind: 'compaction', id: event.id, state: 'running' };
      out.push(open);
    } else {
      const state: CompactionState = kind === 'aborted' ? 'aborted' : 'done';
      const detail = event.detail?.trim() || undefined;
      if (open) {
        open.state = state;
        if (state === 'aborted' && detail) open.detail = detail;
        open = null;
      } else {
        out.push({
          kind: 'compaction',
          id: event.id,
          state,
          ...(state === 'aborted' && detail ? { detail } : {}),
        });
      }
    }
  }
  if (open && !working) open.state = 'stopped';
  return out;
}
