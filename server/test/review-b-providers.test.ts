import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { claudeModelRoute } from '../src/connectors/claude/models.js';
import { createCodexConnector } from '../src/connectors/codex.js';
import { codexModelRoute } from '../src/connectors/codex/connector.js';
import { createPiConnector } from '../src/connectors/pi.js';
import type {
  HarnessConnector,
  HarnessProvider,
  LiteLLMRuntimeConfig,
} from '../src/connectors/types.js';
import { ModelGateway } from '../src/model-gateway.js';
import { turnContext, withEnv, writeFakePi } from './fake-harnesses.js';
import { createTestWorkspace, defaultLiteLLMRuntime, type TestWorkspace } from './test-helpers.js';

// Review checkpoint B, findings 1, 2, 12 and 14 (docs/WORK/REVIEW-B.md): the harnesses follow edits in Settings →
// Providers, a chat's provider and model are compared both, and a harness that works through a provider says so. Each
// test failed on the code the review read (master cea63ac).

const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 300; i += 1) {
    if (check()) return;
    await tick(10);
  }
  assert.fail(`Timed out waiting for ${what}`);
}

const opened: Array<{ closeAllProcesses: () => Promise<void> }> = [];
function closeLater<T extends { closeAllProcesses: () => Promise<void> }>(connector: T): T {
  opened.push(connector);
  return connector;
}
after(async () => {
  for (const c of opened) await c.closeAllProcesses().catch(() => undefined);
});

async function withWorkspace(run: (ws: TestWorkspace) => Promise<void>): Promise<void> {
  const ws = createTestWorkspace();
  try {
    await run(ws);
  } finally {
    ws.cleanup();
  }
}

const box = (over: Partial<HarnessProvider> = {}): HarnessProvider => ({
  id: 'box-1',
  name: 'Home box',
  type: 'own',
  address: 'http://10.0.0.5:8000',
  key: 'box-secret-key-one',
  localModels: true,
  offline: false,
  answered: true,
  responsesApi: null,
  models: { openai: [{ name: 'llama' }] },
  ...over,
});

function piFor(ws: TestWorkspace): HarnessConnector {
  return closeLater(
    createPiConnector({
      dataDir: ws.dataDir,
      harnessesDir: ws.harnessesDir,
      litellm: () => defaultLiteLLMRuntime(),
    }),
  );
}

const allow = { permissionModes: { piPermissions: 'allow' as const } };

/** Settings as Sink gives them over time: one gateway for the whole run, the providers as they are now. */
function changingProviders(): { now: (p: HarnessProvider[]) => LiteLLMRuntimeConfig } {
  let providers: HarnessProvider[] = [];
  const gateway = new ModelGateway({ providers: () => providers });
  return {
    now: (p) => {
      providers = p;
      return defaultLiteLLMRuntime({ providers: p, gateway });
    },
  };
}

