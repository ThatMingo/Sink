import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { HarnessModelOption } from '@sink/shared';
import type { HarnessSignIn } from '../src/connectors/types.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
  type TestWorkspace,
} from './test-helpers.js';

// GPT's second re-check of review checkpoint B (/mnt/project-files/public-plan/REVIEW-B-RECHECK-2.md, master
// fcfe517): findings 29 (one slow sign-in delays every card) and 30 (a late check puts an old model list back). Each
// test failed on master fcfe517. They run Sink's whole refresh of the harness cards, not a helper.

const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function withWorkspace(run: (ws: TestWorkspace) => Promise<void>): Promise<void> {
  const ws = createTestWorkspace();
  try {
    await run(ws);
  } finally {
    ws.cleanup();
  }
}

type Sent = { type: string; harnesses?: Array<{ id: string }>; harnessId?: string };

describe('Review B second re-check: harness cards (29, 30)', () => {
  it("29: a harness's card doesn't wait for another harness's slow sign-in check", () =>
    withWorkspace(async (ws) => {
      const fast = createMockConnector('pi');
      let fastAsked = false;
      const fastHealth = fast.checkHealth.bind(fast);
      fast.checkHealth = async (...args) => {
        fastAsked = true;
        return fastHealth(...args);
      };
      const slow = createMockConnector('codex');
      let release: () => void = () => undefined;
      const slowSignIn: HarnessSignIn = {
        howTo: 'slow',
        read: () =>
          new Promise((resolve) => {
            release = () => resolve({ signedIn: false });
          }),
        async start() {
          throw new Error('not used');
        },
        async logOut() {},
      };
      Object.assign(slow, { signIn: slowSignIn });
      const mgr = createTestSessionManager(ws, { pi: fast, codex: slow });
      const refresh = mgr.refreshHarnessStatuses(false);
      await tick(150);
      assert.equal(fastAsked, true, "Pi's own check started while Codex's sign-in check waits");
      assert.ok(
        (ws.events as Sent[]).some(
          (e) => e.type === 'harness_status_updated' && e.harnesses?.some((h) => h.id === 'pi'),
        ),
        "Pi's card was sent while Codex's sign-in check waits",
      );
      release();
      await refresh;
    }));

  it('30: a model list from an older check never replaces a newer one', () =>
    withWorkspace(async (ws) => {
      const pi = createMockConnector('pi');
      const list = (id: string): HarnessModelOption[] => [{ id, label: id }];
      let calls = 0;
      pi.getCapabilities = async () => {
        calls += 1;
        const n = calls;
        // The first check's list arrives after the second's.
        if (n === 1) await tick(300);
        return {
          harnessId: 'pi',
          models: list(n === 1 ? 'old-list' : 'new-list'),
          updatedAt: new Date().toISOString(),
        } as never;
      };
      const mgr = createTestSessionManager(ws, { pi });
      // Whatever Sink checks when it starts is done first.
      await tick(400);
      calls = 0;
      const first = mgr.refreshHarnessStatuses(false);
      await tick(20);
      const second = mgr.refreshHarnessStatuses(false);
      await Promise.all([first, second]);
      assert.deepEqual(
        ws.store.getCapabilities('pi').models.map((m) => m.id),
        ['new-list'],
        'the saved list',
      );
      const sent = (ws.events as Array<Sent & { capabilities?: { models: HarnessModelOption[] } }>)
        .filter((e) => e.type === 'capabilities_updated' && e.harnessId === 'pi')
        .at(-1);
      assert.deepEqual(
        sent?.capabilities?.models.map((m) => m.id),
        ['new-list'],
        'the list sent last',
      );
    }));
});
