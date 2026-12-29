// GPT's fourth M3 re-check (docs/WORK/REVIEW-M3-RECHECK4.md), high 4: a Log in changed the login number and said
// "Signed in" with the last account's address, then waited for the account check before its programs were retired and
// the Usage Panel moved on, so a program could serve the new login on the old one meanwhile; and Claude Code was never
// checked again right before a message was handed over. Now a Log in changes everything in one step, before any wait,
// and Claude Code and Codex check the login again at hand-over. Each case failed on master 9d7314b.
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import type { HarnessSignIn, StartedHarnessSignIn } from '../src/connectors/types.js';
import { createClaudeConnector } from '../src/connectors/claude.js';
import { createCodexCapabilities } from '../src/connectors/codex/capabilities.js';
import { createCodexConnectorObject } from '../src/connectors/codex/connector.js';
import { createCodexNotifications } from '../src/connectors/codex/notifications.js';
import { createCodexProbes } from '../src/connectors/codex/probes.js';
import { createCodexProcesses } from '../src/connectors/codex/processes.js';
import { createCodexState, type CodexRuntime } from '../src/connectors/codex/runtime.js';
import { createCodexServerRequests } from '../src/connectors/codex/server-requests.js';
import { runSignInAction } from '../src/sessions/sign-ins.js';
import {
  fakeClaudeSdkEntry,
  turnContext,
  withEnv,
  writeFakeClaudeSdk,
  writeFakeCodex,
} from './fake-harnesses.js';
import {
  createTestSessionManager,
  createTestWorkspace,
  defaultLiteLLMRuntime,
  testProvider,
} from './test-helpers.js';

const bar = (percent: number) => [
  { id: 'seven_day', label: 'Weekly limit', percent, resetsAt: null },
];

