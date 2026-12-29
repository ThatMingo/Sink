// The limits that hold chats back (server/src/limit-holds.ts, sessions/limits.ts), checked against GPT's third M3
// re-check (docs/WORK/REVIEW-M3-RECHECK3.md, high 1-3 and medium 1) and the owner's rules of 2026-12-20: a limit holds
// only the requests it covers; subscription, model and single-request limits are told apart; one provider never holds
// another; nothing is taken as account-wide unless the harness says so. Each GPT case failed on master ae23d69.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { RateLimitInfo, Session, Turn } from '@sink/shared';
import { limitHolds, queueWaitsUntil } from '@sink/shared';
import { LimitHolds } from '../src/limit-holds.js';
import type { SessionManager } from '../src/session-manager.js';
import { takeLimitNews } from '../src/sessions/limits.js';
import { signInChanged } from '../src/sessions/sign-ins.js';
import { takeProgramNews } from '../src/sessions/program-news.js';
import {
  createTestSessionManager,
  createTestWorkspace,
  type TestWorkspace,
} from './test-helpers.js';

const OPUS = 'sink-signin/claude-opus-4-1';
const SONNET = 'sink-signin/claude-sonnet-4-5';
const QWEN = 'sink-box-1/qwen';
const HOUR = 3600_000;

type Info = Omit<RateLimitInfo, 'raw'>;
const plan = (fields: Partial<Info> = {}): Info => ({
  limitName: 'weekly limit',
  resetsAt: new Date(Date.now() + 48 * HOUR).toISOString(),
  planLimit: true,
  ...fields,
});

function setUp(
  run: (ws: TestWorkspace, mgr: SessionManager, drained: string[]) => Promise<void> | void,
) {
  return async () => {
    const ws = createTestWorkspace();
    try {
      const mgr = createTestSessionManager(ws);
      const drained: string[] = [];
      // The queue's own sending is checked elsewhere: here only whether it would go.
      mgr.drainNextQueuedMessage = (id: string) => void drained.push(id);
      await run(ws, mgr, drained);
      for (const timer of mgr.rateLimitTimers.values()) clearTimeout(timer);
    } finally {
      ws.cleanup();
    }
  };
}

function chat(
  ws: TestWorkspace,
  id: string,
  model: string | null,
  fields: Partial<Session> = {},
): Session {
  return ws.store.upsertSession({
    id,
    projectId: 'p',
    harnessId: 'claude',
    title: id,
    model,
    queuedMessages: [],
    signs: { working: false, needsAttention: false, failed: false, newMessages: false },
    ...fields,
  } as unknown as Session);
}

function refusedTurn(ws: TestWorkspace, sessionId: string): void {
  const at = new Date().toISOString();
  ws.store.saveSessionTurns(sessionId, [
    {
      id: `t-${sessionId}`,
      sessionId,
      status: 'rate_limited',
      startedAt: at,
      completedAt: at,
      rateLimit: { limitName: 'weekly limit', resetsAt: null },
    } as unknown as Turn,
  ]);
}

const queued = (text = 'next') => [{ id: `q-${text}`, text, attachments: [] }] as never;

function news(
  mgr: SessionManager,
  sessionId: string,
  info: Info | null,
  extra: { model?: string | null; generation?: number } = {},
) {
  const session = mgr.store.getSession(sessionId)!;
  takeLimitNews(mgr, {
    sessionId,
    harnessId: session.harnessId,
    model: extra.model !== undefined ? extra.model : (session.model ?? null),
    generation: extra.generation ?? mgr.reportedLimits.generation(session.harnessId),
    info,
  });
}

const held = (ws: TestWorkspace, id: string) => limitHolds(ws.store.getSession(id)!);

/** Held for about this many minutes, by a wait of Sink's own (the refusal gave no time). */
function waitsMinutes(hold: Session['limitHold'], minutes: number): void {
  assert.ok(hold?.guessed, 'Sink says that the time is its own guess');
  const left = Date.parse(hold.until) - Date.now();
  assert.ok(Math.abs(left - minutes * 60_000) < 5_000, `${left} ms, not ${minutes} minutes`);
}

