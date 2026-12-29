// The owner's VPS test (2026-12-19): after Sink started, its Usage Panel kept the 5-hour and weekly numbers of its first
// Claude reply, while the Claude app showed both going up. Sink only heard the plan's limits as news inside its own
// chats' replies, so use made elsewhere on the same account (the Claude app) never showed. Now opening the Usage Panel or
// pressing its Refresh asks a Claude Code chat that is already running (never on a timer), and never starts one. The chat
// tests failed on master 526902a.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, describe, it } from 'node:test';
import type { Session, Turn } from '@sink/shared';
import { createClaudeConnector } from '../src/connectors/claude.js';
import { readClaudePlanUsage } from '../src/connectors/claude/rate-limits.js';
import type { SessionManager } from '../src/session-manager.js';
import { aggregateHarnessUsage, PlanLimitsAsker, ReportedLimits } from '../src/usage.js';
import { fakeClaudeSdkEntry, writeFakeClaudeSdk, type FakeClaudeState } from './fake-harnesses.js';
import {
  createTestSessionManager,
  createTestWorkspace,
  defaultLiteLLMRuntime,
  testProvider,
  type TestWorkspace,
  useTestProviders,
} from './test-helpers.js';

const now = Math.floor(Date.now() / 1000);
const HOUR = 3600;
const fiveHourReset = new Date((now + 2 * HOUR) * 1000).toISOString();
const weekReset = new Date((now + 3 * 24 * HOUR) * 1000).toISOString();

/** Claude Code's `/usage` answer on a plan: each window's use in percent, its reset as a date (SDK 0.3.334). */
const planAnswer = (fiveHour: number, week: number) => ({
  session: { total_cost_usd: 0 },
  subscription_type: 'max',
  rate_limits_available: true,
  rate_limits: {
    five_hour: { utilization: fiveHour, resets_at: fiveHourReset },
    seven_day: { utilization: week, resets_at: weekReset },
    seven_day_opus: null,
  },
  behaviors: null,
});

/** The news Claude Code sends inside a reply: each window's use as a share (0 to 1), its reset in seconds. */
const replyNews = (fiveHour: number, week: number) => ({
  type: 'rate_limit_event',
  rate_limit_info: {
    status: 'allowed',
    resetsAt: now + 2 * HOUR,
    rateLimitType: 'five_hour',
    unifiedWindows: {
      five_hour: { utilization: fiveHour, resetsAt: now + 2 * HOUR },
      seven_day: { utilization: week, resetsAt: now + 3 * 24 * HOUR },
    },
  },
});

describe("Reading Claude Code's /usage answer", () => {
  it('takes the percent as it is and the reset date, in the Usage Panel order', () => {
    assert.deepEqual(readClaudePlanUsage(planAnswer(44, 34), now * 1000), [
      { id: 'five_hour', label: '5-hour limit', percent: 44, resetsAt: fiveHourReset },
      { id: 'seven_day', label: 'Weekly limit', percent: 34, resetsAt: weekReset },
    ]);
  });

  it('has nothing for a chat with no plan, an unknown shape, or windows that already started again', () => {
    assert.equal(
      readClaudePlanUsage({ rate_limits_available: false, rate_limits: null }, now * 1000),
      null,
    );
    assert.equal(readClaudePlanUsage({ rate_limits_available: true }, now * 1000), null);
    assert.equal(readClaudePlanUsage('later', now * 1000), null);
    const passed = new Date((now - 60) * 1000).toISOString();
    assert.equal(
      readClaudePlanUsage(
        {
          rate_limits_available: true,
          rate_limits: { five_hour: { utilization: 90, resets_at: passed } },
        },
        now * 1000,
      ),
      null,
    );
  });
});

const opened: Array<{ closeAllProcesses: () => Promise<void> }> = [];
after(async () => {
  for (const c of opened) await c.closeAllProcesses().catch(() => undefined);
});

