import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import type { Session } from '@sink/shared';
import type { HarnessSignIn, StartedHarnessSignIn } from '../src/connectors/types.js';
import { HarnessSignIns } from '../src/harness-sign-ins.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
  type TestWorkspace,
} from './test-helpers.js';

// GPT's re-check of review checkpoint B (/mnt/project-files/public-plan/REVIEW-B-RECHECK.md, master 806d816), keys and
// sign-ins: findings 4 and 5 (partly fixed), 18 and 20 (new). Each test failed on master 806d816.

const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 300; i += 1) {
    if (check()) return;
    await tick(10);
  }
  assert.fail(`Timed out waiting for ${what}`);
}

async function withWorkspace(run: (ws: TestWorkspace) => Promise<void>): Promise<void> {
  const ws = createTestWorkspace();
  try {
    await run(ws);
  } finally {
    ws.cleanup();
  }
}

/** A sign-in the test steers: how long Cancel takes, what a failure says, what the account check answers. */
function steeredSignIn(opts: { cancelMs?: number; userCode?: string } = {}) {
  let starts = 0;
  let signedIn = false;
  let finishLast: (r: { ok: boolean; error?: string }) => void = () => undefined;
  const signIn: HarnessSignIn = {
    howTo: 'steered',
    async read() {
      return { signedIn };
    },
    async start() {
      starts += 1;
      let finish!: (r: { ok: boolean; error?: string }) => void;
      const done = new Promise<{ ok: boolean; error?: string }>((r) => (finish = r));
      finishLast = finish;
      return {
        url: 'https://sign-in.example.test/',
        ...(opts.userCode ? { userCode: opts.userCode } : {}),
        needsCode: false,
        expiresInMs: 60_000,
        done,
        async cancel() {
          await tick(opts.cancelMs ?? 0);
          finish({ ok: false });
        },
      } satisfies StartedHarnessSignIn;
    },
    async logOut() {},
  };
  return {
    signIn,
    starts: () => starts,
    finish: (r: { ok: boolean; error?: string }) => finishLast(r),
    setSignedIn: (v: boolean) => (signedIn = v),
  };
}

describe('Review B re-check: keys and sign-ins (4, 5, 18, 20)', () => {
  it('4: a Log in while the cancelled one is still stopping is refused', () =>
    withWorkspace(async (ws) => {
      const s = new HarnessSignIns(
        ws.dataDir,
        () => {},
        () => {},
      );
      const fake = steeredSignIn({ cancelMs: 300 });
      await s.start('codex', fake.signIn, ws.dataDir);
      const cancelling = s.cancel('codex');
      await tick(20);
      await assert.rejects(s.start('codex', fake.signIn, ws.dataDir), /still stopping/);
      await cancelling;
      assert.equal(fake.starts(), 1);
      await s.closeAll();
    }));

  it("5: a failure that repeats the harness's own device code shows without it", () =>
    withWorkspace(async (ws) => {
      const s = new HarnessSignIns(
        ws.dataDir,
        () => {},
        () => {},
      );
      const fake = steeredSignIn({ userCode: 'WXYZ-1234' });
      await s.start('codex', fake.signIn, ws.dataDir);
      fake.finish({ ok: false, error: 'Device code WXYZ-1234 was declined' });
      await tick(30);
      const card = s.status('codex', fake.signIn);
      assert.ok(card.message, 'the failure shows');
      assert.ok(!card.message?.includes('WXYZ-1234'), card.message);
    }));

  it('20: Log out never says "Logged out" while the harness still says signed in', () =>
    withWorkspace(async (ws) => {
      const s = new HarnessSignIns(
        ws.dataDir,
        () => {},
        () => {},
      );
      const fake = steeredSignIn();
      fake.setSignedIn(true);
      await s.read('codex', fake.signIn, ws.dataDir);
      await s.logOut('codex', fake.signIn, ws.dataDir);
      const card = s.status('codex', fake.signIn);
      assert.equal(card.signedIn, true);
      assert.notEqual(card.message, 'Logged out.');
      assert.equal(card.messageIsError, true);
    }));

  it('18: removing a provider during a reply still keeps its key out of what the reply shows', () =>
    withWorkspace(async (ws) => {
      const KEY = 'removed-provider-key-123';
      const added = ws.store.providers.add({
        name: 'Home box',
        type: 'own',
        formats: ['openai'],
        address: 'http://10.0.0.5:8000',
        key: KEY,
      });
      let release!: () => void;
      const held = new Promise<void>((r) => (release = r));
      const pi = createMockConnector('pi', {
        async sendTurn(ctx) {
          await held;
          ctx.onEvent({ type: 'error', message: `Invalid key ${KEY}`, fatal: true });
          ctx.onEvent({ type: 'completed', status: 'failed', answerText: '' });
        },
      });
      const mgr = createTestSessionManager(ws, { pi });
      const project = await ws.store.createNewProject('r18');
      const now = new Date().toISOString();
      const s = ws.store.upsertSession({
        id: crypto.randomUUID(),
        projectId: project.id,
        harnessId: 'pi',
        title: 'Keys',
        customLabel: null,
        model: `sink-${added.id}/llama`,
        effort: null,
        approvalMode: 'auto',
        externalSessionId: null,
        activeTurnId: null,
        createdAt: now,
        updatedAt: now,
        lastActivityAt: now,
        signs: { working: false, needsAttention: false, failed: false, newMessages: false },
      } as unknown as Session);
      await mgr.sendTurn(s.id, { text: 'hello', attachments: [] });
      ws.store.providers.remove(added.id);
      release();
      const turn = () => ws.store.getSessionTurns(s.id)[0];
      await waitFor(() => turn()?.status === 'failed', 'the turn');
      assert.ok(!(turn().error ?? '').includes(KEY), turn().error ?? '');
      assert.ok(!JSON.stringify(ws.events).includes(KEY));
    }));
});