describe('a limit that gives no reset time (owner, 2026-12-27)', () => {
  it('sends the waiting message by itself once the wait is over', () =>
    setUp((ws, mgr, drained) => {
      chat(ws, 'a', QWEN, { queuedMessages: queued() });
      refusedTurn(ws, 'a');
      news(mgr, 'a', { limitName: null, resetsAt: null });
      mgr.armQueueWait('a');
      assert.deepEqual(drained, [], 'not before');
      const now = Date.now;
      Date.now = () => now() + 61_000;
      try {
        // What the timer does then.
        mgr.armQueueWait('a');
      } finally {
        Date.now = now;
      }
      assert.deepEqual(drained, ['a']);
      assert.equal(held(ws, 'a'), false);
    })());

  it('waits twice as long after each refusal in a row, at most an hour, and starts again after a pause', () => {
    const ws = createTestWorkspace();
    try {
      const holds = new LimitHolds(ws.dataDir);
      const start = Date.now();
      let at = start;
      const refused = (after: number, resetsAt: string | null = null) => {
        at += after;
        holds.refuse({
          sessionId: 'a',
          model: QWEN,
          signIn: false,
          limitName: null,
          resetsAt,
          receivedAt: new Date(at).toISOString(),
        });
        const hold = holds.answer({ session: { id: 'a', model: QWEN }, generation: 0 }, at)!;
        return [(Date.parse(hold.until) - at) / 60_000, hold.guessed];
      };
      const minute = 60_000;
      assert.deepEqual(refused(0), [1, true]);
      // The owner's own try with Steer, before the wait was over, doesn't make the next one longer.
      assert.deepEqual(refused(10_000), [1, true]);
      assert.deepEqual(refused(minute), [2, true]);
      assert.deepEqual(refused(2 * minute), [4, true]);
      assert.deepEqual(refused(5 * minute), [8, true]);
      for (const wait of [16, 32, 60, 60]) assert.deepEqual(refused(60 * minute), [wait, true]);
      // A long pause: as the first time.
      assert.deepEqual(refused(5 * 60 * minute), [1, true]);
      assert.deepEqual(refused(minute), [2, true]);
      // A limit that gives its time is waited for; the count starts again after it.
      const known = new Date(at + 2 * minute + 30 * minute).toISOString();
      assert.deepEqual(refused(2 * minute, known), [30, undefined]);
      assert.deepEqual(refused(30 * minute), [1, true]);
    } finally {
      ws.cleanup();
    }
  });
});

describe("GPT's third re-check, high 1: a chat's limit follows its model now", () => {
  it('switching a held chat to a model the limit does not cover sends its queue (no reset given)', () =>
    setUp(async (ws, mgr, drained) => {
      chat(ws, 'a', OPUS, { queuedMessages: queued() });
      refusedTurn(ws, 'a');
      news(mgr, 'a', plan({ scope: 'opus', limitName: 'weekly Opus limit', resetsAt: null }));
      assert.equal(held(ws, 'a'), true);
      assert.deepEqual(drained, []);
      await mgr.updateSession('a', { model: SONNET });
      assert.equal(held(ws, 'a'), false);
      assert.deepEqual(drained, ['a']);
    })());

  it('the same with a reset days ahead: no timer is left waiting for it', () =>
    setUp(async (ws, mgr, drained) => {
      chat(ws, 'a', OPUS, { queuedMessages: queued() });
      refusedTurn(ws, 'a');
      news(mgr, 'a', plan({ scope: 'opus' }));
      assert.ok(queueWaitsUntil(ws.store.getSession('a')!));
      assert.ok(mgr.rateLimitTimers.has('a'));
      await mgr.updateSession('a', { model: QWEN });
      assert.equal(queueWaitsUntil(ws.store.getSession('a')!), null);
      assert.equal(mgr.rateLimitTimers.has('a'), false);
      assert.deepEqual(drained, ['a']);
    })());

  it('switching back to the refused model holds it again', () =>
    setUp(async (ws, mgr) => {
      chat(ws, 'a', OPUS);
      news(mgr, 'a', plan({ scope: 'opus' }));
      await mgr.updateSession('a', { model: SONNET });
      assert.equal(held(ws, 'a'), false);
      await mgr.updateSession('a', { model: OPUS });
      assert.equal(held(ws, 'a'), true);
    })());
});

