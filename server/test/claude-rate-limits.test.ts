// The owner's M3 test (2026-12-19): a reply said "Limit reached · resets at 03:00 PM" at 3:52 PM while the plan was at
// 43% (5 hours) and 38% (weekly), and the Usage Panel showed no limits at all. Claude Code's "close to a limit" news was
// shown as a reached limit, its "fine" news was dropped, the reset day was left out, and its limits never reached the
// Usage Panel. Each test failed on master 65a328d.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import type { Session, Turn } from '@sink/shared';
import { createClaudeConnector } from '../src/connectors/claude.js';
import type { HarnessSignIn, HarnessSignInAccount } from '../src/connectors/types.js';
import { readClaudeRateLimit } from '../src/connectors/claude/rate-limits.js';
import { SessionManager } from '../src/session-manager.js';
import {
  aggregateHarnessUsage,
  limitsAccountOf,
  PlanLimitsAsker,
  ReportedLimits,
} from '../src/usage.js';
import { fakeClaudeSdkEntry, writeFakeClaudeSdk } from './fake-harnesses.js';
import {
  createTestSessionManager,
  createTestWorkspace,
  defaultLiteLLMRuntime,
  type TestWorkspace,
  useTestProviders,
} from './test-helpers.js';

const now = Math.floor(Date.now() / 1000);
const HOUR = 3600;
/** What Claude Code 2.1.353 sends at 43% of the 5 hours and 38% of the week, warning about the week. */
const weeklyWarning = {
  status: 'allowed_warning',
  resetsAt: now + 3 * 24 * HOUR,
  rateLimitType: 'seven_day',
  utilization: 0.38,
  unifiedWindows: {
    five_hour: { utilization: 0.43, resetsAt: now + 2 * HOUR },
    seven_day: { utilization: 0.38, resetsAt: now + 3 * 24 * HOUR },
  },
};

describe("Reading Claude Code's limit news", () => {
  it('close to a limit is a warning with its name and use, not a reached limit', () => {
    const news = readClaudeRateLimit(weeklyWarning, now * 1000);
    assert.ok(news.turn && news.turn !== 'clear');
    assert.equal(news.turn.warning, true);
    assert.equal(news.turn.limitName, 'weekly limit');
    assert.equal(Math.round(news.turn.percent ?? 0), 38);
    assert.deepEqual(
      news.limits.map((l) => [l.label, Math.round(l.percent)]),
      [
        ['5-hour limit', 43],
        ['Weekly limit', 38],
      ],
    );
  });

  it('"fine" clears, and a refusal whose reset has passed is still a refusal, with no time to wait for', () => {
    assert.equal(readClaudeRateLimit({ status: 'allowed' }, now * 1000).turn, 'clear');
    const stale = readClaudeRateLimit(
      {
        status: 'rejected',
        resetsAt: now - 52 * 60,
        rateLimitType: 'five_hour',
        unifiedWindows: { five_hour: { utilization: 1, resetsAt: now - 52 * 60 } },
      },
      now * 1000,
    );
    // GPT re-check 3, medium 1: Claude Code refused just now, so the refusal stands; only its old time is dropped.
    assert.ok(stale.turn && stale.turn !== 'clear');
    assert.equal(stale.turn.resetsAt, null);
    assert.equal(stale.turn.planLimit, true);
    assert.deepEqual(stale.limits, []);
    const reached = readClaudeRateLimit(
      { status: 'rejected', resetsAt: now + HOUR, rateLimitType: 'five_hour' },
      now * 1000,
    );
    assert.ok(reached.turn && reached.turn !== 'clear');
    assert.equal(reached.turn.warning, undefined);
  });
});

interface SendOptions {
  /** How the turn ends (default: a plain success). */
  end?: unknown;
  /** Done while the turn runs (the script should wait for it). */
  whileRunning?: () => Promise<unknown>;
}

const opened: Array<{ closeAllProcesses: () => Promise<void> }> = [];
after(async () => {
  for (const c of opened) await c.closeAllProcesses().catch(() => undefined);
});

