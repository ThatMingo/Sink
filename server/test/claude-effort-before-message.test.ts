// The owner, 2026-12-22: the effort slider for a provider's model in Claude Code must be there before the first
// message. Sink asks Claude Code for the levels when the model and effort picker shows a model without them: Claude
// Code starts, answers and is closed, with no message sent and no model asked.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { createClaudeConnector } from '../src/connectors/claude.js';
import type { HarnessConnector } from '../src/connectors/types.js';
import { fakeClaudeSdkEntry, turnContext, writeFakeClaudeSdk } from './fake-harnesses.js';
import {
  createTestSessionManager,
  createTestWorkspace,
  defaultLiteLLMRuntime,
  testProvider,
  useTestProviders,
  type TestWorkspace,
} from './test-helpers.js';

const QWEN = 'sink-box-1/qwen';
const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface AskState {
  asks: Array<{ model?: string; settingSources?: string[]; env: Record<string, string> }>;
  /** What Claude Code does when asked: answers, says nothing, or fails. */
  answer: 'levels' | 'silent' | 'fail';
}

async function withClaude(
  run: (t: {
    ws: TestWorkspace;
    claude: HarnessConnector;
    fake: ReturnType<typeof writeFakeClaudeSdk>;
    state: AskState;
    qwen: () => Promise<{ effortLevels?: { id: string }[]; effortPendingReason?: string }>;
    litellm: ReturnType<typeof defaultLiteLLMRuntime>;
  }) => Promise<void>,
): Promise<void> {
  const ws = createTestWorkspace();
  const fake = writeFakeClaudeSdk(ws);
  const state = fake as unknown as AskState;
  state.asks = [];
  state.answer = 'levels';
  const sdk = fakeClaudeSdkEntry(ws);
  const text = fs.readFileSync(sdk, 'utf8');
  const from = 'gen.supportedModels = async () => [];';
  assert.ok(text.includes(from));
  fs.writeFileSync(
    sdk,
    text.replace(
      from,
      `gen.supportedModels = async () => {
        state.asks.push({ model: options.model, settingSources: options.settingSources, env: options.env });
        if (state.answer === 'fail') throw new Error('no answer');
        if (state.answer === 'silent') await new Promise(() => {});
        return [{ value: 'default', resolvedModel: options.model, supportsEffort: true, supportedEffortLevels: ${JSON.stringify(LEVELS)} }];
      };`,
    ),
  );
  const litellm = defaultLiteLLMRuntime({ providers: [testProvider()] });
  const claude = createClaudeConnector({
    dataDir: ws.dataDir,
    harnessesDir: ws.harnessesDir,
    litellm: () => litellm,
    sdkEntryForTests: sdk,
  } as Parameters<typeof createClaudeConnector>[0]);
  const qwen = async () =>
    (await claude.getCapabilities!(litellm, { dataDir: ws.dataDir })).models.find(
      (m) => m.id === QWEN,
    )!;
  try {
    await run({ ws, claude, fake, state, qwen, litellm });
  } finally {
    await claude.closeAllProcesses();
    ws.cleanup();
  }
}