describe("GPT's third re-check, high 2: news about one family of models says nothing about another", () => {
  // Changed with GPT's fourth M3 re-check (high 2): "allowed" news, about any family, no longer ends a refusal; only a
  // reply in that chat on that model that went through does.
  it('"allowed" news between replies ends nothing; the chat\'s own reply on that model that went through does', () =>
    setUp((ws, mgr) => {
      chat(ws, 'a', OPUS);
      news(mgr, 'a', plan({ scope: 'opus' }));
      assert.equal(held(ws, 'a'), true);
      takeProgramNews(mgr, 'claude', {
        type: 'limit_news',
        sessionId: 'a',
        rateLimit: null,
      });
      assert.equal(held(ws, 'a'), true);
      news(mgr, 'a', null);
      assert.equal(held(ws, 'a'), false);
    })());

  it('a Sonnet reply that went through, then a switch back to Opus: still held', () =>
    setUp(async (ws, mgr) => {
      chat(ws, 'a', OPUS);
      news(mgr, 'a', plan({ scope: 'opus' }));
      await mgr.updateSession('a', { model: SONNET });
      // A finished Sonnet turn: requests on Sonnet went through.
      news(mgr, 'a', null);
      await mgr.updateSession('a', { model: OPUS });
      assert.equal(held(ws, 'a'), true);
    })());

  // Changed with GPT's fourth M3 re-check (owner's OK 2026-12-20): other chats no longer pause together; each finds
  // out with its own try. Chat c, on the same model, used to be held too.
  it('a chat on Sonnet is never held by the Opus limit; nor is another chat on Opus (it tries itself)', () =>
    setUp((ws, mgr) => {
      chat(ws, 'a', OPUS);
      chat(ws, 'b', SONNET);
      chat(ws, 'c', OPUS);
      news(mgr, 'a', plan({ scope: 'opus' }));
      assert.equal(held(ws, 'a'), true);
      assert.equal(held(ws, 'b'), false);
      assert.equal(held(ws, 'c'), false);
    })());

  it('a chat on the harness default model ("default": family unknown) is not held by a family limit', () =>
    setUp((ws, mgr) => {
      chat(ws, 'a', OPUS);
      chat(ws, 'd', null);
      chat(ws, 'e', 'sink-signin/default');
      news(mgr, 'a', plan({ scope: 'opus' }));
      assert.equal(held(ws, 'd'), false);
      assert.equal(held(ws, 'e'), false);
      // Refused itself, it holds itself.
      news(mgr, 'e', plan({ scope: 'opus' }));
      assert.equal(held(ws, 'e'), true);
      news(mgr, 'd', plan());
      assert.equal(held(ws, 'd'), true);
    })());
});

describe("GPT's third re-check, high 3: a refusal belongs to the account it came from", () => {
  it('a turn begun on the old account that reports a refusal after a new login holds nothing', () =>
    setUp((ws, mgr) => {
      chat(ws, 'a', OPUS);
      chat(ws, 'b', OPUS);
      mgr.reportedLimits.setAccount('claude', 'first');
      const old = mgr.reportedLimits.generation('claude');
      mgr.reportedLimits.setAccount('claude', 'second');
      news(mgr, 'a', plan(), { generation: old });
      assert.equal(held(ws, 'a'), false);
      assert.equal(held(ws, 'b'), false);
    })());

  it("a refusal on the old account ends with the login, and doesn't come back", () =>
    setUp((ws, mgr) => {
      chat(ws, 'a', OPUS);
      chat(ws, 'b', OPUS);
      mgr.reportedLimits.setAccount('claude', 'first');
      news(mgr, 'a', plan());
      assert.equal(held(ws, 'a'), true);
      // Changed (owner's OK 2026-12-20): another chat on the same account is not held; it tries itself.
      assert.equal(held(ws, 'b'), false);
      // The harness's sign-in now says another account (as Settings → Harnesses hears it).
      mgr.signIns.account = () =>
        ({ signedIn: true, account: 'second', identity: 'second' }) as never;
      signInChanged(mgr, 'claude', true);
      assert.equal(held(ws, 'a'), false);
      assert.equal(held(ws, 'b'), false);
      // Worked out again (a restart): it stays free.
      mgr.resumeQueueWaits();
      assert.equal(held(ws, 'a'), false);
    })());
});

