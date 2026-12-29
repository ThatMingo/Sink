import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SinkStore } from '../src/store.js';
import { chatsCompactingOn } from '../src/live-numbers.js';
import { compactionChange } from '../src/session-manager.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
  waitFor,
} from './test-helpers.js';

// 2026-12-07 small batch from FEATURES.md: Change Icon (PROJECTS-SESSIONS.md) and the Context row naming a
// compacting session (LOCAL-MODELS.md "Rows").

const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('Change Icon', () => {
  it('keeps a PNG icon per project, takes it away again, and refuses anything else', async () => {
    const ws = createTestWorkspace();
    try {
      const project = await ws.store.createNewProject('icon-proj');
      assert.equal(project.icon, undefined);
      assert.equal(ws.store.setProjectIcon(project.id, PNG).icon, PNG);
      // Kept across a restart of Sink.
      const again = new SinkStore(ws.config);
      assert.equal(again.listProjects().find((p) => p.id === project.id)?.icon, PNG);
      assert.throws(
        () => ws.store.setProjectIcon(project.id, 'data:image/svg+xml;base64,PHN2Zz4='),
        /PNG/,
      );
      assert.throws(() => ws.store.setProjectIcon(project.id, 'https://example.com/x.png'), /PNG/);
      assert.throws(
        () => ws.store.setProjectIcon(project.id, `data:image/png;base64,${'A'.repeat(70_000)}`),
        /64 KB/,
      );
      assert.throws(() => ws.store.setProjectIcon('nope', PNG), /not found/);
      assert.equal(ws.store.setProjectIcon(project.id, null).icon, undefined);
      assert.equal(ws.store.listProjects().find((p) => p.id === project.id)?.icon, undefined);
    } finally {
      ws.cleanup();
    }
  });
});

describe('Compacting sessions', () => {
  it('reads compaction start and end from every harness', () => {
    assert.equal(compactionChange({ type: 'status', raw: { status: 'compacting' } }), true); // Claude Code
    assert.equal(compactionChange({ type: 'status', raw: { status: 'requesting' } }), null);
    assert.equal(compactionChange({ type: 'compact_boundary' }), false);
    assert.equal(compactionChange({ type: 'auto_compaction_start' }), true); // Pi
    assert.equal(compactionChange({ type: 'auto_compaction_end' }), false);
    assert.equal(compactionChange({ type: 'compaction_start' }), true); // Codex item started
    assert.equal(compactionChange({ type: 'contextCompaction' }), false); // Codex item completed
    assert.equal(compactionChange({ type: 'thread/compacted' }), false);
    assert.equal(compactionChange({ type: 'Codex warning' }), null);
  });

  it("names a chat on the server's own models, and only that server's (step 12)", () => {
    const providers = [
      { id: 'mac', address: 'http://mac.lan:8000/v1' },
      { id: 'mac-again', address: 'http://mac.lan:8000' },
      { id: 'pc', address: 'http://pc.lan:8040' },
      { id: 'pc-other-port', address: 'http://pc.lan:9999' },
    ];
    const providerOf = (model: string) => model.split('/')[0] || null;
    const compacting = [
      { name: 'Fix login', model: 'mac/qwen' },
      { name: 'Docs', model: 'pc/gemma' },
      { name: 'Other', model: 'cloud/x' },
      { name: 'No model', model: null },
    ];
    assert.equal(chatsCompactingOn(providers[0], providers, compacting, providerOf), 'Fix login');
    // The same server entered twice (same scheme, computer and port) counts as one.
    assert.equal(chatsCompactingOn(providers[1], providers, compacting, providerOf), 'Fix login');
    assert.equal(chatsCompactingOn(providers[2], providers, compacting, providerOf), 'Docs');
    // Another server on the same computer is another server.
    assert.equal(chatsCompactingOn(providers[3], providers, compacting, providerOf), null);
    assert.equal(
      chatsCompactingOn(
        providers[0],
        providers,
        [...compacting, { name: 'Second', model: 'mac/qwen' }],
        providerOf,
      ),
      'Fix login, Second',
    );
    assert.equal(
      chatsCompactingOn({ id: 'x', address: 'not an address' }, providers, compacting, providerOf),
      null,
    );
  });

  it('a session is compacting from the start event until the end event or the end of its turn', async () => {
    const ws = createTestWorkspace();
    try {
      const project = await ws.store.createNewProject('compact-proj');
      let release: (() => void) | null = null;
      const seen: Array<string[]> = [];
      const mgr = createTestSessionManager(ws, {
        pi: createMockConnector('pi', {
          async sendTurn(ctx) {
            const now = () => new Date().toISOString();
            ctx.onEvent({
              type: 'harness_event',
              event: {
                id: 'a',
                type: 'auto_compaction_start',
                label: 'Compacting context…',
                timestamp: now(),
              },
            });
            seen.push(mgr.getCompactingSessions().map((s) => s.name));
            ctx.onEvent({
              type: 'harness_event',
              event: {
                id: 'b',
                type: 'auto_compaction_end',
                label: 'Context compacted',
                timestamp: now(),
              },
            });
            seen.push(mgr.getCompactingSessions().map((s) => s.name));
            // Starts again, and the turn ends without an end event.
            ctx.onEvent({
              type: 'harness_event',
              event: {
                id: 'c',
                type: 'auto_compaction_start',
                label: 'Compacting context…',
                timestamp: now(),
              },
            });
            seen.push(mgr.getCompactingSessions().map((s) => s.name));
            await new Promise<void>((r) => {
              release = r;
            });
            ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'ok' });
          },
        }),
      });
      const { session } = await mgr.createSessionAndSend({
        projectId: project.id,
        harnessId: 'pi',
        text: 'hello',
      });
      await waitFor(() => release !== null, 'the harness to get the turn');
      assert.equal(seen.length, 3);
      assert.deepEqual(seen[0].length, 1);
      assert.deepEqual(seen[1], []);
      assert.deepEqual(seen[2].length, 1);
      assert.equal(mgr.getCompactingSessions()[0]?.sessionId, session.id);
      release!();
      for (let i = 0; i < 50 && mgr.getCompactingSessions().length; i += 1)
        await new Promise((r) => setTimeout(r, 10));
      assert.deepEqual(mgr.getCompactingSessions(), []);
    } finally {
      ws.cleanup();
    }
  });
});
