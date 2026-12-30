// A permission change while the agent works: which modes wait for the next turn, and what the running turn keeps.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CLAUDE_PERMISSION_MODE_GROUPS } from '../src/connectors/claude/types.js';
import { buildCodexPermissionModeGroups } from '../src/connectors/codex/types.js';
import { buildPiPermissionModeGroups } from '../src/connectors/pi/permissions.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
  waitFor,
} from './test-helpers.js';

describe('a permission change while the agent works', () => {
  it("waits for all of Codex's modes, only for Pi's rules, and never for Claude Code", () => {
    const waiting = (groups: typeof CLAUDE_PERMISSION_MODE_GROUPS) =>
      groups.flatMap((g) => g.options.filter((o) => o.fromNextTurn).map((o) => o.id));
    assert.deepEqual(waiting(CLAUDE_PERMISSION_MODE_GROUPS), []);
    for (const installed of [true, false])
      assert.deepEqual(waiting(buildPiPermissionModeGroups(installed)), ['rules']);
    for (const sandbox of [true, false, null])
      assert.deepEqual(waiting(buildCodexPermissionModeGroups(sandbox)).sort(), [
        'danger-full-access',
        'never',
        'on-request',
        'read-only',
        'untrusted',
        'workspace-write',
      ]);
  });

  it('the running turn keeps the modes it started with, the next one has the new', async () => {
    const ws = createTestWorkspace();
    const ends: (() => void)[] = [];
    const sm = createTestSessionManager(ws, {
      codex: createMockConnector('codex', {
        sendTurn: (ctx) =>
          new Promise<void>((resolve) => {
            ends.push(() => {
              ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'done' });
              resolve();
            });
          }),
      }),
    });
    try {
      const project = await ws.store.createNewProject('demo');
      await sm.refreshHarnessStatuses(false);
      ws.store.mergeCapabilities('codex', {
        permissionModeGroups: buildCodexPermissionModeGroups(true),
      });
      const asks = { codexAskPolicy: 'on-request', codexSandboxMode: 'workspace-write' };
      const free = { ...asks, codexAskPolicy: 'never' };
      const { session } = await sm.createSessionAndSend({
        projectId: project.id,
        harnessId: 'codex',
        text: 'work',
        permissionModes: asks,
      });
      await waitFor(() => ends.length === 1, 'the turn to run');
      await sm.updateSession(session.id, { permissionModes: free });
      const used = () => ws.store.getSessionTurns(session.id).map((t) => t.permissionModesUsed);
      assert.deepEqual(used(), [asks]);
      ends[0]();
      await waitFor(() => !sm.activeTurns.has(session.id), 'the turn to end');
      await sm.sendTurn(session.id, { text: 'go on', mode: 'send' });
      await waitFor(() => ends.length === 2, 'the next turn to run');
      assert.deepEqual(used(), [asks, free]);
      ends[1]();
      await waitFor(() => !sm.activeTurns.has(session.id), 'the turn to end');
    } finally {
      ws.cleanup();
    }
  });
});
