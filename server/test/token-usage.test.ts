// Usage per subscription, part 2b (owner, 2026-12-20): the Usage Panel shows the tokens each subscription and provider
// used, as the harnesses report them. Claude Code and Codex report the running total of the whole chat (Sink takes what
// grew), Pi what each model call used.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import type { Session, Turn } from '@sink/shared';
import { createClaudeConnector } from '../src/connectors/claude.js';
import { claudeTokenSource } from '../src/connectors/claude/models.js';
import { claudeTokensUsed } from '../src/connectors/claude/usage.js';
import { codexTokenCounts } from '../src/connectors/codex-mapper.js';
import { codexTokenSource } from '../src/connectors/codex/connector.js';
import type { ActiveTurnState } from '../src/sessions/helpers.js';
import { handleConnectorEvent } from '../src/sessions/turn-events.js';
import { providerTokensKey, signInTokensKey, TokenUsage } from '../src/token-usage.js';
import { buildUsageSummary, ReportedLimits } from '../src/usage.js';
import { fakeClaudeSdkEntry, writeFakeClaudeSdk } from './fake-harnesses.js';
import {
  createTestSessionManager,
  createTestWorkspace,
  defaultLiteLLMRuntime,
  testProvider,
  useTestProviders,
} from './test-helpers.js';

const HOUR = 3_600_000;
const t = (input: number, cacheRead = 0, cacheWrite = 0, output = 0) => ({
  input,
  cacheRead,
  cacheWrite,
  output,
});
const sumOf = (hours: ReturnType<TokenUsage['recent']>) =>
  (hours ?? []).reduce(
    (n, h) => n + h.tokens.input + h.tokens.cacheRead + h.tokens.cacheWrite + h.tokens.output,
    0,
  );

