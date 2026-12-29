// GPT's second M3 re-check (docs/WORK/REVIEW-M3-RECHECK2.md): a second Log in to an account that looks the same as the
// first (the same plan, no address) kept the first one's Usage, because Sink only noticed a change of login when the
// harness's answer about the account changed; and a Claude program that no longer holds a chat could still release
// its queue. Now the Log in itself is the change of login, and only a program on the current login that holds the
// chat now speaks for it.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ProgramNews } from '../src/connectors/types.js';
import type { HarnessSignIn, StartedHarnessSignIn } from '../src/connectors/types.js';
import type { ClaudeRuntime } from '../src/connectors/claude/runtime.js';
import type { SessionProcess } from '../src/connectors/claude/types.js';
import { createClaudeSdkMessages } from '../src/connectors/claude/sdk-messages.js';
import { runSignInAction } from '../src/sessions/sign-ins.js';
import { PlanLimitsAsker } from '../src/usage.js';
import { createTestSessionManager, createTestWorkspace } from './test-helpers.js';

const bar = (percent: number) => [
  { id: 'seven_day', label: 'Weekly limit', percent, resetsAt: null },
];

async function waitFor(check: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** A sign-in whose every Log in works when `finish` is called, and that names only its plan, never who it is. */
function planOnlySignIn(answers: { read: () => Promise<unknown> }) {
  let finish: (() => void) | null = null;
  const signIn = {
    howTo: 'Fake',
    read: answers.read,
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
  return { signIn, finish: () => finish?.() };
}

describe("A Log in is a new login, even to an account that looks the same (GPT's second M3 re-check)", () => {
  it("GPT's case: Refresh's late answer from the first login is not the second's", async () => {
    const ws = createTestWorkspace();
    try {
      const sm = createTestSessionManager(ws);
      const retired: string[] = [];
      const connector = sm.connectors.claude as {
        signIn?: HarnessSignIn;
        retireProcesses?: (reason?: string) => void;
      };
      connector.retireProcesses = (reason) => retired.push(reason ?? '');
      const fake = planOnlySignIn({ read: async () => ({ signedIn: true, account: 'Pro' }) });
      connector.signIn = fake.signIn;
      await sm.refreshHarnessStatuses(false);
      const first = sm.reportedLimits.generation('claude');

      // Refresh asks the running chat of the first login...
      let answer!: () => void;
      const asker = new PlanLimitsAsker(
        () => [
          [
            'claude',
            {
              readPlanLimits: () =>
                new Promise((resolve) => (answer = () => resolve({ limits: bar(72) }))),
            },
          ],
        ],
        sm.reportedLimits,
      );
      const asked = asker.ask();

      // ...then a second Log in, without a Log out first, answering exactly as the first.
      retired.length = 0;
      await runSignInAction(sm, 'claude', { kind: 'start' });
      fake.finish();
      await waitFor(() => sm.signIns.status('claude', fake.signIn).message === 'Signed in.');
      assert.ok(sm.reportedLimits.generation('claude') > first, 'a new generation');
      assert.deepEqual(retired, ['login'], "the first login's programs are retired, once");

      answer();
      await asked;
      assert.equal(sm.reportedLimits.current('claude'), null, "the first login's 72% is not kept");
      await sm.signIns.closeAll();
    } finally {
      ws.cleanup();
    }
  });

  it("a Log in the harness can't confirm keeps nothing of the last account, even a named one", async () => {
    const ws = createTestWorkspace();
    try {
      const sm = createTestSessionManager(ws);
      let fail = false;
      const fake = planOnlySignIn({
        read: async () => {
          if (fail) throw new Error('no answer');
          return { signedIn: true, account: 'a@example.com · max', identity: 'a@example.com' };
        },
      });
      (sm.connectors.claude as { signIn?: HarnessSignIn }).signIn = fake.signIn;
      await sm.refreshHarnessStatuses(false);
      sm.reportedLimits.record('claude', bar(40));
      fail = true;
      await runSignInAction(sm, 'claude', { kind: 'start' });
      fake.finish();
      await waitFor(() => sm.signIns.status('claude', fake.signIn).message === 'Signed in.');
      assert.equal(sm.reportedLimits.current('claude'), null);
      await sm.signIns.closeAll();
    } finally {
      ws.cleanup();
    }
  });

  it('the same named account signed in again keeps its limits (they are that account’s)', async () => {
    const ws = createTestWorkspace();
    try {
      const sm = createTestSessionManager(ws);
      const fake = planOnlySignIn({
        read: async () => ({
          signedIn: true,
          account: 'a@example.com · max',
          identity: 'a@example.com',
        }),
      });
      (sm.connectors.claude as { signIn?: HarnessSignIn }).signIn = fake.signIn;
      await sm.refreshHarnessStatuses(false);
      sm.reportedLimits.record('claude', bar(40));
      await runSignInAction(sm, 'claude', { kind: 'start' });
      fake.finish();
      await waitFor(() => sm.signIns.status('claude', fake.signIn).message === 'Signed in.');
      assert.equal(sm.reportedLimits.current('claude')?.limits[0].percent, 40);
      await sm.signIns.closeAll();
    } finally {
      ws.cleanup();
    }
  });
});

describe('Only the program that holds a chat now, on the current login, speaks for it', () => {
  const allowed = {
    type: 'rate_limit_event',
    rate_limit_info: { status: 'allowed', rateLimitType: 'seven_day' },
  };
  const weekly = {
    type: 'rate_limit_event',
    rate_limit_info: {
      status: 'allowed_warning',
      rateLimitType: 'seven_day',
      utilization: 0.5,
      resetsAt: Math.floor(Date.now() / 1000) + 3600,
    },
  };

  function setUp() {
    const heard: ProgramNews[] = [];
    const claude = {
      signIn: 0,
      processesBySession: new Map<string, SessionProcess>(),
      programNews: (news: ProgramNews) => heard.push(news),
      trackBackgroundTasks: () => undefined,
    } as unknown as ClaudeRuntime;
    const proc = (fields: Partial<SessionProcess> = {}) =>
      ({
        sessionId: 's',
        closed: false,
        retired: false,
        signIn: claude.signIn,
        activeTurn: null,
        limitRefusal: null,
        lastActivityAt: '',
        ...fields,
      }) as unknown as SessionProcess;
    const messages = createClaudeSdkMessages(claude);
    return { heard, claude, proc, say: messages.handleSdkMessage };
  }

  it('a program that no longer holds the chat (replaced after an update) releases nothing', async () => {
    const { heard, claude, proc, say } = setUp();
    const old = proc({ retired: true });
    claude.processesBySession.set('s', proc());
    await say(old, allowed);
    assert.deepEqual(heard, []);
  });

  it('a program retired for an update that still holds the chat speaks for it: same login, same chat', async () => {
    const { heard, claude, proc, say } = setUp();
    const holder = proc({ retired: true });
    claude.processesBySession.set('s', holder);
    await say(holder, allowed);
    assert.equal(heard.length, 1);
    const [news] = heard;
    assert.ok(news.type === 'limit_news' && news.sessionId === 's' && news.rateLimit === null);
  });

  it('a program started before another login says nothing, its limits included', async () => {
    const { heard, claude, proc, say } = setUp();
    const holder = proc();
    claude.processesBySession.set('s', holder);
    claude.signIn += 1;
    await say(holder, weekly);
    await say(holder, allowed);
    assert.deepEqual(heard, []);
  });
});

describe("One login number and one account for everything (GPT's third M3 re-check)", () => {
  it("GPT's case: a new login the harness can't confirm doesn't keep the old address on the card or in Usage", async () => {
    const ws = createTestWorkspace();
    try {
      const sm = createTestSessionManager(ws);
      let fail = false;
      const fake = planOnlySignIn({
        read: async () => {
          if (fail) throw new Error('no answer');
          return {
            signedIn: true,
            account: 'first@example.com · Pro',
            identity: 'first@example.com',
          };
        },
      });
      const connector = sm.connectors.claude as {
        signIn?: HarnessSignIn;
        retireProcesses?: (reason?: string, login?: number) => void;
      };
      const logins: Array<number | undefined> = [];
      connector.retireProcesses = (_reason, login) => logins.push(login);
      connector.signIn = fake.signIn;
      await sm.refreshHarnessStatuses(false);
      assert.equal(sm.signIns.status('claude', fake.signIn).account, 'first@example.com · Pro');
      fail = true;
      await runSignInAction(sm, 'claude', { kind: 'start' });
      fake.finish();
      await waitFor(() => sm.signIns.status('claude', fake.signIn).message === 'Signed in.');
      const card = sm.signIns.status('claude', fake.signIn);
      assert.equal(card.signedIn, true);
      assert.equal(card.account, undefined, 'the first address is gone from the card');
      assert.deepEqual(
        sm.signIns.account('claude'),
        { signedIn: true },
        'the Usage Panel reads the same',
      );
      // The programs got the sign-in's own login number.
      assert.equal(logins.at(-1), sm.signIns.login('claude'));
      assert.ok(logins.length >= 1 && sm.signIns.login('claude') > 0);
      await sm.signIns.closeAll();
    } finally {
      ws.cleanup();
    }
  });
});