async function withSink(
  run: (
    ws: TestWorkspace,
    fake: FakeClaudeState,
    mgr: SessionManager,
    chat: (model: string, script?: unknown[]) => Promise<Turn>,
  ) => Promise<void>,
): Promise<void> {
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
    // Claude Code signed in on its own (a plan), and one provider with a key (no plan).
    useTestProviders(ws);
    ws.litellm.useSignIns(() => ['claude']);
    const mgr = createTestSessionManager(ws, { claude });
    const project = await ws.store.createNewProject('plan');
    const chat = async (model: string, script: unknown[] = []): Promise<Turn> => {
      const stamp = new Date().toISOString();
      const session = ws.store.upsertSession({
        id: crypto.randomUUID(),
        projectId: project.id,
        harnessId: 'claude',
        title: 'Plan',
        customLabel: null,
        model,
        effort: null,
        approvalMode: 'auto',
        externalSessionId: null,
        activeTurnId: null,
        createdAt: stamp,
        updatedAt: stamp,
        lastActivityAt: stamp,
        signs: { working: false, needsAttention: false, failed: false, newMessages: false },
      } as unknown as Session);
      fake.script = [
        ...script,
        { type: 'result', subtype: 'success', is_error: false, result: 'ok', usage: {} },
      ];
      await mgr.sendTurn(session.id, { text: 'hello', attachments: [] });
      const until = Date.now() + 5000;
      for (;;) {
        const last = ws.store.getSessionTurns(session.id).at(-1);
        if (last && last.status !== 'running' && last.status !== 'starting') return last;
        if (Date.now() > until) throw new Error('the turn never finished');
        await new Promise((r) => setTimeout(r, 20));
      }
    };
    await run(ws, fake, mgr, chat);
  } finally {
    ws.cleanup();
  }
}

/** The Claude card of the Usage Panel: each limit as [label, percent]. */
function claudeBars(ws: TestWorkspace, mgr: SessionManager): Array<[string, number]> {
  const status = { ...mgr.getHarnessStatuses().find((h) => h.id === 'claude')!, installed: true };
  const [card] = aggregateHarnessUsage([status], [], mgr.reportedLimits);
  return card.limits.map((l) => [l.label, Math.round(l.percent)]);
}

describe("The Usage Panel follows the plan's use made outside Sink", () => {
  it('asks the running Claude chat, without a new message or a new program', () =>
    withSink(async (ws, fake, mgr, chat) => {
      await chat('sink-signin/sonnet', [replyNews(0.41, 0.31)]);
      assert.deepEqual(claudeBars(ws, mgr), [
        ['5-hour limit', 41],
        ['Weekly limit', 31],
      ]);
      // Then the owner uses the Claude app on the same account: Claude's own page says 44% and 34%.
      fake.planUsage = planAnswer(44, 34);
      assert.deepEqual(await mgr.planLimits.ask(), { claude: 'answered' });
      assert.deepEqual(claudeBars(ws, mgr), [
        ['5-hour limit', 44],
        ['Weekly limit', 34],
      ]);
      assert.equal(fake.started, 1, 'no new program');
      assert.equal(fake.sent.length, 1, 'no new message');
    }));

  it('starts nothing, asks nobody, and says so when no Claude chat is running', () =>
    withSink(async (_ws, fake, mgr) => {
      fake.planUsage = planAnswer(44, 34);
      assert.deepEqual(await mgr.planLimits.ask(), { claude: 'no-chat' });
      assert.equal(fake.started, 0);
      assert.equal(fake.usageAsked, 0);
    }));

  it("doesn't ask a chat that runs on a provider's key: it has no plan", () =>
    withSink(async (ws, fake, mgr, chat) => {
      const turn = await chat('sink-box-1/qwen');
      assert.equal(turn.status, 'completed');
      assert.equal(fake.started, 1);
      fake.planUsage = planAnswer(44, 34);
      assert.deepEqual(await mgr.planLimits.ask(), { claude: 'no-chat' });
      assert.equal(fake.usageAsked, 0);
      assert.deepEqual(claudeBars(ws, mgr), []);
    }));

  it("doesn't ask a chat started before another sign-in, but still asks one after an update", () =>
    withSink(async (_ws, fake, mgr, chat) => {
      await chat('sink-signin/sonnet');
      fake.planUsage = planAnswer(44, 34);
      mgr.connector('claude').retireProcesses?.('update');
      assert.deepEqual(await mgr.planLimits.ask(), { claude: 'answered' }, 'same account');
      mgr.connector('claude').retireProcesses?.('login');
      assert.deepEqual(await mgr.planLimits.ask(), { claude: 'no-answer' }, 'the last account');
      assert.equal(fake.usageAsked, 1);
    }));

  it('keeps the last numbers when the chat has none to give', () =>
    withSink(async (ws, fake, mgr, chat) => {
      await chat('sink-signin/sonnet', [replyNews(0.41, 0.31)]);
      fake.planUsage = { rate_limits_available: false, rate_limits: null };
      assert.deepEqual(await mgr.planLimits.ask(), { claude: 'no-answer' });
      assert.equal(fake.usageAsked, 1);
      assert.deepEqual(claudeBars(ws, mgr), [
        ['5-hour limit', 41],
        ['Weekly limit', 31],
      ]);
    }));
});