describe("GPT's third re-check, medium 1: one rule, three answers, no busy loop", () => {
  // Changed by the owner on 2026-12-27: without a time that says something the chat waited for the owner. Now Sink tries
  // again by itself, after a wait of its own, so still never in a busy loop.
  it('a refusal whose reset already passed is tried again after a minute, not at once', () =>
    setUp((ws, mgr, drained) => {
      chat(ws, 'a', OPUS, { queuedMessages: queued() });
      refusedTurn(ws, 'a');
      news(mgr, 'a', plan({ resetsAt: new Date(Date.now() - 52 * 60_000).toISOString() }));
      const session = ws.store.getSession('a')!;
      waitsMinutes(session.limitHold, 1);
      assert.equal(session.limitHold?.limitName, 'weekly limit');
      const timer = mgr.rateLimitTimers.get('a') as unknown as { _idleTimeout: number };
      assert.ok(timer._idleTimeout > 55_000 && timer._idleTimeout < 65_000);
      assert.deepEqual(drained, []);
    })());

  it('the timer is never shorter than the margin, and never longer than an hour', () =>
    setUp((ws, mgr) => {
      chat(ws, 'a', OPUS, { queuedMessages: queued() });
      refusedTurn(ws, 'a');
      news(mgr, 'a', plan({ resetsAt: new Date(Date.now() + 10).toISOString() }));
      const timer = mgr.rateLimitTimers.get('a') as unknown as { _idleTimeout: number };
      assert.ok(timer._idleTimeout >= 1500, String(timer._idleTimeout));
      news(mgr, 'a', plan({ resetsAt: new Date(Date.now() + 7 * 24 * HOUR).toISOString() }));
      const long = mgr.rateLimitTimers.get('a') as unknown as { _idleTimeout: number };
      assert.ok(long._idleTimeout <= HOUR, String(long._idleTimeout));
    })());

  // Replaced with GPT's fourth M3 re-check: there is no order number any more. A refusal is written in one place only,
  // when the reply ends, from how it ended (high 3), so no late or older copy can come after it.
  it('a later refusal of the same chat and model replaces the earlier one, and is kept over a restart', () => {
    const ws = createTestWorkspace();
    try {
      const holds = new LimitHolds(ws.dataDir);
      const chatNow = { session: { id: 'a', model: OPUS }, generation: 0 };
      const at = new Date().toISOString();
      const refusal = {
        sessionId: 'a',
        model: OPUS,
        signIn: true,
        generation: 0,
        limitName: 'older',
        resetsAt: null,
        receivedAt: at,
      };
      holds.refuse(refusal);
      holds.refuse({ ...refusal, limitName: 'weekly limit' });
      assert.equal(holds.all().length, 1);
      const answer = holds.answer(chatNow);
      assert.equal(answer?.limitName, 'weekly limit');
      waitsMinutes(answer, 1);
      const again = new LimitHolds(ws.dataDir);
      assert.deepEqual(again.answer(chatNow), answer);
      // Another model in the same chat, and another chat, are other refusals.
      assert.equal(again.answer({ session: { id: 'a', model: SONNET }, generation: 0 }), null);
      assert.equal(again.answer({ session: { id: 'b', model: OPUS }, generation: 0 }), null);
      again.wentThrough('a', OPUS, 0);
      assert.equal(new LimitHolds(ws.dataDir).answer(chatNow), null);
    } finally {
      ws.cleanup();
    }
  });

  // Changed with GPT's fourth M3 re-check (high 2): "allowed" news while the refused reply is finishing used to free
  // the chat; it frees nothing now, and a message queued later waits for the refusal's reset like the rest.
  it('news while the refused turn is still finishing frees nothing; a message queued later waits', () =>
    setUp(async (ws, mgr, drained) => {
      chat(ws, 'a', OPUS);
      refusedTurn(ws, 'a');
      news(mgr, 'a', plan());
      mgr.activeTurns.set('a', {} as never);
      takeProgramNews(mgr, 'claude', { type: 'limit_news', sessionId: 'a', rateLimit: null });
      mgr.activeTurns.delete('a');
      assert.equal(held(ws, 'a'), true);
      await mgr.addQueuedMessage('a', 'later one');
      assert.ok(mgr.rateLimitTimers.has('a'), 'waits for the reset');
      assert.deepEqual(drained, []);
    })());
});

