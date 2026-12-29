import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { HarnessModelOption } from '@sink/shared';
import type { HarnessSignIn } from '../src/connectors/types.js';
import { HarnessSignIns } from '../src/harness-sign-ins.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
  type TestWorkspace,
  waitFor,
} from './test-helpers.js';

// GPT's third re-check of review checkpoint B (/mnt/project-files/public-plan/REVIEW-B-RECHECK-3.md, master f909fb2):
// finding 39, older checks bring back hidden models. Each test failed on master f909fb2. They run Sink's whole refresh
// of a harness and its sign-in handling, not a helper.

const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function withWorkspace(run: (ws: TestWorkspace) => Promise<void>): Promise<void> {
  const ws = createTestWorkspace();
  try {
    await run(ws);
  } finally {
    ws.cleanup();
  }
}

const signedIn: HarnessSignIn = {
  howTo: 'steered',
  async read() {
    return { signedIn: true, account: 'someone' };
  },
  async start() {
    throw new Error('not used');
  },
  async logOut() {},
};

describe('Review B third re-check: older checks never win (39)', () => {
  it('39: a check that started before Use own sign-in was turned Off never brings its models back', () =>
    withWorkspace(async (ws) => {
      const codex = createMockConnector('codex');
      Object.assign(codex, { signIn: signedIn });
      const health = codex.checkHealth.bind(codex);
      let slowHealth = false;
      codex.checkHealth = async (...args) => {
        if (slowHealth) await tick(300);
        return health(...args);
      };
      codex.getCapabilities = async (runtime) =>
        ({
          harnessId: 'codex',
          models: (runtime.signIns?.includes('codex')
            ? [{ id: 'sink-signin/own', label: 'own' }]
            : []) as HarnessModelOption[],
          updatedAt: new Date().toISOString(),
        }) as never;
      const mgr = createTestSessionManager(ws, { codex });
      // As app.ts wires it.
      ws.litellm.useSignIns(() => mgr.signIns.active());
      mgr.signIns.setUse('codex', true);
      await mgr.refreshHarnessStatuses(false);
      assert.deepEqual(
        ws.store.getCapabilities('codex').models.map((m) => m.id),
        ['sink-signin/own'],
      );

      slowHealth = true;
      const old = mgr.refreshHarnessStatuses(false);
      await tick(50);
      slowHealth = false;
      mgr.signIns.setUse('codex', false);
      await old;
      await tick(100);
      assert.deepEqual(
        ws.store.getCapabilities('codex').models.map((m) => m.id),
        [],
        'the saved list after the old check finished',
      );
      const sent = (
        ws.events as Array<{
          type: string;
          harnessId?: string;
          capabilities?: { models: HarnessModelOption[] };
        }>
      )
        .filter((e) => e.type === 'capabilities_updated' && e.harnessId === 'codex')
        .at(-1);
      assert.deepEqual(
        sent?.capabilities?.models.map((m) => m.id),
        [],
        'the list sent last',
      );
    }));

  it("39: an older account answer arriving after a newer one doesn't replace it", () =>
    withWorkspace(async (ws) => {
      let calls = 0;
      const signIn: HarnessSignIn = {
        howTo: 'steered',
        async read() {
          calls += 1;
          // The first answer (signed in) arrives after the second (signed out).
          if (calls === 1) {
            await tick(200);
            return { signedIn: true, account: 'someone' };
          }
          return { signedIn: false };
        },
        async start() {
          throw new Error('not used');
        },
        async logOut() {},
      };
      const s = new HarnessSignIns(
        ws.dataDir,
        () => {},
        () => {},
      );
      s.setUse('codex', true);
      const older = s.read('codex', signIn, ws.dataDir);
      await tick(20);
      await s.read('codex', signIn, ws.dataDir);
      await older;
      assert.equal(s.status('codex', signIn).signedIn, false);
      assert.deepEqual(s.active(), []);
    }));

  it('39: a turn that started before Use own sign-in was turned Off never brings its models back', () =>
    withWorkspace(async (ws) => {
      const project = await ws.store.createNewProject('lists-run');
      let release!: () => void;
      const go = new Promise<void>((resolve) => (release = resolve));
      let started = false;
      const codex = createMockConnector('codex', {
        async sendTurn(ctx) {
          started = true;
          await go;
          // The turn's own list, made from what Sink knew when the turn started.
          ctx.onEvent({
            type: 'capabilities',
            capabilities: {
              models: (ctx.litellm.signIns?.includes('codex')
                ? [{ id: 'sink-signin/own', label: 'own' }]
                : []) as HarnessModelOption[],
              slashCommands: [{ name: 'review', description: 'Review' }] as never,
            },
          });
          ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'ok' });
        },
      });
      Object.assign(codex, { signIn: signedIn });
      codex.getCapabilities = async (runtime) =>
        ({
          harnessId: 'codex',
          models: (runtime.signIns?.includes('codex')
            ? [{ id: 'sink-signin/own', label: 'own' }]
            : []) as HarnessModelOption[],
          updatedAt: new Date().toISOString(),
        }) as never;
      const mgr = createTestSessionManager(ws, { codex });
      ws.litellm.useSignIns(() => mgr.signIns.active());
      mgr.signIns.setUse('codex', true);
      await mgr.refreshHarnessStatuses(false);

      await mgr.createSessionAndSend({ projectId: project.id, harnessId: 'codex', text: 'hello' });
      await waitFor(() => started, 'the turn to reach the harness');
      mgr.signIns.setUse('codex', false);
      await tick(100);
      release();
      await tick(100);
      const saved = ws.store.getCapabilities('codex');
      assert.deepEqual(
        saved.models.map((m) => m.id),
        [],
      );
      assert.deepEqual(
        saved.slashCommands.map((c) => c.name),
        ['review'],
        'the rest of what the turn sent is still taken',
      );
    }));
});