describe('Counting tokens', () => {
  it('a running total counts only what grew, also after Sink restarts', () => {
    const ws = createTestWorkspace();
    try {
      const at = Date.UTC(2026, 11, 20, 9, 30);
      const usage = new TokenUsage(ws.dataDir, () => at);
      const key = providerTokensKey('box-1');
      usage.record({
        key,
        sessionId: 's1',
        runningTotal: 'm',
        tokens: t(100, 1000, 0, 10),
        chatIsNew: true,
      });
      usage.record({ key, sessionId: 's1', runningTotal: 'm', tokens: t(150, 2500, 0, 30) });
      assert.deepEqual(usage.recent(key)?.[0].tokens, t(150, 2500, 0, 30));
      usage.flush();
      // Reopened after a restart, the harness says the same total again: nothing new.
      const again = new TokenUsage(ws.dataDir, () => at + 60_000);
      again.record({ key, sessionId: 's1', runningTotal: 'm', tokens: t(150, 2500, 0, 30) });
      again.record({ key, sessionId: 's1', runningTotal: 'm', tokens: t(160, 3000, 0, 35) });
      assert.deepEqual(again.recent(key)?.[0].tokens, t(160, 3000, 0, 35));
      // Another chat's total is its own.
      again.record({
        key,
        sessionId: 's2',
        runningTotal: 'm',
        tokens: t(5, 0, 0, 5),
        chatIsNew: true,
      });
      assert.equal(sumOf(again.recent(key)), 160 + 3000 + 35 + 10);
    } finally {
      ws.cleanup();
    }
  });

  it('a smaller total is a count that started again: all of it is new; a total of nothing says nothing', () => {
    const ws = createTestWorkspace();
    try {
      const usage = new TokenUsage(ws.dataDir);
      const key = providerTokensKey('box-1');
      usage.record({
        key,
        sessionId: 's1',
        runningTotal: 'm',
        tokens: t(1000, 0, 0, 100),
        chatIsNew: true,
      });
      // A harness that failed to start sends zeros: the total before stays.
      usage.record({ key, sessionId: 's1', runningTotal: 'm', tokens: t(0) });
      usage.record({ key, sessionId: 's1', runningTotal: 'm', tokens: t(1200, 0, 0, 100) });
      assert.equal(sumOf(usage.recent(key)), 1300);
      // Cleared (/clear): the count starts again.
      usage.record({ key, sessionId: 's1', runningTotal: 'm', tokens: t(50, 0, 0, 5) });
      assert.equal(sumOf(usage.recent(key)), 1355);
      // Odd numbers from a harness count as nothing.
      usage.record({
        key,
        sessionId: 's2',
        tokens: { input: -5, cacheRead: Number.NaN, cacheWrite: 'x', output: 7 },
      });
      assert.equal(sumOf(usage.recent(key)), 1362);
    } finally {
      ws.cleanup();
    }
  });

  it("a chat's first total counts only when its conversation began in that turn", () => {
    const ws = createTestWorkspace();
    try {
      const usage = new TokenUsage(ws.dataDir);
      const key = providerTokensKey('box-1');
      // A chat from before Sink counted tokens (or begun outside Sink): its first total is its whole past.
      usage.record({ key, sessionId: 'old', runningTotal: 'a', tokens: t(90_000) });
      assert.equal(usage.recent(key), undefined);
      usage.record({ key, sessionId: 'old', runningTotal: 'a', tokens: t(90_500) });
      assert.equal(sumOf(usage.recent(key)), 500);
      // Once Sink counts the chat, another model's first total in it is all new.
      usage.record({ key, sessionId: 'old', runningTotal: 'b', tokens: t(70) });
      assert.equal(sumOf(usage.recent(key)), 570);
      // A conversation begun in this turn: all new.
      usage.record({ key, sessionId: 'new', runningTotal: 'a', tokens: t(30), chatIsNew: true });
      assert.equal(sumOf(usage.recent(key)), 600);
    } finally {
      ws.cleanup();
    }
  });

  it('a forked chat never counts again what the first chat used', () => {
    const ws = createTestWorkspace();
    try {
      const usage = new TokenUsage(ws.dataDir);
      const key = providerTokensKey('box-1');
      // Codex goes on from the first chat's total.
      usage.forked('goes-on', { m: t(1000, 0, 0, 100) });
      usage.record({ key, sessionId: 'goes-on', runningTotal: 'm', tokens: t(1050, 0, 0, 110) });
      assert.equal(sumOf(usage.recent(key)), 60);
      // Claude Code starts the fork's total at zero: its first one is all new.
      usage.forked('from-zero');
      usage.record({ key, sessionId: 'from-zero', runningTotal: 'm', tokens: t(30, 0, 0, 5) });
      assert.equal(sumOf(usage.recent(key)), 95);
    } finally {
      ws.cleanup();
    }
  });

  it('tokens of no one shown still move the running total, so they never count later', () => {
    const ws = createTestWorkspace();
    try {
      const usage = new TokenUsage(ws.dataDir);
      const key = signInTokensKey('claude', 'acct-b');
      usage.record({ key: null, sessionId: 's1', runningTotal: 'm', tokens: t(1000) });
      usage.record({ key, sessionId: 's1', runningTotal: 'm', tokens: t(1100) });
      assert.equal(sumOf(usage.recent(key)), 100);
    } finally {
      ws.cleanup();
    }
  });

  it('shows the last eight days by hour and keeps a month', () => {
    const ws = createTestWorkspace();
    try {
      let now = Date.UTC(2026, 10, 1, 12);
      const usage = new TokenUsage(ws.dataDir, () => now);
      const key = providerTokensKey('box-1');
      usage.record({ key, sessionId: 's', tokens: t(1) }); // 40 days before the end: dropped
      now += 30 * 24 * HOUR;
      usage.record({ key, sessionId: 's', tokens: t(2) }); // 10 days before: kept, not shown
      now += 9 * 24 * HOUR;
      usage.record({ key, sessionId: 's', tokens: t(3) });
      now += HOUR;
      usage.record({ key, sessionId: 's', tokens: t(4) });
      usage.flush();
      assert.deepEqual(
        usage.recent(key)?.map((h) => h.tokens.input),
        [3, 4],
      );
      const saved = new TokenUsage(ws.dataDir, () => Date.UTC(2026, 10, 2));
      assert.deepEqual(
        saved.recent(key)?.map((h) => h.tokens.input),
        [2, 3, 4],
        'the 40-day-old hour was dropped when saved',
      );
    } finally {
      ws.cleanup();
    }
  });
});