describe("a provider's model in Claude Code has its effort levels before the first message", () => {
  it('asks Claude Code without a message, says so meanwhile, and shows the levels', () =>
    withClaude(async ({ claude, fake, state, qwen, litellm }) => {
      const asked = claude.askModelEffort!(QWEN, litellm);
      assert.ok(asked);
      assert.match((await qwen()).effortPendingReason ?? '', /asking Claude Code/);
      await asked;
      const after = await qwen();
      assert.deepEqual(
        after.effortLevels?.map((l) => l.id),
        LEVELS,
      );
      assert.equal(after.effortPendingReason, undefined);
      assert.equal(fake.sent.length, 0, 'no message was sent');
      assert.equal(claude.listRunningProcesses().length, 0, 'nothing keeps running');
      assert.equal(state.asks[0].model, QWEN);
      assert.deepEqual(state.asks[0].settingSources, [], "none of the user's add-ons start");
    }));

  it("gives that Claude Code a pass, never the provider's key, and ends the pass", () =>
    withClaude(async ({ claude, state, litellm }) => {
      await claude.askModelEffort!(QWEN, litellm);
      const { env } = state.asks[0];
      assert.ok(!JSON.stringify(env).includes('sk-box-test-key'));
      assert.ok(env.ANTHROPIC_API_KEY);
      const res = await fetch(`${env.ANTHROPIC_BASE_URL}/v1/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY },
        body: JSON.stringify({ model: QWEN, max_tokens: 1, messages: [] }),
      });
      assert.equal(res.status, 401, 'the pass no longer opens the gateway');
    }));

  it('asks once per model, also when two screens ask at the same time', () =>
    withClaude(async ({ claude, state, litellm }) => {
      await Promise.all([
        claude.askModelEffort!(QWEN, litellm),
        claude.askModelEffort!(QWEN, litellm),
      ]);
      assert.equal(state.asks.length, 1);
      assert.equal(claude.askModelEffort!(QWEN, litellm), null, 'known now');
    }));

  it('asks nothing for a sign-in model or a model no provider has', () =>
    withClaude(async ({ claude, state, litellm }) => {
      for (const model of ['sink-signin/opus', 'sink-gone/qwen', 'qwen'])
        assert.equal(claude.askModelEffort!(model, litellm), null, model);
      assert.equal(state.asks.length, 0);
    }));

  it('without an answer the levels still come with the first message, and it can be asked again', () =>
    withClaude(async ({ ws, claude, state, qwen, litellm }) => {
      state.answer = 'fail';
      await claude.askModelEffort!(QWEN, litellm);
      assert.match((await qwen()).effortPendingReason ?? '', /with the first message/);
      state.answer = 'levels';
      const project = await ws.store.createNewProject('after-failed-ask');
      await claude.sendTurn(turnContext(ws, project, { model: QWEN, litellm }));
      await wait(50);
      assert.equal((await qwen()).effortLevels?.length, LEVELS.length);
    }));

  it('closing the harness ends an ask that gets no answer', () =>
    withClaude(async ({ claude, state, litellm }) => {
      state.answer = 'silent';
      const asked = claude.askModelEffort!(QWEN, litellm);
      for (let i = 0; i < 100 && state.asks.length === 0; i++) await wait(20);
      assert.equal(state.asks.length, 1);
      await claude.closeAllProcesses();
      await asked;
    }));

  it('sends the screens the new lists while it asks and once it has the levels', () =>
    withClaude(async ({ ws, claude }) => {
      useTestProviders(ws);
      const sm = createTestSessionManager(ws, { claude } as never);
      const seen: string[] = [];
      const broadcast = sm.broadcast.bind(sm);
      sm.broadcast = (ev) => {
        if (ev.type === 'capabilities_updated') {
          const m = ev.capabilities.models.find((x) => x.id === QWEN);
          seen.push(m?.effortPendingReason ? 'asking' : `${m?.effortLevels?.length} levels`);
        }
        broadcast(ev);
      };
      await sm.askModelEffort('claude', QWEN);
      assert.deepEqual(seen, ['asking', '5 levels']);
      assert.equal(
        ws.store.getAllCapabilities().claude.models.find((m) => m.id === QWEN)?.supportsEffort,
        true,
      );
    }));

  it('the real Claude Code answers, and the model server gets no request', async (t) => {
    const ws = createTestWorkspace();
    let requests = 0;
    const server = http.createServer((_req, res) => {
      requests += 1;
      res.writeHead(404).end('{}');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const litellm = defaultLiteLLMRuntime({ providers: [testProvider({ address })] });
    const claude = createClaudeConnector({
      dataDir: ws.dataDir,
      harnessesDir: ws.harnessesDir,
      litellm: () => litellm,
    } as Parameters<typeof createClaudeConnector>[0]);
    try {
      if (!process.env.SINK_TEST_REAL_CLAUDE) return t.skip('SINK_TEST_REAL_CLAUDE is not set');
      await claude.askModelEffort!(QWEN, litellm);
      const caps = await claude.getCapabilities!(litellm, { dataDir: ws.dataDir });
      const qwen = caps.models.find((m) => m.id === QWEN);
      assert.deepEqual(
        qwen?.effortLevels?.map((l) => l.id),
        LEVELS,
      );
      assert.equal(requests, 0);
    } finally {
      await claude.closeAllProcesses();
      server.close();
      ws.cleanup();
    }
  });
});
