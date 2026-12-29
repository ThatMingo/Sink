import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Turn } from '@sink/shared';
import { repeatsCompaction } from '../src/session-manager.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
} from './test-helpers.js';

// Owner, 2026-12-07: one compaction is one row in the reply (a moving bar, then its done state),
// never "Compacting context…" repeated as many lines.

const ev = (
  type: string,
  raw: Record<string, unknown> = {},
  timestamp = new Date().toISOString(),
) => ({ type: 'prose', harnessEvent: { type, raw, timestamp } });

describe('Compaction is one row', () => {
  it('knows a repeated start or a second end of the same compaction', () => {
    const started = [ev('status', { status: 'compacting' })];
    assert.equal(repeatsCompaction(started, true), true);
    assert.equal(repeatsCompaction(started, false), false);
    const t0 = '2026-12-07T10:00:00.000Z';
    const ended = [...started, ev('contextCompaction', {}, t0)];
    assert.equal(repeatsCompaction(ended, false, '2026-12-07T10:00:01.000Z'), true); // Codex thread/compacted after the item
    assert.equal(repeatsCompaction(ended, false, '2026-12-07T10:05:00.000Z'), false);
    assert.equal(repeatsCompaction(ended, true), false); // a new compaction later in the turn
    assert.equal(repeatsCompaction([], true), false);
  });

  it('keeps one start and one end in the reply for Claude Code, Codex and Pi', async () => {
    const ws = createTestWorkspace();
    try {
      const project = await ws.store.createNewProject('compact-row');
      const now = () => new Date().toISOString();
      const mgr = createTestSessionManager(ws, {
        claude: createMockConnector('claude', {
          async sendTurn(ctx) {
            for (let i = 0; i < 6; i += 1) {
              ctx.onEvent({
                type: 'harness_event',
                inWork: true,
                event: {
                  id: `s${i}`,
                  type: 'status',
                  label: 'Compacting context…',
                  timestamp: now(),
                  raw: { status: 'compacting' },
                },
              });
            }
            ctx.onEvent({
              type: 'harness_event',
              inWork: true,
              event: {
                id: 'b',
                type: 'compact_boundary',
                label: 'Context compacted',
                timestamp: now(),
                raw: {},
              },
            });
            ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'ok' });
          },
        }),
        codex: createMockConnector('codex', {
          async sendTurn(ctx) {
            ctx.onEvent({
              type: 'harness_event',
              event: {
                id: 'x:start',
                type: 'compaction_start',
                label: 'Compacting context…',
                timestamp: now(),
                raw: {},
              },
            });
            ctx.onEvent({
              type: 'harness_event',
              event: {
                id: 'x',
                type: 'contextCompaction',
                label: 'Context compacted',
                timestamp: now(),
                raw: {},
              },
            });
            ctx.onEvent({
              type: 'harness_event',
              event: {
                id: 'y',
                type: 'thread/compacted',
                label: 'Context compacted',
                timestamp: now(),
                raw: {},
              },
            });
            ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'ok' });
          },
        }),
        pi: createMockConnector('pi', {
          async sendTurn(ctx) {
            ctx.onEvent({
              type: 'harness_event',
              event: {
                id: 'p1',
                type: 'auto_compaction_start',
                label: 'Compacting context…',
                timestamp: now(),
                raw: {},
              },
            });
            ctx.onEvent({
              type: 'harness_event',
              event: {
                id: 'p2',
                type: 'auto_compaction_end',
                label: 'Context compacted',
                timestamp: now(),
                raw: { aborted: false },
              },
            });
            ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'ok' });
          },
        }),
      });
      for (const harnessId of ['claude', 'codex', 'pi'] as const) {
        const { session } = await mgr.createSessionAndSend({
          projectId: project.id,
          harnessId,
          text: 'hello',
        });
        let turn: Turn | undefined;
        for (let i = 0; i < 100; i += 1) {
          const last = [...ws.events]
            .reverse()
            .find((e) => e.type === 'turn_updated' && e.sessionId === session.id) as
            { turn: Turn } | undefined;
          turn = last?.turn;
          if (turn?.status === 'completed') break;
          await new Promise((r) => setTimeout(r, 10));
        }
        assert.equal(turn?.status, 'completed', harnessId);
        const rows = turn!.workItems
          .filter((w) => w.type === 'prose' && w.harnessEvent)
          .map((w) => (w.type === 'prose' ? w.harnessEvent!.label : ''));
        assert.deepEqual(rows, ['Compacting context…', 'Context compacted'], harnessId);
        assert.equal(turn!.harnessEvents?.length, 2, harnessId);
      }
    } finally {
      ws.cleanup();
    }
  });
});