describe('Whose tokens they were', () => {
  const proc = (login: boolean) => ({
    anthropicLogin: login,
    anthropicRoutes: {
      'sink-box-1/qwen': { providerId: 'box-1', model: 'qwen' },
      'sink-cloud/claude-sonnet-4': { providerId: 'cloud', model: 'claude-sonnet-4' },
      'sink-a/same': { providerId: 'a', model: 'same' },
      'sink-b/same': { providerId: 'b', model: 'same' },
    },
  });

  it('Claude Code: the provider of the name it asked for, else its own login; never a guess', () => {
    assert.deepEqual(claudeTokenSource(proc(true), 'sink-box-1/qwen'), {
      kind: 'provider',
      providerId: 'box-1',
    });
    // The provider answered with its own name.
    assert.deepEqual(claudeTokenSource(proc(false), 'qwen'), {
      kind: 'provider',
      providerId: 'box-1',
    });
    assert.deepEqual(claudeTokenSource(proc(true), 'claude-haiku-4'), { kind: 'sign-in' });
    // Two providers could have answered, or a provider and the login: not counted.
    assert.equal(claudeTokenSource(proc(false), 'same'), null);
    assert.equal(claudeTokenSource(proc(true), 'claude-sonnet-4'), null);
    // No login and no provider: the gateway refuses it, so no one used tokens.
    assert.equal(claudeTokenSource(proc(false), 'claude-haiku-4'), null);
  });

  it("Claude Code: each model of the result is one running total, subagents' models included", () => {
    const used = claudeTokensUsed(
      {
        modelUsage: {
          'claude-opus-4': {
            inputTokens: 10,
            outputTokens: 20,
            cacheReadInputTokens: 300,
            cacheCreationInputTokens: 40,
          },
          'sink-box-1/qwen': { inputTokens: 5, outputTokens: 6 },
          same: { inputTokens: 1 },
        },
      },
      (model) => claudeTokenSource(proc(true), model),
    );
    assert.deepEqual(used, [
      {
        type: 'tokens_used',
        source: { kind: 'sign-in' },
        runningTotal: 'claude-model:claude-opus-4',
        tokens: t(10, 300, 40, 20),
      },
      {
        type: 'tokens_used',
        source: { kind: 'provider', providerId: 'box-1' },
        runningTotal: 'claude-model:sink-box-1/qwen',
        tokens: t(5, 0, 0, 6),
      },
    ]);
    assert.deepEqual(
      claudeTokensUsed({}, () => ({ kind: 'sign-in' })),
      [],
    );
  });

  it("Codex: its own sign-in's models, else the model's provider; input without the cached part", () => {
    const litellm = { ...defaultLiteLLMRuntime(), providers: [testProvider()] };
    assert.deepEqual(codexTokenSource(litellm, 'sink-signin/gpt-5.5'), { kind: 'sign-in' });
    assert.deepEqual(codexTokenSource(litellm, 'sink-box-1/qwen'), {
      kind: 'provider',
      providerId: 'box-1',
    });
    assert.equal(codexTokenSource(litellm, 'sink-gone/qwen'), null);
    assert.equal(codexTokenSource(litellm, null), null);
    assert.deepEqual(
      codexTokenCounts({
        totalTokens: 1100,
        inputTokens: 1000,
        cachedInputTokens: 800,
        cacheWriteInputTokens: 50,
        outputTokens: 100,
        reasoningOutputTokens: 40,
      }),
      t(150, 800, 50, 100),
    );
  });
});

