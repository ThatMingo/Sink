import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createCodexCapabilities } from '../src/connectors/codex/capabilities.js';
import { codexModelRoute } from '../src/connectors/codex/connector.js';
import type { CodexRuntime } from '../src/connectors/codex/runtime.js';
import {
  buildCodexChildEnv,
  buildCodexModelCatalog,
  ensureCodexConfigToml,
  getCodexHomeDir,
  resetCodexBaseInstructionsCache,
} from '../src/connectors/codex-rpc.js';
import { passKeys } from '../src/connectors/harness-providers.js';
import type { HarnessProvider, LiteLLMRuntimeConfig } from '../src/connectors/types.js';
import { createTestWorkspace, defaultLiteLLMRuntime } from './test-helpers.js';
import { withEnv, writeFakeCodex } from './fake-harnesses.js';
import { createCodexConnector } from '../src/connectors/codex.js';

// Going public, step 7b (PROVIDERS.md "Harnesses and providers"): Codex uses every OpenAI-compatible provider in
// Settings → Providers, one per chat, each as its own Codex provider with its key only in Codex's environment.

const box: HarnessProvider = {
  id: 'box-1',
  name: 'Home "box"',
  type: 'own',
  address: 'http://10.0.0.5:8000',
  key: 'box-secret-key',
  localModels: true,
  offline: false,
  answered: true,
  responsesApi: true,
  models: { openai: [{ name: 'org/qwen-32b', contextWindow: 32768 }] },
};
const keyless: HarnessProvider = {
  ...box,
  id: 'open-2',
  name: 'Open box',
  key: null,
  responsesApi: false,
  models: { openai: [{ name: 'llama' }] },
};
const away: HarnessProvider = {
  ...box,
  id: 'away-3',
  name: 'Away',
  offline: true,
  answered: false,
  models: { openai: [{ name: 'gpt-x' }] },
};

function runtime(providers: HarnessProvider[]): LiteLLMRuntimeConfig {
  return defaultLiteLLMRuntime({ providers });
}

function fakeCodex(dir: string): string {
  const bin = path.join(dir, 'codex.mjs');
  fs.writeFileSync(
    bin,
    `#!/usr/bin/env node
if (process.argv[2] === 'debug' && process.argv[3] === 'models') {
  console.log(JSON.stringify({ models: [{ base_instructions: 'native' }] }));
  process.exit(0);
}
process.exit(0);
`,
    { mode: 0o755 },
  );
  return bin;
}

describe("Codex's settings file is the owner's (GPT's second M3 re-check)", () => {
  it("GPT's case: a profile in config.toml survives Sink starting Codex, and Sink's settings reach Codex", async () => {
    const ws = createTestWorkspace();
    try {
      resetCodexBaseInstructionsCache();
      const fake = writeFakeCodex(ws, { results: { 'account/read': { account: null } } });
      const home = getCodexHomeDir(ws.dataDir);
      fs.mkdirSync(home, { recursive: true });
      const file = path.join(home, 'config.toml');
      const owners = '[profiles.personal]\nmodel="my-model"\n';
      fs.writeFileSync(file, owners);
      await withEnv({ CODEX_BIN: fake.bin }, async () => {
        const litellm = runtime([box]);
        const codex = createCodexConnector({
          dataDir: ws.dataDir,
          harnessesDir: ws.harnessesDir,
          litellm: () => litellm,
        });
        await syncAndRead(codex, ws.dataDir);
        const card = await codex.checkHealth(litellm);
        assert.ok(!card.warnings.some((w) => w.id === 'codex-old-settings'));
      });
      assert.equal(fs.readFileSync(file, 'utf8'), owners);
      const server = fake.starts().find((args) => args.includes('app-server'));
      assert.ok(server, JSON.stringify(fake.starts()));
      assert.deepEqual(server.slice(-2), ['app-server', '--stdio']);
      assert.ok(server.includes('model_providers.sink-box-1.env_key="SINK_PROVIDER_KEY_BOX_1"'));
    } finally {
      resetCodexBaseInstructionsCache();
      ws.cleanup();
    }
  });

  it("says on Codex's card that an older Sink may have written its settings file, and leaves the file as it is", async () => {
    const ws = createTestWorkspace();
    try {
      resetCodexBaseInstructionsCache();
      const fake = writeFakeCodex(ws);
      const home = getCodexHomeDir(ws.dataDir);
      fs.mkdirSync(home, { recursive: true });
      const file = path.join(home, 'config.toml');
      const old = '# Managed by Sink Web (isolated CODEX_HOME)\nsandbox_mode = "workspace-write"\n';
      fs.writeFileSync(file, old);
      await withEnv({ CODEX_BIN: fake.bin }, async () => {
        const litellm = runtime([box]);
        const codex = createCodexConnector({
          dataDir: ws.dataDir,
          harnessesDir: ws.harnessesDir,
          litellm: () => litellm,
        });
        const card = await codex.checkHealth(litellm);
        const note = card.warnings.find((w) => w.id === 'codex-old-settings');
        assert.match(note?.detail ?? '', /may have written/);
      });
      assert.equal(fs.readFileSync(file, 'utf8'), old);
    } finally {
      resetCodexBaseInstructionsCache();
      ws.cleanup();
    }
  });
});

