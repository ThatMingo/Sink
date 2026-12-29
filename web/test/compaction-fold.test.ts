import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { HarnessStateEvent } from '@sink/shared';
import { compactionKind, foldCompactionEvents } from '../src/lib/compaction.ts';

const e = (
  id: string,
  type: string,
  raw: Record<string, unknown> = {},
  detail?: string,
): HarnessStateEvent => ({
  id,
  type,
  label: type,
  timestamp: '2026-12-07T10:00:00.000Z',
  raw,
  ...(detail ? { detail } : {}),
});

describe('Compaction row folding', () => {
  it('reads every harness', () => {
    assert.equal(compactionKind(e('1', 'status', { status: 'compacting' })), 'start');
    assert.equal(compactionKind(e('1', 'status', { status: 'requesting' })), null);
    assert.equal(compactionKind(e('1', 'compaction_start')), 'start');
    assert.equal(compactionKind(e('1', 'auto_compaction_start')), 'start');
    assert.equal(compactionKind(e('1', 'compact_boundary')), 'end');
    assert.equal(compactionKind(e('1', 'contextCompaction')), 'end');
    assert.equal(compactionKind(e('1', 'auto_compaction_end', { aborted: true })), 'aborted');
    // Pi's failed summary: not aborted by anyone, but nothing was compacted.
    const failed = e('1', 'auto_compaction_end', { aborted: false, errorMessage: 'No room' });
    assert.equal(compactionKind(failed), 'aborted');
    assert.equal(compactionKind(e('1', 'task_started')), null);
  });

  it('folds an old saved reply with 13 "Compacting context…" lines into one done row', () => {
    const events = [
      ...Array.from({ length: 13 }, (_, i) => e(`s${i}`, 'status', { status: 'compacting' })),
      e('b', 'compact_boundary'),
      e('n', 'task_notification'),
    ];
    const folded = foldCompactionEvents(events, false);
    assert.deepEqual(
      folded.map((f) => (f.kind === 'compaction' ? `${f.id}:${f.state}` : f.event.id)),
      ['s0:done', 'n'],
    );
  });

  it('is running while open, stopped if the turn ended without an end, aborted with its reason', () => {
    const open = [e('a', 'auto_compaction_start'), e('a2', 'auto_compaction_start')];
    assert.deepEqual(foldCompactionEvents(open, true), [
      { kind: 'compaction', id: 'a', state: 'running' },
    ]);
    assert.deepEqual(foldCompactionEvents(open, false), [
      { kind: 'compaction', id: 'a', state: 'stopped' },
    ]);
    const aborted = [
      ...open,
      e('z', 'auto_compaction_end', { aborted: true }, 'Summary request failed'),
    ];
    assert.deepEqual(foldCompactionEvents(aborted, false), [
      { kind: 'compaction', id: 'a', state: 'aborted', detail: 'Summary request failed' },
    ]);
    // Two compactions in one turn are two rows.
    const twice = [
      e('1', 'compaction_start'),
      e('2', 'contextCompaction'),
      e('3', 'compaction_start'),
      e('4', 'contextCompaction'),
    ];
    assert.equal(foldCompactionEvents(twice, false).length, 2);
  });
});