describe("The owner's rule: a limit holds only the requests it covers (2026-12-20)", () => {
  it("a provider's refusal holds only that chat, on that model", () =>
    setUp(async (ws, mgr) => {
      chat(ws, 'a', QWEN);
      chat(ws, 'b', QWEN);
      chat(ws, 'c', OPUS);
      news(mgr, 'a', { limitName: null, resetsAt: null });
      assert.equal(held(ws, 'a'), true);
      assert.equal(held(ws, 'b'), false);
      assert.equal(held(ws, 'c'), false);
      await mgr.updateSession('a', { model: OPUS });
      assert.equal(held(ws, 'a'), false);
    })());

  it("Claude's subscription limit never holds a chat whose model goes to a provider, or another harness", () =>
    setUp((ws, mgr) => {
      chat(ws, 'a', OPUS);
      chat(ws, 'q', QWEN);
      chat(ws, 'x', OPUS, { harnessId: 'codex' });
      news(mgr, 'a', plan());
      assert.equal(held(ws, 'a'), true);
      assert.equal(held(ws, 'q'), false);
      assert.equal(held(ws, 'x'), false);
    })());

  it("a refusal the harness does not call its plan's limit holds only that chat, even on the sign-in", () =>
    setUp((ws, mgr) => {
      chat(ws, 'a', OPUS);
      chat(ws, 'b', OPUS);
      news(mgr, 'a', { limitName: null, resetsAt: null, retryAfterSeconds: 30 });
      assert.ok(queueWaitsUntil(ws.store.getSession('a')!));
      assert.equal(held(ws, 'b'), false);
    })());

  // Changed with GPT's fourth M3 re-check (owner's OK 2026-12-20): the subscription limit no longer holds every chat
  // on it, so another chat's reply frees nothing but its own; the refused chat's own reply that went through frees it.
  it("another chat's reply ends nothing but its own; the refused chat's own reply ends its refusal", () =>
    setUp((ws, mgr) => {
      chat(ws, 'a', OPUS);
      chat(ws, 'b', SONNET);
      news(mgr, 'a', plan());
      assert.equal(held(ws, 'b'), false);
      news(mgr, 'b', null);
      assert.equal(held(ws, 'a'), true);
      news(mgr, 'a', null);
      assert.equal(held(ws, 'a'), false);
    })());
});