describe('Review B 1 and 12: Pi follows the providers', () => {
  it('B1: a Pi started with old models is not used again; a new key or address needs no new Pi (M3)', () =>
    withWorkspace(async (ws) => {
      const fake = writeFakePi(ws);
      await withEnv({ SINK_PI_BIN: fake.bin }, async () => {
        const pi = piFor(ws);
        const project = await ws.store.createNewProject('b1');
        const settings = changingProviders();
        const send = (p: HarnessProvider) =>
          pi.sendTurn(
            turnContext(ws, project, {
              ...allow,
              model: 'sink-box-1/llama',
              litellm: settings.now([p]),
            }),
          );
        await send(box());
        const first = pi.listRunningProcesses().map((p) => p.processId);
        assert.equal(first.length, 1);
        // The gateway adds the key and address Settings has now to each call: the same Pi goes on.
        await send(box({ key: 'box-secret-key-two', address: 'http://10.0.0.6:8000' }));
        assert.deepEqual(
          pi.listRunningProcesses().map((p) => p.processId),
          first,
        );
        // Pi reads its models only when it starts: a new model list needs a new Pi.
        await send(box({ models: { openai: [{ name: 'llama' }, { name: 'qwen' }] } }));
        const now = pi.listRunningProcesses().map((p) => p.processId);
        assert.ok(!now.includes(first[0]), 'the Pi with the old models is gone');
      });
    }));

  it('B1: a model of a removed provider is refused, not asked of the running Pi', () =>
    withWorkspace(async (ws) => {
      const fake = writeFakePi(ws);
      await withEnv({ SINK_PI_BIN: fake.bin }, async () => {
        const pi = piFor(ws);
        const project = await ws.store.createNewProject('b1b');
        await pi.sendTurn(
          turnContext(ws, project, {
            ...allow,
            model: 'sink-box-1/llama',
            litellm: defaultLiteLLMRuntime({ providers: [box()] }),
          }),
        );
        const prompts = () => fake.sent().filter((m) => m.type === 'prompt').length;
        assert.equal(prompts(), 1);
        await assert.rejects(
          pi.sendTurn(
            turnContext(ws, project, {
              ...allow,
              model: 'sink-box-1/llama',
              litellm: defaultLiteLLMRuntime({ providers: [] }),
            }),
          ),
          /no longer in Settings → Providers/,
        );
        assert.equal(prompts(), 1, 'the message did not go out');
      });
    }));

  it("B12: from a provider model to another provider's model of the same short name, Pi switches", () =>
    withWorkspace(async (ws) => {
      const fake = writeFakePi(ws);
      await withEnv({ SINK_PI_BIN: fake.bin }, async () => {
        const pi = piFor(ws);
        const project = await ws.store.createNewProject('b12');
        const litellm = defaultLiteLLMRuntime({ providers: [box(), box({ id: 'other' })] });
        await pi.sendTurn(
          turnContext(ws, project, { ...allow, model: 'sink-box-1/llama', litellm }),
        );
        await pi.sendTurn(
          turnContext(ws, project, { ...allow, model: 'sink-other/llama', litellm }),
        );
        const switches = fake
          .sent()
          .filter((m) => m.type === 'set_model')
          .map((m) => `${String(m.provider)}/${String(m.modelId)}`);
        assert.deepEqual(switches, ['sink-box-1/llama', 'sink-other/llama']);
      });
    }));

  it('B12 re-check: a name starting with "sink-" is always a provider\'s; its provider gone, the chat says so', () => {
    const litellm = defaultLiteLLMRuntime({ providers: [box()] });
    assert.throws(
      () => codexModelRoute(litellm, 'sink-team/qwen'),
      /no longer in Settings → Providers/,
    );
  });
});

/** A `codex app-server` that writes the provider key (its gateway pass) it was started with, and keeps every turn running. */
function writeHoldingCodex(ws: TestWorkspace): { bin: string; keys: () => string[] } {
  const bin = path.join(ws.rootDir, 'holding-codex.mjs');
  const keysFile = path.join(ws.rootDir, 'codex-keys.log');
  fs.writeFileSync(keysFile, '');
  fs.writeFileSync(
    bin,
    `#!/usr/bin/env node
import fs from 'node:fs';
import readline from 'node:readline';
if (process.argv[2] === 'debug') { console.log(JSON.stringify({ models: [{ base_instructions: 'native' }] })); process.exit(0); }
if (process.argv[2] === 'sandbox') process.exit(0);
fs.appendFileSync(${JSON.stringify(keysFile)}, (process.env.SINK_PROVIDER_KEY_BOX_1 ?? '-') + '\\n');
let n = 0;
const out = (o) => console.log(JSON.stringify({ jsonrpc: '2.0', ...o }));
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let msg; try { msg = JSON.parse(line); } catch { return; }
  if (msg.id === undefined || !msg.method) return;
  n += 1;
  if (msg.method === 'initialize') out({ id: msg.id, result: { serverInfo: { name: 'codex', version: '0.175.0' } } });
  else if (msg.method === 'thread/start') out({ id: msg.id, result: { thread: { id: 'thr-' + process.pid + '-' + n } } });
  else if (msg.method === 'turn/start') out({ id: msg.id, result: { turn: { id: 'turn-' + n } } });
  else if (msg.method === 'turn/interrupt') {
    out({ id: msg.id, result: {} });
    out({ method: 'turn/completed', params: { threadId: msg.params.threadId, turn: { id: msg.params.turnId, status: 'interrupted' } } });
  } else out({ id: msg.id, result: {} });
});
`,
    { mode: 0o755 },
  );
  return {
    bin,
    keys: () => fs.readFileSync(keysFile, 'utf8').split('\n').filter(Boolean),
  };
}