describe('Tokens on the Usage Panel', () => {
  it("a sign-in's tokens count for the account the turn began on, only while it is still signed in", () => {
    const ws = createTestWorkspace();
    try {
      const mgr = createTestSessionManager(ws, {});
      mgr.reportedLimits.setAccount('claude', 'acct-a');
      const state = {
        turn: { id: 't1' } as Turn,
        sessionId: 's1',
        turnId: 't1',
        harnessId: 'claude',
        limitsGeneration: mgr.reportedLimits.generation('claude'),
        model: null,
        harnessChatIsNew: true,
        completed: false,
      } as unknown as ActiveTurnState;
      const used = (input: number) =>
        handleConnectorEvent(mgr, state, {
          type: 'tokens_used',
          source: { kind: 'sign-in' },
          tokens: t(input),
          runningTotal: 'claude-model:opus',
        });
      used(100);
      // Reported after the turn ended: still used.
      state.completed = true;
      used(150);
      assert.equal(sumOf(mgr.tokenUsage.recent(signInTokensKey('claude', 'acct-a'))), 150);
      // Signed in as someone else since the turn began: its tokens are no one's shown.
      mgr.reportedLimits.setAccount('claude', 'acct-b');
      used(400);
      assert.equal(sumOf(mgr.tokenUsage.recent(signInTokensKey('claude', 'acct-a'))), 150);
      assert.equal(mgr.tokenUsage.recent(signInTokensKey('claude', 'acct-b')), undefined);
      handleConnectorEvent(mgr, state, {
        type: 'tokens_used',
        source: { kind: 'provider', providerId: 'box-1' },
        tokens: t(7),
      });
      assert.equal(sumOf(mgr.tokenUsage.recent(providerTokensKey('box-1'))), 7);
    } finally {
      ws.cleanup();
    }
  });

  it("cards: the signed-in account's tokens, and a provider without a plan service only when it used some", () => {
    const ws = createTestWorkspace();
    try {
      const reported = new ReportedLimits(ws.dataDir);
      reported.setAccount('claude', 'acct-a');
      const tokens = new TokenUsage(ws.dataDir);
      tokens.record({ key: signInTokensKey('claude', 'acct-a'), sessionId: 's', tokens: t(9) });
      tokens.record({ key: signInTokensKey('claude', 'acct-old'), sessionId: 's', tokens: t(99) });
      const qwen = ws.store.providers.add({
        name: 'Home box',
        type: 'own',
        formats: ['openai'],
        address: 'http://127.0.0.1:4000/v1',
        key: null,
      });
      ws.store.providers.add({
        name: 'Unused',
        type: 'own',
        formats: ['openai'],
        address: 'http://127.0.0.1:4001/v1',
        key: null,
      });
      tokens.record({ key: providerTokensKey(qwen.id), sessionId: 's', tokens: t(5) });
      const summary = buildUsageSummary({
        store: ws.store,
        harnesses: [],
        reported,
        tokens,
        signIns: [
          { harnessId: 'claude', service: 'Claude', account: { signedIn: true, account: 'a' } },
        ],
      });
      assert.deepEqual(
        summary.sources.map((s) => [
          s.kind === 'sign-in' ? s.service : s.name,
          s.kind === 'provider' ? s.reportsPlan : null,
          s.tokens?.map((h) => h.tokens.input),
        ]),
        [
          ['Claude', null, [9]],
          ['Home box', false, [5]],
        ],
      );
    } finally {
      ws.cleanup();
    }
  });

  it('a real Claude Code chat on a provider: two turns count each token once', async () => {
    const ws = createTestWorkspace();
    const opened: Array<{ closeAllProcesses: () => Promise<void> }> = [];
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
      const project = await ws.store.createNewProject('tokens');
      const stamp = new Date().toISOString();
      const session = ws.store.upsertSession({
        id: crypto.randomUUID(),
        projectId: project.id,
        harnessId: 'claude',
        title: 'Tokens',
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
      // Claude Code's result: `modelUsage` is the running total of the whole chat.
      const send = async (input: number, cached: number, output: number) => {
        const before = ws.store.getSessionTurns(session.id).length;
        fake.script = [
          {
            type: 'result',
            subtype: 'success',
            is_error: false,
            result: 'ok',
            usage: {},
            modelUsage: {
              'sink-box-1/qwen': {
                inputTokens: input,
                outputTokens: output,
                cacheReadInputTokens: cached,
                cacheCreationInputTokens: 0,
              },
            },
          },
        ];
        await mgr.sendTurn(session.id, { text: 'hello', attachments: [] });
        const until = Date.now() + 5000;
        for (;;) {
          const last = ws.store.getSessionTurns(session.id).at(-1);
          if (
            ws.store.getSessionTurns(session.id).length > before &&
            last &&
            last.status !== 'running' &&
            last.status !== 'starting'
          )
            return last;
          if (Date.now() > until) throw new Error('the turn never finished');
          await new Promise((r) => setTimeout(r, 20));
        }
      };
      assert.equal((await send(1000, 20_000, 300)).status, 'completed');
      assert.equal((await send(1500, 45_000, 500)).status, 'completed');
      const hours = mgr.tokenUsage.recent(providerTokensKey('box-1'));
      const total = (hours ?? []).reduce(
        (n, h) => ({
          input: n.input + h.tokens.input,
          cacheRead: n.cacheRead + h.tokens.cacheRead,
          output: n.output + h.tokens.output,
        }),
        { input: 0, cacheRead: 0, output: 0 },
      );
      assert.deepEqual(total, { input: 1500, cacheRead: 45_000, output: 500 });
    } finally {
      for (const c of opened) await c.closeAllProcesses().catch(() => undefined);
      ws.cleanup();
    }
  });
});