describe('A restart keeps what held each chat', () => {
  it('a chat saved by the 2026-12-20 Sink (one word on the chat) keeps its refusal, as its own', () =>
    setUp((ws, mgr) => {
      chat(ws, 'a', OPUS, {
        limitVerdict: {
          refused: true,
          resetsAt: null,
          limitName: 'weekly limit',
          at: new Date().toISOString(),
        },
      } as never);
      chat(ws, 'b', OPUS);
      mgr.resumeQueueWaits();
      const a = ws.store.getSession('a') as Session & { limitVerdict?: unknown };
      assert.equal('limitVerdict' in a, false);
      assert.equal(held(ws, 'a'), true);
      assert.equal(held(ws, 'b'), false);
    })());

  it('a refusal kept over a restart still holds; one whose time passed while off lets the queue go', () =>
    setUp((ws, mgr, drained) => {
      chat(ws, 'a', OPUS, { queuedMessages: queued() });
      refusedTurn(ws, 'a');
      news(mgr, 'a', plan({ resetsAt: new Date(Date.now() + 200).toISOString() }));
      const mgr2 = createTestSessionManager(ws);
      const drained2: string[] = [];
      mgr2.drainNextQueuedMessage = (id: string) => void drained2.push(id);
      mgr2.resumeQueueWaits();
      assert.deepEqual(drained2, []);
      for (const timer of mgr2.rateLimitTimers.values()) clearTimeout(timer);
      return new Promise<void>((resolve) =>
        setTimeout(() => {
          const mgr3 = createTestSessionManager(ws);
          const drained3: string[] = [];
          mgr3.drainNextQueuedMessage = (id: string) => void drained3.push(id);
          mgr3.resumeQueueWaits();
          assert.deepEqual(drained3, ['a']);
          assert.deepEqual(drained, []);
          resolve();
        }, 300),
      );
    })());
});