/** Sink's settings sync, then a question to a Codex it starts (its sign-in). */
async function syncAndRead(codex: ReturnType<typeof createCodexConnector>, dataDir: string) {
  await codex.signIn?.read({ dataDir }).catch(() => undefined);
}

describe("step 7b: Codex's providers", () => {
  it('writes one Codex provider per OpenAI-compatible provider, at its gateway door, keys only by name', async () => {
    const ws = createTestWorkspace();
    try {
      resetCodexBaseInstructionsCache();
      const home = path.join(ws.dataDir, 'codex-home');
      const r = runtime([box, keyless]);
      const gw = await r.gateway.address();
      const { configArgs } = await ensureCodexConfigToml(home, r, {
        binPath: fakeCodex(ws.rootDir),
        dataDir: ws.dataDir,
      });
      // Sink's settings go on Codex's command line (`-c key=value`), never into config.toml.
      assert.ok(!fs.existsSync(path.join(home, 'config.toml')));
      const settings = configArgs.filter((_, i) => configArgs[i - 1] === '-c');
      assert.equal(settings.length * 2, configArgs.length);
      // No default provider and no `litellm` entry: LiteLLM is one of the providers (step 10).
      assert.ok(!settings.some((s) => /^model_provider=|model_providers\.litellm\./.test(s)));
      for (const setting of [
        'model_providers.sink-box-1.name="Home \\"box\\""',
        `model_providers.sink-box-1.base_url="${gw}/gw/p/box-1/openai"`,
        'model_providers.sink-box-1.wire_api="responses"',
        'model_providers.sink-box-1.env_key="SINK_PROVIDER_KEY_BOX_1"',
        // A provider without a key gets the pass too: the gateway wants it for every provider (M3).
        'model_providers.sink-open-2.env_key="SINK_PROVIDER_KEY_OPEN_2"',
        // A local model may be silent for 30 minutes (the audit of 2026-12-27, fault 4).
        'model_providers.sink-box-1.stream_idle_timeout_ms=1800000',
      ])
        assert.ok(settings.includes(setting), `${setting} in ${settings.join(' ')}`);
      const all = configArgs.join(' ');
      assert.ok(!all.includes('secret-key'), 'no key on the command line agents can read');
      assert.ok(
        !all.includes('10.0.0.5'),
        "no provider's own address either: Codex goes through the gateway",
      );
    } finally {
      resetCodexBaseInstructionsCache();
      ws.cleanup();
    }
  });

  it("puts the providers' models in Codex's catalog by their own names, with their sizes", () => {
    const { slugs, catalog } = buildCodexModelCatalog(runtime([box, keyless]), 'native', [
      'sink-box-1/org/qwen-32b',
    ]);
    assert.deepEqual(slugs, ['llama', 'org/qwen-32b']);
    const qwen = catalog.models.find((m) => m.slug === 'org/qwen-32b');
    assert.equal(qwen?.context_window, 32768);
  });

  it("hands Codex its pass in each provider's key variable, never a provider's key", () => {
    const env = buildCodexChildEnv({
      codexHome: '/tmp/codex-home',
      dataDir: '/tmp/data',
      providerKeys: passKeys([box, keyless], 'openai', 'sink-pass-x'),
      sourceEnv: {},
    });
    assert.equal(env.SINK_PROVIDER_KEY_BOX_1, 'sink-pass-x');
    assert.equal(env.SINK_PROVIDER_KEY_OPEN_2, 'sink-pass-x');
    assert.ok(!JSON.stringify(env).includes('box-secret-key'));
    assert.equal(env.LITELLM_API_KEY, undefined);
  });

  it('offers each provider as its own group, saying when it is offline or has no Responses API', () => {
    const codex = {
      cachedCodexModels: [],
      cachedSkills: [],
      sandboxStarts: null,
    } as unknown as CodexRuntime;
    const caps = createCodexCapabilities(codex).buildCapabilitiesSnapshot(
      runtime([box, keyless, away]),
    );
    const pick = (id: string) => caps.models.find((m) => m.id === id);
    assert.equal(pick('mac-oai/qwen'), undefined, 'no plain LiteLLM names');
    assert.equal(pick('sink-box-1/org/qwen-32b')?.group, 'Home "box" · Your own server');
    assert.equal(pick('sink-box-1/org/qwen-32b')?.description, undefined);
    assert.equal(
      pick('sink-open-2/llama')?.description,
      "Open box didn't offer the Responses API that Codex needs",
    );
    assert.equal(pick('sink-away-3/gpt-x')?.description, 'Away is offline');
  });

  it("sends a chat's model to its provider, and refuses a provider that is gone or a plain name", () => {
    const rt = runtime([box]);
    assert.deepEqual(codexModelRoute(rt, 'sink-box-1/org/qwen-32b'), {
      provider: 'sink-box-1',
      model: 'org/qwen-32b',
    });
    assert.throws(
      () => codexModelRoute(rt, 'mac-oai/qwen'),
      /was chosen before LiteLLM became one/,
    );
    assert.throws(() => codexModelRoute(rt, null), /No model is chosen for this chat/);
    assert.throws(
      () => codexModelRoute({ ...rt, providers: [] }, null),
      /has no models to run on yet/,
    );
    assert.throws(() => codexModelRoute(rt, 'sink-gone-9/x'), /no longer in Settings → Providers/);
  });
});