async function withChat(
  run: (
    ws: TestWorkspace,
    send: (script: unknown[], options?: SendOptions) => Promise<Turn>,
    mgr: SessionManager,
    sessionId: string,
  ) => Promise<void>,
): Promise<void> {
  const ws = createTestWorkspace();
  try {
    useTestProviders(ws);
    const fake = writeFakeClaudeSdk(ws);
    const claude = createClaudeConnector({
      dataDir: ws.dataDir,
      harnessesDir: ws.harnessesDir,
      litellm: () => defaultLiteLLMRuntime(),
      sdkEntryForTests: fakeClaudeSdkEntry(ws),
    } as Parameters<typeof createClaudeConnector>[0]);
    opened.push(claude);
    const mgr = createTestSessionManager(ws, { claude });
    const project = await ws.store.createNewProject('limits');
    const stamp = new Date().toISOString();
    const session = ws.store.upsertSession({
      id: crypto.randomUUID(),
      projectId: project.id,
      harnessId: 'claude',
      title: 'Limits',
      customLabel: null,
      model: 'sink-box-1/qwen',
      effort: null,
      approvalMode: 'auto',
      externalSessionId: null,
      activeTurnId: null,
      createdAt: stamp,
      updatedAt: stamp,
      lastActivityAt: stamp,
      signs: { working: false, needsAttention: false, failed: false, newMessages: false },
    } as unknown as Session);
    const send = async (script: unknown[], options: SendOptions = {}): Promise<Turn> => {
      const before = ws.store.getSessionTurns(session.id).length;
      fake.script = [
        ...script,
        options.end ?? {
          type: 'result',
          subtype: 'success',
          is_error: false,
          result: 'ok',
          usage: {},
        },
      ];
      await mgr.sendTurn(session.id, { text: 'hello', attachments: [] });
      await options.whileRunning?.();
      const until = Date.now() + 5000;
      for (;;) {
        const turns = ws.store.getSessionTurns(session.id);
        const last = turns.at(-1);
        if (
          turns.length > before &&
          last &&
          last.status !== 'running' &&
          last.status !== 'starting'
        )
          return last;
        if (Date.now() > until) throw new Error('the turn never finished');
        await new Promise((r) => setTimeout(r, 20));
      }
    };
    await run(ws, send, mgr, session.id);
  } finally {
    ws.cleanup();
  }
}

describe('A chat with limit news', () => {
  it('a weekly warning leaves the turn finished, says it is a warning, and fills the Usage Panel', () =>
    withChat(async (ws, send, mgr) => {
      const turn = await send([{ type: 'rate_limit_event', rate_limit_info: weeklyWarning }]);
      assert.equal(turn.status, 'completed');
      assert.equal(turn.rateLimit?.warning, true);
      assert.equal(turn.rateLimit?.limitName, 'weekly limit');
      const status = {
        ...mgr.getHarnessStatuses().find((h) => h.id === 'claude')!,
        installed: true,
      };
      const [card] = aggregateHarnessUsage([status], [], mgr.reportedLimits);
      assert.deepEqual(
        card.limits.map((l) => [l.label, Math.round(l.percent)]),
        [
          ['5-hour limit', 43],
          ['Weekly limit', 38],
        ],
      );
      assert.ok(card.reportedAt);
      // Kept in Sink's data folder: still there after a restart.
      assert.equal(new ReportedLimits(ws.dataDir).current('claude')?.limits.length, 2);
    }));

  it('a later "fine" in the same turn takes the warning away', () =>
    withChat(async (_ws, send) => {
      const turn = await send([
        { type: 'rate_limit_event', rate_limit_info: weeklyWarning },
        { type: 'rate_limit_event', rate_limit_info: { status: 'allowed' } },
      ]);
      assert.equal(turn.status, 'completed');
      assert.equal(turn.rateLimit ?? null, null);
    }));

  it('a refusal whose reset has already passed shows "limit reached" with no time', () =>
    withChat(async (_ws, send) => {
      const turn = await send([
        {
          type: 'rate_limit_event',
          rate_limit_info: {
            status: 'rejected',
            resetsAt: now - 52 * 60,
            rateLimitType: 'five_hour',
          },
        },
      ]);
      assert.equal(turn.rateLimit?.resetsAt ?? null, null);
      assert.equal(turn.rateLimit?.warning, undefined);
      assert.ok(turn.rateLimit);
    }));
});