describe('Asking for the plan limits', () => {
  it('asks only when told, and once for asks that come while it waits', async () => {
    let asked = 0;
    let answer!: () => void;
    const recorded: number[] = [];
    const asker = new PlanLimitsAsker(
      () => [
        [
          'claude',
          {
            readPlanLimits: () => {
              asked += 1;
              return new Promise((resolve) => {
                answer = () =>
                  resolve({
                    limits: [
                      { id: 'five_hour', label: '5-hour limit', percent: 44, resetsAt: null },
                    ],
                  });
              });
            },
          },
        ],
        ['codex', {}],
      ],
      { record: (_id, limits) => recorded.push(limits[0].percent), generation: () => 0 },
    );
    assert.equal(asked, 0, 'nothing on its own');
    const first = asker.ask();
    const second = asker.ask();
    assert.equal(asked, 1, 'an ask while the first waits shares its answer');
    answer();
    assert.deepEqual(await first, { claude: 'answered' });
    assert.deepEqual(await second, { claude: 'answered' });
    assert.deepEqual(recorded, [44]);
    const third = asker.ask();
    assert.equal(asked, 2, 'Refresh right after asks again');
    answer();
    await third;
  });

  it("an answer asked for before a reply's news doesn't replace that news", () => {
    const ws = createTestWorkspace();
    try {
      const reported = new ReportedLimits(ws.dataDir);
      const bar = (percent: number) => [
        { id: 'five_hour', label: '5-hour limit', percent, resetsAt: null },
      ];
      const askedAt = Date.now() - 2_000;
      reported.record('claude', bar(45)); // a reply's news while Sink waited for the answer
      reported.record('claude', bar(44), askedAt);
      assert.equal(reported.current('claude')?.limits[0].percent, 45);
      reported.record('claude', bar(46), Date.now() + 1);
      assert.equal(reported.current('claude')?.limits[0].percent, 46);
    } finally {
      ws.cleanup();
    }
  });

  it("a harness that fails to answer doesn't stop the others", async () => {
    const recorded: string[] = [];
    const asker = new PlanLimitsAsker(
      () => [
        ['claude', { readPlanLimits: () => Promise.reject(new Error('gone')) }],
        [
          'codex',
          {
            readPlanLimits: () =>
              Promise.resolve({
                limits: [{ id: 'five_hour', label: '5-hour limit', percent: 9, resetsAt: null }],
              }),
          },
        ],
      ],
      { record: (id) => recorded.push(id), generation: () => 0 },
    );
    assert.deepEqual(await asker.ask(), { claude: 'no-answer', codex: 'answered' });
    assert.deepEqual(recorded, ['codex']);
  });
});