describe('Review B 2: Codex and a changed provider while another chat works', () => {
  it('B2: a new chat gets a Codex with the new models, while the busy one keeps going', () =>
    withWorkspace(async (ws) => {
      const fake = writeHoldingCodex(ws);
      await withEnv({ CODEX_BIN: fake.bin }, async () => {
        const codex = closeLater(
          createCodexConnector({
            dataDir: ws.dataDir,
            harnessesDir: ws.harnessesDir,
            litellm: () => defaultLiteLLMRuntime(),
          }),
        );
        const project = await ws.store.createNewProject('b2');
        const settings = changingProviders();
        const one = new AbortController();
        const two = new AbortController();
        const first = codex.sendTurn(
          turnContext(ws, project, {
            sessionId: 's1',
            model: 'sink-box-1/llama',
            signal: one.signal,
            litellm: settings.now([box()]),
          }),
        );
        await waitFor(() => fake.keys().length === 1, 'the first Codex');
        await tick(200);
        const second = codex.sendTurn(
          turnContext(ws, project, {
            sessionId: 's2',
            model: 'sink-box-1/llama',
            signal: two.signal,
            litellm: settings.now([
              box({ models: { openai: [{ name: 'llama' }, { name: 'qwen' }] } }),
            ]),
          }),
        );
        await tick(1500);
        const keys = fake.keys();
        assert.equal(codex.listRunningProcesses().length, 2);
        one.abort();
        await Promise.allSettled([first]);
        // The old program, with the old models, closes once its turn has ended.
        await waitFor(() => codex.listRunningProcesses().length === 1, 'the old Codex to close');
        two.abort();
        await Promise.allSettled([second]);
        // Each program got its own gateway pass, never the provider's key.
        assert.equal(keys.length, 2);
        for (const k of keys) assert.match(k, /^sink-pass-/);
        assert.notEqual(keys[0], keys[1]);
      });
    }));
});

describe('Review B 12: the other harnesses read a name starting with "sink-" the same way', () => {
  it('Claude Code: a name starting with "sink-" whose provider is gone says so', () => {
    const litellm = defaultLiteLLMRuntime();
    assert.throws(
      () => claudeModelRoute('sink-team/claude', litellm),
      /no longer in Settings → Providers/,
    );
  });
});

describe('Review B 14: a harness that works through a provider says so', () => {
  it('Pi with a working provider is connected; with an offline one that never listed a model it is not', () =>
    withWorkspace(async (ws) => {
      const fake = writeFakePi(ws);
      await withEnv({ SINK_PI_BIN: fake.bin }, async () => {
        const pi = piFor(ws);
        const on = await pi.checkHealth(defaultLiteLLMRuntime({ providers: [box()] }));
        assert.equal(on.connectionState, 'connected', on.disconnectReason);
        const off = await pi.checkHealth(
          defaultLiteLLMRuntime({
            providers: [box({ offline: true, answered: false, models: { openai: [] } })],
          }),
        );
        assert.equal(off.connectionState, 'disconnected');
      });
    }));
});