// GPT's review of Stop and M3 (docs/WORK/REVIEW-M3.md, findings 8, 9 and 16). Each test below failed on d6928a5, but
// "a plain refused reply with no refusal on record", which guards that a reset already past is never given.
// Claude Code's own definition of its news (2.1.353): the top-level status says whether requests are refused now, and
// describes the limit that holds them; every window is in every event. So the newest event is the whole picture.

/** A refusal of the week, as Claude Code sends it before the refused reply. */
const weekRefused = (resetsIn = 10_000) => ({
  type: 'rate_limit_event',
  rate_limit_info: {
    status: 'rejected',
    resetsAt: Math.floor(Date.now() / 1000) + resetsIn,
    rateLimitType: 'seven_day',
    utilization: 1,
    unifiedWindows: {
      five_hour: { utilization: 0.2, resetsAt: Math.floor(Date.now() / 1000) + 200 },
      seven_day: { utilization: 1, resetsAt: Math.floor(Date.now() / 1000) + resetsIn },
    },
  },
});
/** Claude Code's own reply when the API refused: an assistant message marked `rate_limit`, with no reset in it. */
const refusedReply = {
  type: 'assistant',
  parent_tool_use_id: null,
  error: 'rate_limit',
  message: {
    id: 'refused',
    role: 'assistant',
    content: [{ type: 'text', text: "You've hit your limit" }],
  },
};
const refusedEnd = {
  type: 'result',
  subtype: 'success',
  is_error: true,
  result: "You've hit your limit",
  usage: {},
};

describe("GPT's fourth re-check, high 3: how the reply ends is what holds the chat", () => {
  it('a refusal said during a reply that went through holds nothing', () =>
    withChat(async (ws, send, _mgr, sessionId) => {
      const turn = await send([weekRefused(2 * 24 * 3600), ok]);
      assert.equal(turn.status, 'completed');
      assert.equal(ws.store.getSession(sessionId)?.limitHold ?? null, null);
    }));

  it('a reply that ends refused holds the chat until the reset it gave; the next one that went through frees it', () =>
    withChat(async (ws, send, _mgr, sessionId) => {
      const refused = await send([weekRefused(2 * 24 * 3600), refusedReply, refusedEnd]);
      assert.equal(refused.status, 'rate_limited');
      assert.ok(ws.store.getSession(sessionId)?.limitHold?.until);
      const fine = await send([ok]);
      assert.equal(fine.status, 'completed');
      assert.equal(ws.store.getSession(sessionId)?.limitHold ?? null, null);
    }));
});

describe('One limit state, from the newest news (finding 9)', () => {
  it("Claude Code's plain refused reply keeps the refusal's exact reset", () =>
    withChat(async (_ws, send) => {
      const turn = await send([weekRefused(), refusedReply], { end: refusedEnd });
      assert.equal(turn.status, 'rate_limited');
      assert.equal(turn.rateLimit?.limitName, 'weekly limit');
      assert.ok(turn.rateLimit?.resetsAt, 'the reset time stays');
    }));

  it('a refusal said in an earlier turn still gives the reset when the next turn is refused', () =>
    withChat(async (_ws, send) => {
      const first = await send([weekRefused(), refusedReply], { end: refusedEnd });
      // Nothing changed, so Claude Code sends no new news: only its plain refused reply.
      const second = await send([refusedReply], { end: refusedEnd });
      assert.equal(second.status, 'rate_limited');
      assert.ok(first.rateLimit?.resetsAt);
      assert.equal(second.rateLimit?.resetsAt, first.rateLimit.resetsAt);
    }));

  it('news that requests go through again ends the refusal: the warning is what shows, and nothing says refused', () =>
    withChat(async (_ws, send) => {
      const warning = {
        type: 'rate_limit_event',
        rate_limit_info: {
          status: 'allowed_warning',
          resetsAt: Math.floor(Date.now() / 1000) + 200,
          rateLimitType: 'five_hour',
          utilization: 0.9,
        },
      };
      const turn = await send([weekRefused(), warning], {
        end: { ...refusedEnd, result: 'API Error: 500' },
      });
      assert.equal(turn.status, 'failed', 'an error after "requests go through" is not a limit');
      assert.equal(turn.rateLimit?.warning, true);
    }));

  it('a plain refused reply with no refusal on record says only that a limit was reached', () =>
    withChat(async (_ws, send) => {
      const stale = {
        type: 'rate_limit_event',
        rate_limit_info: {
          status: 'rejected',
          resetsAt: Math.floor(Date.now() / 1000) - 60,
          rateLimitType: 'seven_day',
        },
      };
      const turn = await send([stale, refusedReply], { end: refusedEnd });
      assert.equal(turn.status, 'rate_limited');
      assert.equal(turn.rateLimit?.resetsAt ?? null, null, 'a reset already past is not given');
    }));
});

