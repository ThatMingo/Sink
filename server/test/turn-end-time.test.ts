// A saved turn that says it ended always has its end time with it (bug found 2026-12-08 in PR 105's checks:
// "completed" was saved first, and the end time only later, so a reader in between saw a finished turn with no end).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ConnectorTurnEvent } from '../src/connectors/types.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
} from './test-helpers.js';

async function waitFor(check: () => boolean, label: string, ms = 5000): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** The harness reports its last event, then keeps its run open until released (as harnesses do while they tidy up). */
async function endAndHold(last: ConnectorTurnEvent, expectedStatus: string): Promise<void> {
  const ws = createTestWorkspace();
  try {
    const project = await ws.store.createNewProject('end-time');
    let release: (() => void) | null = null;
    const mgr = createTestSessionManager(ws, {
      pi: createMockConnector('pi', {
        async sendTurn(ctx) {
          ctx.onEvent(last);
          await new Promise<void>((r) => {
            release = r;
          });
        },
      }),
    });
    const { session } = await mgr.createSessionAndSend({
      projectId: project.id,
      harnessId: 'pi',
      text: 'hello',
    });
    const saved = () => ws.store.getSessionTurns(session.id)[0];
    await waitFor(() => release !== null, 'the harness to report its end');

    const ended = saved();
    assert.equal(ended.status, expectedStatus, 'saved as ended while the harness is still open');
    assert.ok(ended.completedAt, 'saved with its end time at the same moment');
    assert.equal(typeof ended.durationMs, 'number', 'and how long it ran');

    await new Promise((r) => setTimeout(r, 30));
    release!();
    await waitFor(
      () => ws.store.getSession(session.id)?.activeTurnId === null,
      'the turn to close',
    );
    assert.equal(saved().status, expectedStatus);
    assert.equal(
      saved().completedAt,
      ended.completedAt,
      'the end time does not move when the run closes',
    );
    assert.equal(saved().durationMs, ended.durationMs);
  } finally {
    ws.cleanup();
  }
}

describe('A finished turn is saved with its end time', () => {
  it('when the harness says it completed', async () => {
    await endAndHold({ type: 'completed', status: 'completed', answerText: 'done' }, 'completed');
  });

  it('when the harness reports a fatal error', async () => {
    await endAndHold({ type: 'error', message: 'model went away', fatal: true }, 'failed');
  });
});
