// "/" commands are learned during a turn. A health check after a restart (harness not running yet) reports none,
// and that must not wipe the saved list (owner, 2026-12-06: "/" did nothing in any harness after a redeploy).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
} from './test-helpers.js';

describe('saved "/" commands', () => {
  it('survive a health check that knows none yet', async () => {
    const ws = createTestWorkspace();
    try {
      ws.store.mergeCapabilities('claude', {
        slashCommands: [{ name: 'review', description: 'Review code' }],
      });
      const manager = createTestSessionManager(ws, { claude: createMockConnector('claude') });
      await manager.refreshHarnessStatuses(false);
      assert.deepEqual(
        ws.store.getCapabilities('claude').slashCommands.map((c) => c.name),
        ['review'],
      );
    } finally {
      ws.cleanup();
    }
  });

  it('are replaced when a health check does report commands', async () => {
    const ws = createTestWorkspace();
    try {
      ws.store.mergeCapabilities('codex', { slashCommands: [{ name: 'old' }] });
      const base = createMockConnector('codex');
      const connector = {
        ...base,
        async getCapabilities(...args: Parameters<NonNullable<typeof base.getCapabilities>>) {
          const caps = await base.getCapabilities!(...args);
          return { ...caps, slashCommands: [{ name: 'new' }] };
        },
      };
      const manager = createTestSessionManager(ws, { codex: connector });
      await manager.refreshHarnessStatuses(false);
      assert.deepEqual(
        ws.store.getCapabilities('codex').slashCommands.map((c) => c.name),
        ['new'],
      );
    } finally {
      ws.cleanup();
    }
  });
});