describe('Queued messages wait for the reset, however far, across restarts (finding 8)', () => {
  const queueWhileRunning = (mgr: SessionManager, sessionId: string) => () =>
    mgr.sendTurn(sessionId, { text: 'queued one', attachments: [], mode: 'queue' });

  it('a weekly reset two days away still sends the queue then', () =>
    withChat(async (_ws, send, mgr, sessionId) => {
      const turn = await send([{ wait: 300 }, weekRefused(48 * 3600), refusedReply], {
        end: refusedEnd,
        whileRunning: queueWhileRunning(mgr, sessionId),
      });
      assert.equal(turn.status, 'rate_limited');
      assert.ok(mgr.rateLimitTimers.has(sessionId), 'the wait is set');
    }));

  it('a reset a month away waits, instead of sending at once', () =>
    withChat(async (ws, send, mgr, sessionId) => {
      await send([{ wait: 300 }, weekRefused(30 * 24 * 3600), refusedReply], {
        end: refusedEnd,
        whileRunning: queueWhileRunning(mgr, sessionId),
      });
      assert.ok(mgr.rateLimitTimers.has(sessionId));
      await new Promise((r) => setTimeout(r, 300));
      assert.equal(ws.store.getSession(sessionId)?.queuedMessages.length, 1, 'still queued');
    }));

  it('after a restart, the wait is set again; a reset that passed while Sink was off sends the queue', () =>
    withChat(async (ws, send, mgr, sessionId) => {
      await send([{ wait: 300 }, weekRefused(2), refusedReply], {
        end: refusedEnd,
        whileRunning: queueWhileRunning(mgr, sessionId),
      });
      assert.ok(mgr.rateLimitTimers.has(sessionId));
      mgr.stopIdleReaper(); // Sink stops: its timers go
      assert.equal(mgr.rateLimitTimers.size, 0);
      await new Promise((r) => setTimeout(r, 2_500));
      // Sink starts again on the same data, after the reset.
      const before = ws.store.getSessionTurns(sessionId).length;
      mgr.resumeQueueWaits();
      const until = Date.now() + 5_000;
      while (ws.store.getSessionTurns(sessionId).length === before) {
        if (Date.now() > until) assert.fail('the queued message was never sent');
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.equal(ws.store.getSession(sessionId)?.queuedMessages.length, 0);
    }));

  it('a message queued after the refused turn ended waits for the reset too', () =>
    withChat(async (_ws, send, mgr, sessionId) => {
      await send([weekRefused(48 * 3600), refusedReply], { end: refusedEnd });
      assert.equal(mgr.rateLimitTimers.has(sessionId), false, 'nothing to send yet');
      await mgr.addQueuedMessage(sessionId, 'later one');
      assert.ok(mgr.rateLimitTimers.has(sessionId));
    }));
});

describe("The Usage Panel shows the signed-in account's limits only (finding 16)", () => {
  const bar = (id: string, percent: number) => ({
    id,
    label: id === 'five_hour' ? '5-hour limit' : 'Weekly limit',
    percent,
    resetsAt: null,
  });

  it("another account starts empty: the last account's weekly bar goes", () => {
    const ws = createTestWorkspace();
    try {
      const reported = new ReportedLimits(ws.dataDir);
      reported.setAccount('claude', 'account-a');
      reported.record('claude', [bar('five_hour', 10), bar('seven_day', 70)]);
      reported.setAccount('claude', 'account-b');
      reported.record('claude', [bar('five_hour', 5)]);
      assert.deepEqual(
        reported.current('claude')?.limits.map((l) => l.id),
        ['five_hour'],
      );
      // The same account after a restart keeps its bars.
      const again = new ReportedLimits(ws.dataDir);
      again.setAccount('claude', 'account-b');
      assert.equal(again.current('claude')?.limits[0].percent, 5);
    } finally {
      ws.cleanup();
    }
  });

  it('news from a turn that began on the last account is not kept', () =>
    withChat(async (_ws, send, mgr) => {
      mgr.reportedLimits.setAccount('claude', 'account-a');
      await send([{ wait: 300 }, { type: 'rate_limit_event', rate_limit_info: weeklyWarning }], {
        whileRunning: async () => mgr.reportedLimits.setAccount('claude', 'account-b'),
      });
      assert.equal(mgr.reportedLimits.current('claude'), null);
    }));

  it('signing in as someone else empties the Usage Panel; the same account again keeps it', async () => {
    const ws = createTestWorkspace();
    try {
      const sm = createTestSessionManager(ws);
      let account: HarnessSignInAccount = {
        signedIn: true,
        account: 'a@example.com · max',
        identity: 'a@example.com',
      };
      (sm.connectors.claude as { signIn?: HarnessSignIn }).signIn = {
        howTo: 'Fake',
        read: async () => ({ ...account }),
        start: () => Promise.reject(new Error('not in this test')),
        logOut: async () => undefined,
      } as unknown as HarnessSignIn;
      await sm.refreshHarnessStatuses(false);
      sm.reportedLimits.record('claude', [bar('seven_day', 70)]);
      await sm.refreshHarnessStatuses(false);
      assert.equal(sm.reportedLimits.current('claude')?.limits[0].percent, 70, 'same account');
      account = { signedIn: true, account: 'b@example.com · pro', identity: 'b@example.com' };
      await sm.refreshHarnessStatuses(false);
      assert.equal(sm.reportedLimits.current('claude'), null, 'another account');
      // The file never holds the address.
      assert.doesNotMatch(
        fs.readFileSync(path.join(ws.dataDir, 'usage-limits.json'), 'utf8'),
        /example\.com/,
      );
      await sm.signIns.closeAll();
    } finally {
      ws.cleanup();
    }
  });

  it('an answer to "where do the limits stand?" that comes after another sign-in is not kept', async () => {
    const ws = createTestWorkspace();
    try {
      const reported = new ReportedLimits(ws.dataDir);
      reported.setAccount('claude', 'account-a');
      let answer!: () => void;
      const asker = new PlanLimitsAsker(
        () => [
          [
            'claude',
            {
              readPlanLimits: () =>
                new Promise((resolve) => {
                  answer = () => resolve({ limits: [bar('seven_day', 70)] });
                }),
            },
          ],
        ],
        reported,
      );
      const asked = asker.ask();
      reported.setAccount('claude', 'account-b');
      answer();
      await asked;
      assert.equal(reported.current('claude'), null);
    } finally {
      ws.cleanup();
    }
  });

  it('each limit keeps its own time: an older report replaces only what is older than it', () => {
    const ws = createTestWorkspace();
    try {
      const reported = new ReportedLimits(ws.dataDir);
      const t = Date.now();
      reported.record('claude', [bar('seven_day', 30)], t - 3_000);
      reported.record('claude', [bar('five_hour', 50)], t - 1_000);
      reported.record('claude', [bar('five_hour', 40), bar('seven_day', 31)], t - 2_000);
      const limits = reported.current('claude')?.limits ?? [];
      assert.equal(limits.find((l) => l.id === 'five_hour')?.percent, 50, 'newer one kept');
      assert.equal(limits.find((l) => l.id === 'seven_day')?.percent, 31, 'older one replaced');
      assert.equal(reported.current('claude')?.reportedAt, new Date(t - 1_000).toISOString());
    } finally {
      ws.cleanup();
    }
  });
});

// GPT's re-check of Stop and M3 (docs/WORK/REVIEW-M3-RECHECK.md, the High and two Medium findings about limits). Each
// test below failed on master 20fa321.
const ok = { type: 'result', subtype: 'success', is_error: false, result: 'ok', usage: {} };
const allowed = { type: 'rate_limit_event', rate_limit_info: { status: 'allowed' } };
const until = async (check: () => boolean, what: string, ms = 5_000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
};
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("Claude Code's limit news between turns counts (GPT's re-check)", () => {
  it("GPT's case: a refusal said between turns gives its reset to the next refused reply", () =>
    withChat(async (_ws, send) => {
      const news = weekRefused(2 * 24 * 3600);
      await send([ok, { wait: 100 }], { end: news });
      await pause(300);
      const second = await send([refusedReply], { end: refusedEnd });
      assert.equal(second.status, 'rate_limited');
      assert.equal(
        second.rateLimit?.resetsAt,
        new Date(news.rate_limit_info.resetsAt * 1000).toISOString(),
      );
    }));

  it('"fine" between turns ends the refusal: a later plain refusal gives no old weekly time', () =>
    withChat(async (_ws, send) => {
      await send([weekRefused(2 * 24 * 3600), refusedReply, refusedEnd, { wait: 100 }], {
        end: allowed,
      });
      await pause(300);
      const second = await send([refusedReply], { end: refusedEnd });
      assert.equal(second.status, 'rate_limited');
      assert.equal(second.rateLimit?.resetsAt ?? null, null);
    }));

  // Changed with GPT's fourth M3 re-check (high 2, owner's OK 2026-12-20): news between replies is for the Usage Panel
  // only. It used to send the waiting queue at once; now the queue keeps waiting for the refusal's own reset, and the
  // owner's Send or Steer still sends now.
  it('"fine" between turns leaves a queue waiting for the refusal\'s reset (Usage news only)', () =>
    withChat(async (ws, send, mgr, sessionId) => {
      await send(
        [{ wait: 300 }, weekRefused(2 * 24 * 3600), refusedReply, refusedEnd, { wait: 600 }],
        {
          // Claude Code's next news says requests go through (extra usage bought, an early reset).
          end: allowed,
          whileRunning: () =>
            mgr.sendTurn(sessionId, { text: 'queued', attachments: [], mode: 'queue' }),
        },
      );
      assert.ok(mgr.rateLimitTimers.has(sessionId), 'the queue waits two days');
      await pause(500);
      assert.equal(ws.store.getSessionTurns(sessionId).length, 1);
      assert.equal(ws.store.getSession(sessionId)?.queuedMessages.length, 1);
      assert.ok(mgr.rateLimitTimers.has(sessionId), 'still waits for the reset');
      assert.ok(ws.store.getSession(sessionId)?.limitHold?.until);
    }));

  it('"fine" between turns leaves the queue of a failed turn where it is', () =>
    withChat(async (ws, send, mgr, sessionId) => {
      const failedEnd = { ...refusedEnd, result: 'API Error: 500' };
      const turn = await send([{ wait: 300 }, failedEnd, { wait: 400 }], {
        end: allowed,
        whileRunning: () =>
          mgr.sendTurn(sessionId, { text: 'queued', attachments: [], mode: 'queue' }),
      });
      assert.equal(turn.status, 'failed');
      await pause(700);
      // A failed turn's queue stays until the user sends it (CHAT.md "Queue").
      assert.equal(ws.store.getSession(sessionId)?.queuedMessages.length, 1);
      assert.equal(ws.store.getSessionTurns(sessionId).length, 1);
    }));

  it('news between turns fills the Usage Panel, unless its program is on the last sign-in', () =>
    withChat(async (_ws, send, mgr) => {
      await send([ok, { wait: 200 }], {
        end: { type: 'rate_limit_event', rate_limit_info: weeklyWarning },
      });
      await until(() => mgr.reportedLimits.current('claude') !== null, 'the bars');
      assert.equal(mgr.reportedLimits.current('claude')?.limits.length, 2);

      await send([ok, { wait: 200 }], {
        end: { type: 'rate_limit_event', rate_limit_info: weeklyWarning },
      });
      // Signed in as someone else before the news comes: it is the last account's.
      mgr.connectors.claude?.retireProcesses?.('login');
      mgr.reportedLimits.setAccount('claude', 'account-b');
      await pause(500);
      assert.equal(mgr.reportedLimits.current('claude'), null);
    }));
});

describe("A new message can be queued at a limit, also when nothing works (GPT's re-check)", () => {
  it('"Queue" after the refused turn ended waits for the reset; "Send" still sends now', () =>
    withChat(async (ws, send, mgr, sessionId) => {
      const refused = await send([weekRefused(2 * 24 * 3600), refusedReply], { end: refusedEnd });
      assert.equal(refused.status, 'rate_limited');
      assert.equal(mgr.activeTurns.has(sessionId), false, 'nothing works');
      const res = await mgr.sendTurn(sessionId, { text: 'later', attachments: [], mode: 'queue' });
      assert.ok(res.queued, 'queued, not sent');
      assert.equal(ws.store.getSessionTurns(sessionId).length, 1);
      assert.ok(mgr.rateLimitTimers.has(sessionId), 'it waits for the reset');
      // The user's deliberate Send (or Steer on the queued one) still goes now.
      const now = await send([refusedReply], { end: refusedEnd });
      assert.equal(now.status, 'rate_limited');
      assert.equal(ws.store.getSessionTurns(sessionId).length, 2);
    }));
});

describe("The Usage Panel keeps news only from the sign-in its work began on (GPT's re-check)", () => {
  const bar = (percent: number) => [
    { id: 'seven_day', label: 'Weekly limit', percent, resetsAt: null },
  ];

  it("GPT's case: an answer asked for before the account was known is not B's", async () => {
    const ws = createTestWorkspace();
    try {
      const reported = new ReportedLimits(ws.dataDir);
      let answer!: () => void;
      const asker = new PlanLimitsAsker(
        () => [
          [
            'claude',
            {
              readPlanLimits: () =>
                new Promise((resolve) => (answer = () => resolve({ limits: bar(92) }))),
            },
          ],
        ],
        reported,
      );
      const asked = asker.ask();
      reported.setAccount('claude', 'account-b');
      answer();
      await asked;
      assert.equal(reported.current('claude'), null);
      // Asked again now, it is B's.
      const again = asker.ask();
      answer();
      await again;
      assert.equal(reported.current('claude')?.limits[0].percent, 92);
    } finally {
      ws.cleanup();
    }
  });

  it('a sign-in that names only its plan is never taken for the same account again', () => {
    const planOnly = { signedIn: true, account: 'Pro' };
    assert.notEqual(limitsAccountOf(planOnly), limitsAccountOf(planOnly));
    const named = { signedIn: true, account: 'a@example.com · pro', identity: 'a@example.com' };
    assert.equal(limitsAccountOf(named), limitsAccountOf(named));
    assert.notEqual(
      limitsAccountOf(named),
      limitsAccountOf({ ...named, account: 'a@example.com · max' }),
      'another plan, other limits',
    );
    assert.equal(limitsAccountOf({ signedIn: false }), null);

    const ws = createTestWorkspace();
    try {
      const reported = new ReportedLimits(ws.dataDir);
      reported.setAccount('claude', limitsAccountOf(planOnly));
      reported.record('claude', bar(70));
      // After a restart Sink can't tell whether it is the same person: it starts empty.
      const restarted = new ReportedLimits(ws.dataDir);
      restarted.setAccount('claude', limitsAccountOf(planOnly));
      assert.equal(restarted.current('claude'), null);
      // A named account is kept across a restart.
      restarted.setAccount('claude', limitsAccountOf(named));
      restarted.record('claude', bar(40));
      const again = new ReportedLimits(ws.dataDir);
      again.setAccount('claude', limitsAccountOf(named));
      assert.equal(again.current('claude')?.limits[0].percent, 40);
    } finally {
      ws.cleanup();
    }
  });
});