// GPT's fourth M3 re-check (docs/WORK/REVIEW-M3-RECHECK4.md), the limit findings, on the per-chat design the owner
// approved on 2026-12-20. Each case was reproduced on master 9d7314b (/mnt/project-files/reviews/repro/).
describe("GPT's fourth re-check: a refusal holds only the chat it happened to", () => {
  it('high 1: a refusal with no limit named holds only that chat; another Opus chat and a Sonnet chat stay free', () =>
    setUp((ws, mgr) => {
      chat(ws, 'a', OPUS);
      chat(ws, 'b', SONNET);
      chat(ws, 'c', OPUS);
      chat(ws, 'q', QWEN);
      // What Claude Code's reader gives for a rejection that names no limit (it says planLimit for every rejection).
      news(mgr, 'a', { limitName: null, resetsAt: null, planLimit: true });
      assert.equal(held(ws, 'a'), true);
      assert.equal(held(ws, 'b'), false);
      assert.equal(held(ws, 'c'), false);
      assert.equal(held(ws, 'q'), false);
    })());

  it('high 2: a warning or "allowed" from any window, or from another chat, frees nothing; the chat\'s own reply does', () =>
    setUp((ws, mgr) => {
      chat(ws, 'a', OPUS, { queuedMessages: queued() });
      chat(ws, 'q', QWEN);
      refusedTurn(ws, 'a');
      news(mgr, 'a', plan({ scope: 'opus', limitName: 'weekly Opus limit' }));
      const warning = { limitName: 'weekly Sonnet limit', resetsAt: null, warning: true };
      for (const rateLimit of [null, warning] as const) {
        takeProgramNews(mgr, 'claude', { type: 'limit_news', sessionId: 'a', rateLimit });
        takeProgramNews(mgr, 'claude', { type: 'limit_news', sessionId: 'q', rateLimit });
      }
      // A Qwen reply in another chat that went through.
      news(mgr, 'q', null);
      assert.equal(held(ws, 'a'), true);
      assert.ok(queueWaitsUntil(ws.store.getSession('a')!));
    })());

  // High 3 with a real reply is in claude-rate-limits.test.ts ("a refusal said during a reply that went through").
  it('high 3: news between replies holds nothing; only a reply that ends refused does', () =>
    setUp((ws, mgr) => {
      chat(ws, 'a', OPUS);
      takeProgramNews(mgr, 'claude', {
        type: 'limit_news',
        sessionId: 'a',
        rateLimit: { limitName: 'weekly limit', resetsAt: null },
      });
      assert.equal(held(ws, 'a'), false);
      assert.deepEqual(mgr.limitHolds.all(), []);
    })());

  it('high 4: a reply that began on the old account neither holds nor frees the chat on the new one', () =>
    setUp((ws, mgr) => {
      chat(ws, 'a', OPUS);
      chat(ws, 'd', null);
      mgr.reportedLimits.setAccount('claude', 'first');
      const old = mgr.reportedLimits.generation('claude');
      mgr.reportedLimits.setAccount('claude', 'second');
      // Refused on the new account, then an old-account reply reports it went through: still held.
      news(mgr, 'a', plan());
      news(mgr, 'a', null, { generation: old });
      assert.equal(held(ws, 'a'), true);
      // An old-account refusal doesn't replace or hold anything either, also on the harness's default model.
      news(mgr, 'd', plan(), { generation: old });
      assert.equal(held(ws, 'd'), false);
      news(mgr, 'a', plan({ limitName: 'older' }), { generation: old });
      assert.equal(ws.store.getSession('a')!.limitHold?.limitName, 'weekly limit');
      // The default model's own refusal on this account ends with the next login.
      news(mgr, 'd', plan());
      assert.equal(held(ws, 'd'), true);
      mgr.reportedLimits.setAccount('claude', 'third');
      mgr.resumeQueueWaits();
      assert.equal(held(ws, 'd'), false);
    })());

  it("medium 2: after an upgrade, the old refusal stays on the refused reply's model, not on the model chosen since", () =>
    setUp((ws, mgr, drained) => {
      chat(ws, 'a', SONNET, { queuedMessages: queued() });
      const at = new Date().toISOString();
      ws.store.saveSessionTurns('a', [
        {
          id: 't-a',
          sessionId: 'a',
          status: 'rate_limited',
          startedAt: at,
          completedAt: at,
          modelUsed: OPUS,
          rateLimit: { limitName: 'weekly Opus limit', resetsAt: null },
        } as unknown as Turn,
      ]);
      mgr.resumeQueueWaits();
      assert.equal(held(ws, 'a'), false);
      assert.deepEqual(drained, ['a']);
      // Switching back to Opus finds the refusal.
      return mgr.updateSession('a', { model: OPUS }).then(() => assert.equal(held(ws, 'a'), true));
    })());

  // Changed by the owner on 2026-12-27: it waits for Sink's next try, no longer for the owner.
  it('medium 3: a fresh refusal with a reset long past never frees the chat at once', () =>
    setUp((ws, mgr, drained) => {
      chat(ws, 'a', OPUS, { queuedMessages: queued() });
      refusedTurn(ws, 'a');
      news(mgr, 'a', plan({ resetsAt: new Date(Date.now() - 25 * HOUR).toISOString() }));
      waitsMinutes(ws.store.getSession('a')!.limitHold, 1);
      assert.equal(ws.store.getSession('a')!.limitHold?.limitName, 'weekly limit');
      // Kept over a restart, too.
      const again = new LimitHolds(ws.dataDir);
      assert.equal(again.all().length, 1);
      assert.ok(mgr.rateLimitTimers.has('a'));
      assert.deepEqual(drained, []);
    })());

  it('switching a refused chat to a local model or a provider and back, both ways, frees and holds at once', () =>
    setUp(async (ws, mgr, drained) => {
      chat(ws, 'a', QWEN, { queuedMessages: queued() });
      refusedTurn(ws, 'a');
      // The local model refused (busy box): the subscription models are free in that chat.
      news(mgr, 'a', { limitName: null, resetsAt: null });
      assert.equal(held(ws, 'a'), true);
      await mgr.updateSession('a', { model: OPUS });
      assert.equal(held(ws, 'a'), false);
      assert.deepEqual(drained, ['a']);
      // The subscription refused: the local model is free at once.
      news(mgr, 'a', plan());
      await mgr.updateSession('a', { model: QWEN });
      assert.equal(held(ws, 'a'), true, 'the local refusal is still its own');
      news(mgr, 'a', null);
      assert.equal(held(ws, 'a'), false);
      await mgr.updateSession('a', { model: OPUS });
      assert.equal(held(ws, 'a'), true);
    })());
});