async function waitFor(check: () => boolean, what: string, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const A = { signedIn: true, account: 'a@example.com · max', identity: 'a@example.com' };

/** A sign-in whose Log in works when `finish` is called; its account check waits for `answer` once `slow` is set. */
function slowCheck() {
  let finish: (() => void) | null = null;
  let answer: ((v: unknown) => void) | null = null;
  let fail: ((e: Error) => void) | null = null;
  const state = { slow: false, reads: 0 };
  const signIn = {
    howTo: 'Fake',
    read: () => {
      state.reads += 1;
      if (!state.slow) return Promise.resolve(A);
      return new Promise((resolve, reject) => {
        answer = resolve;
        fail = reject;
      });
    },
    start: async (): Promise<StartedHarnessSignIn> => {
      let resolve!: (r: { ok: boolean }) => void;
      const done = new Promise<{ ok: boolean }>((r) => (resolve = r));
      finish = () => resolve({ ok: true });
      return {
        url: 'https://example.invalid/login',
        needsCode: false,
        expiresInMs: 60_000,
        done,
        cancel: async () => resolve({ ok: false }),
      } as unknown as StartedHarnessSignIn;
    },
    logOut: async () => undefined,
  } as unknown as HarnessSignIn;
  return {
    signIn,
    state,
    finish: () => finish?.(),
    answer: (v: unknown) => answer?.(v),
    fail: () => fail?.(new Error('no answer')),
  };
}

async function signedInManager(ws: ReturnType<typeof createTestWorkspace>) {
  const sm = createTestSessionManager(ws);
  const retired: Array<[string | undefined, number | undefined]> = [];
  const connector = sm.connectors.claude as {
    signIn?: HarnessSignIn;
    retireProcesses?: (reason?: 'update' | 'login', login?: number) => void;
  };
  connector.retireProcesses = (reason, login) => retired.push([reason, login]);
  const fake = slowCheck();
  connector.signIn = fake.signIn;
  await sm.refreshHarnessStatuses(false);
  sm.reportedLimits.record('claude', bar(40));
  // The first answer was a change of login too (nobody known before): counted from here.
  retired.length = 0;
  return { sm, fake, retired };
}

describe("GPT's fourth re-check, high 4: a Log in changes everything at once", () => {
  it('while the account is checked: no old address, programs retired, Usage on a new empty account', async () => {
    const ws = createTestWorkspace();
    try {
      const { sm, fake, retired } = await signedInManager(ws);
      assert.equal(sm.signIns.status('claude', fake.signIn).account, 'a@example.com · max');
      const login = sm.signIns.login('claude');
      const generation = sm.reportedLimits.generation('claude');
      fake.state.slow = true;
      await runSignInAction(sm, 'claude', { kind: 'start' });
      fake.finish();
      await waitFor(() => fake.state.reads === 2, 'the account check');
      // The check hasn't answered yet: everything has moved on already.
      const card = sm.signIns.status('claude', fake.signIn);
      assert.equal(card.account, undefined, "the last account's address is not shown");
      assert.equal(card.signedIn, true);
      assert.match(card.message ?? '', /Checking which account/);
      assert.equal(sm.signIns.login('claude'), login + 1);
      assert.deepEqual(retired, [['login', login + 1]], 'retired once, with the new number');
      assert.ok(sm.reportedLimits.generation('claude') > generation);
      assert.equal(sm.reportedLimits.current('claude'), null);
      // Local models and other providers are offered meanwhile; the sign-in's own models too (it is signed in).
      assert.deepEqual(sm.signIns.active(), ['claude']);

      // The same account answers: its own limits come back, and nothing is retired again.
      fake.answer(A);
      await waitFor(
        () => sm.signIns.status('claude', fake.signIn).message === 'Signed in.',
        'the answer',
      );
      assert.equal(sm.signIns.status('claude', fake.signIn).account, 'a@example.com · max');
      assert.equal(sm.reportedLimits.current('claude')?.limits[0].percent, 40);
      assert.equal(retired.length, 1);
      await sm.signIns.closeAll();
    } finally {
      ws.cleanup();
    }
  });

  it('another account answers: nothing of the last one comes back', async () => {
    const ws = createTestWorkspace();
    try {
      const { sm, fake } = await signedInManager(ws);
      fake.state.slow = true;
      await runSignInAction(sm, 'claude', { kind: 'start' });
      fake.finish();
      await waitFor(() => fake.state.reads === 2, 'the account check');
      fake.answer({ signedIn: true, account: 'b@example.com · pro', identity: 'b@example.com' });
      await waitFor(
        () => sm.signIns.status('claude', fake.signIn).message === 'Signed in.',
        'the answer',
      );
      assert.equal(sm.signIns.status('claude', fake.signIn).account, 'b@example.com · pro');
      assert.equal(sm.reportedLimits.current('claude'), null);
      await sm.signIns.closeAll();
    } finally {
      ws.cleanup();
    }
  });

  it('another check that answers first (a Refresh) also ends "Checking which account…"', async () => {
    const ws = createTestWorkspace();
    try {
      const { sm, fake } = await signedInManager(ws);
      fake.state.slow = true;
      await runSignInAction(sm, 'claude', { kind: 'start' });
      fake.finish();
      await waitFor(() => fake.state.reads === 2, 'the account check');
      // A Refresh asks too, and is answered first; then the Log in's own check.
      fake.state.slow = false;
      await sm.signIns.read('claude', fake.signIn, ws.dataDir);
      fake.answer(A);
      await waitFor(
        () => sm.signIns.status('claude', fake.signIn).message === 'Signed in.',
        'the check to end',
      );
      assert.equal(sm.signIns.status('claude', fake.signIn).account, 'a@example.com · max');
      assert.equal(sm.reportedLimits.current('claude')?.limits[0].percent, 40);
      await sm.signIns.closeAll();
    } finally {
      ws.cleanup();
    }
  });

  it('a failed account check leaves an unknown account: still signed in, nothing of the last one', async () => {
    const ws = createTestWorkspace();
    try {
      const { sm, fake } = await signedInManager(ws);
      fake.state.slow = true;
      await runSignInAction(sm, 'claude', { kind: 'start' });
      fake.finish();
      await waitFor(() => fake.state.reads === 2, 'the account check');
      fake.fail();
      await waitFor(
        () => sm.signIns.status('claude', fake.signIn).message === 'Signed in.',
        'the failed check',
      );
      const card = sm.signIns.status('claude', fake.signIn);
      assert.equal(card.account, undefined);
      assert.equal(card.signedIn, true);
      assert.equal(sm.reportedLimits.current('claude'), null);
      assert.deepEqual(sm.signIns.active(), ['claude']);
      await sm.signIns.closeAll();
    } finally {
      ws.cleanup();
    }
  });
});

const opened: Array<{ closeAllProcesses: () => Promise<void> }> = [];
after(async () => {
  for (const c of opened) await c.closeAllProcesses().catch(() => undefined);
});

describe("GPT's fourth re-check, high 4: the login is checked again when a message is handed over", () => {
  it('Claude Code: a Log in while the model switches sends the message to a program on the new login', async () => {
    const ws = createTestWorkspace();
    try {
      const fake = writeFakeClaudeSdk(ws);
      const litellm = defaultLiteLLMRuntime({ signIns: ['claude'], providers: [testProvider()] });
      const claude = createClaudeConnector({
        dataDir: ws.dataDir,
        harnessesDir: ws.harnessesDir,
        litellm: () => litellm,
        sdkEntryForTests: fakeClaudeSdkEntry(ws),
      } as Parameters<typeof createClaudeConnector>[0]);
      opened.push(claude);
      const project = await ws.store.createNewProject('handover');
      await claude.sendTurn(turnContext(ws, project, { model: 'sink-signin/sonnet', litellm }));
      assert.equal(fake.started, 1);
      // The owner logs in again while the warm program switches its model (an await before the hand-over).
      fake.whileSettingModel = () => {
        fake.whileSettingModel = undefined;
        claude.retireProcesses!('login', 9);
      };
      await claude.sendTurn(
        turnContext(ws, project, { model: 'sink-signin/haiku', litellm, text: 'second' }),
      );
      assert.equal(fake.started, 2, 'a program on the new login took the message');
      assert.equal(fake.sent.length, 2, 'the message was handed over once');
      // A local model's chat goes on as before after a Log in (never blocked by the sign-in).
      await claude.sendTurn(
        turnContext(ws, project, { model: 'sink-box-1/qwen', litellm, text: 'local' }),
      );
      assert.equal(fake.sent.length, 3);
    } finally {
      ws.cleanup();
    }
  });

  it('Codex: a Log in while the chat is opened sends the message to a program on the new login', async () => {
    const ws = createTestWorkspace();
    try {
      const fake = writeFakeCodex(ws, {
        results: {
          'thread/start': { thread: { id: 'th-1' } },
          'thread/resume': { thread: { id: 'th-1' } },
          'thread/fork': { thread: { id: 'th-2' } },
        },
        delayMs: { 'thread/start': 400 },
      });
      const runtime = defaultLiteLLMRuntime({ providers: [testProvider()] });
      await withEnv({ CODEX_BIN: fake.bin }, async () => {
        const codex = createCodexState({
          dataDir: ws.dataDir,
          harnessesDir: ws.harnessesDir,
          litellm: () => runtime,
        }) as CodexRuntime;
        Object.assign(codex, createCodexCapabilities(codex));
        Object.assign(codex, createCodexNotifications(codex));
        Object.assign(codex, createCodexServerRequests(codex));
        Object.assign(codex, createCodexProcesses(codex));
        Object.assign(codex, createCodexProbes(codex));
        const connector = createCodexConnectorObject(codex);
        const stop = new AbortController();
        try {
          const project = await ws.store.createNewProject('p');
          const sending = connector
            .sendTurn(
              turnContext(ws, project, {
                model: 'sink-box-1/qwen',
                litellm: runtime,
                signal: stop.signal,
              }),
            )
            .catch(() => undefined);
          await waitFor(() => fake.sent().some((m) => m.method === 'thread/start'), 'thread/start');
          connector.retireProcesses!('login', 7);
          await waitFor(() => fake.sent().some((m) => m.method === 'turn/start'), 'turn/start');
          const methods = fake.sent().map((m) => m.method);
          assert.equal(methods.filter((m) => m === 'initialize').length, 2, 'a second program');
          assert.ok(
            methods.lastIndexOf('initialize') < methods.indexOf('turn/start'),
            'the message went to the program started after the Log in',
          );
          assert.equal(methods.filter((m) => m === 'turn/start').length, 1, 'handed over once');
          assert.ok(methods.includes('thread/resume'), 'the chat was reopened there');
          stop.abort();
          await Promise.race([sending, new Promise((r) => setTimeout(r, 500))]);
        } finally {
          await connector.closeAllProcesses();
        }
      });
    } finally {
      ws.cleanup();
    }
  });
});
