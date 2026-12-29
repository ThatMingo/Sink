import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { getSinkGeneratedDir } from '../src/agents/paths.js';
import { buildDshOverlay, createDshConnector, DSH_PACKAGE } from '../src/connectors/dsh.js';
import type { HarnessProvider, LiteLLMRuntimeConfig } from '../src/connectors/types.js';
import { ModelGateway } from '../src/model-gateway.js';
import { createTestWorkspace, defaultLiteLLMRuntime } from './test-helpers.js';

// Going public, step 7c (PROVIDERS.md "Harnesses and providers"): dsh gets every OpenAI-compatible provider in
// Settings → Providers as its own dsh provider. Real dsh 0.2.2 was checked with two stand-in servers: each got its own
// key, and a chat moved from one provider's model to the other's. Since M3 each provider is its door in Sink's model
// gateway and dsh's environment holds its gateway pass, never a provider's key.

const here = path.dirname(fileURLToPath(import.meta.url));

const box: HarnessProvider = {
  id: 'box-1',
  name: 'Home box',
  type: 'own',
  address: 'http://10.0.0.5:8000',
  key: 'box-secret-key',
  localModels: true,
  offline: false,
  answered: true,
  responsesApi: null,
  models: { openai: [{ name: 'org/qwen-32b', contextWindow: 32768, maxOutputTokens: 4096 }] },
};
const open: HarnessProvider = {
  ...box,
  id: 'open-2',
  name: 'No key',
  address: 'https://api.example.com/api/v1',
  key: '',
  models: { openai: [{ name: 'gpt-x' }] },
};
const empty: HarnessProvider = { ...box, id: 'empty-3', models: { openai: [] } };
const anthropicOnly: HarnessProvider = {
  ...box,
  id: 'anth-4',
  models: { anthropic: [{ name: 'claude-x' }] },
};
const gateway: HarnessProvider = { ...box, id: 'gw', name: 'LiteLLM' };

function runtime(overrides: Partial<LiteLLMRuntimeConfig>): LiteLLMRuntimeConfig {
  return defaultLiteLLMRuntime(overrides);
}

const GW = 'http://127.0.0.1:1';

const providersOf = (overlay: string | null) =>
  (JSON.parse(overlay!) as { id: string; config: { providers: Record<string, any> } }[])[0];

describe("step 7c: dsh's providers", () => {
  it('names each provider sink-<id>, at its gateway door, with its key only by the name of its variable', () => {
    const entry = providersOf(
      buildDshOverlay(runtime({ providers: [box, open, empty, anthropicOnly, gateway] }), GW),
    );
    assert.equal(entry.id, 'llm-pi-ai');
    // No provider without OpenAI-format models; the LiteLLM provider is one of them like any other (step 10b).
    assert.deepEqual(Object.keys(entry.config.providers), ['sink-box-1', 'sink-open-2', 'sink-gw']);
    assert.deepEqual(entry.config.providers['sink-box-1'], {
      displayName: 'Home box',
      api: 'openai-completions',
      baseURL: `${GW}/gw/p/box-1/openai`,
      apiKeyEnv: 'SINK_PROVIDER_KEY_BOX_1',
      compat: { supportsStore: false },
      models: [{ id: 'org/qwen-32b', contextWindow: 32768, maxTokens: 4096 }],
    });
    assert.equal(entry.config.providers['sink-open-2'].baseURL, `${GW}/gw/p/open-2/openai`);
    // A provider without a key gets the pass too: the gateway wants it for every provider.
    assert.equal(entry.config.providers['sink-open-2'].apiKeyEnv, 'SINK_PROVIDER_KEY_OPEN_2');
    assert.equal(JSON.stringify(entry).includes('box-secret-key'), false);
    assert.equal(JSON.stringify(entry).includes('10.0.0.5'), false);
  });

  it('has no separate LiteLLM entry, and nothing when no one lists models', () => {
    const entry = providersOf(buildDshOverlay(runtime({ providers: [box] }), GW));
    assert.deepEqual(Object.keys(entry.config.providers), ['sink-box-1']);
    assert.equal(buildDshOverlay(runtime({ providers: [empty, anthropicOnly] }), GW), null);
  });

  it('hands dsh its pass and says when providers changed after dsh started', async () => {
    const ws = createTestWorkspace();
    const bin = path.join(ws.harnessesDir, 'node_modules', '.bin');
    const pkg = path.join(ws.harnessesDir, 'node_modules', ...DSH_PACKAGE.split('/'));
    fs.mkdirSync(bin, { recursive: true });
    fs.mkdirSync(pkg, { recursive: true });
    fs.writeFileSync(
      path.join(pkg, 'package.json'),
      JSON.stringify({ name: DSH_PACKAGE, version: '1.2.3' }),
    );
    fs.writeFileSync(
      path.join(bin, 'dsh'),
      `#!/bin/sh\nexec "${process.execPath}" "${path.join(here, 'fake-dsh.mjs')}" "$@"\n`,
      { mode: 0o755 },
    );
    const server = net.createServer();
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;
    await new Promise((r) => server.close(r));

    // One gateway for the whole run, as Sink has (its address is in the overlay).
    let providers: HarnessProvider[] = [box];
    const door = new ModelGateway({ providers: () => providers });
    let current = runtime({ providers, gateway: door });
    const use = (list: HarnessProvider[]) => {
      providers = list;
      current = runtime({ providers, gateway: door });
    };
    const dsh = createDshConnector({
      dataDir: ws.dataDir,
      harnessesDir: ws.harnessesDir,
      port,
      litellm: () => current,
    });
    // GitHub for its agents' Git commands, through Sink, while dsh runs.
    const gitPasses = new Set<string>();
    dsh.openAgentGit = async () => {
      gitPasses.add('x');
      return {
        env: { GIT_CONFIG_COUNT: '7' },
        pass: 'x',
        revoke: () => void gitPasses.delete('x'),
      };
    };
    const warnings = async () => (await dsh.checkHealth(current)).warnings.map((w) => w.id).sort();
    // dsh's own folder with the owner's files in it: Sink leaves every byte as it is (GPT's last M3 check, C3; the
    // same check for Pi and Codex is in harness-folders-untouched.test.ts). `started.json` is the stand-in's own.
    const dshHome = path.join(ws.dataDir, 'harness-home/dsh');
    const own = {
      'config.yaml': 'providers:\n  mine: { number: 9007199254740993 }\n',
      'profiles/web/mine.yaml': '# my own page\n',
      'providers-overlay.yaml': "named like a file of Sink's\n",
    };
    for (const [name, text] of Object.entries(own)) {
      fs.mkdirSync(path.dirname(path.join(dshHome, name)), { recursive: true });
      fs.writeFileSync(path.join(dshHome, name), text);
    }
    const filesThere = () =>
      Object.fromEntries(
        fs
          .readdirSync(dshHome, { recursive: true, withFileTypes: true })
          .filter((e) => e.isFile() && e.name !== 'started.json')
          .map((e) => path.join(e.parentPath, e.name))
          .map((f) => [path.relative(dshHome, f), fs.readFileSync(f, 'utf8')]),
      );
    try {
      assert.deepEqual(await warnings(), []);
      await dsh.openWebUi('sink.example:443');
      assert.deepEqual(filesThere(), own);
      const started = JSON.parse(
        fs.readFileSync(path.join(ws.dataDir, 'harness-home/dsh/started.json'), 'utf8'),
      ) as { args: string[]; env: Record<string, string> };
      assert.match(started.env.SINK_PROVIDER_KEY_BOX_1, /^sink-pass-/);
      assert.equal(started.env.GIT_CONFIG_COUNT, '7');
      assert.equal(gitPasses.size, 1);
      assert.equal(JSON.stringify(started.env).includes('box-secret-key'), false);
      const overlayFile = started.args[started.args.indexOf('--patch') + 1];
      // In Sink's own folder for generated files, never in dsh's (GPT's fourth M3 re-check).
      assert.ok(overlayFile.startsWith(getSinkGeneratedDir(ws.dataDir) + path.sep), overlayFile);
      const overlay = fs.readFileSync(overlayFile, 'utf8');
      assert.equal(overlay.includes('box-secret-key'), false);
      assert.ok(overlay.includes('"sink-box-1"'));
      assert.deepEqual(await warnings(), []);
      assert.equal(door.passCount, 1);

      // A new key or address: the gateway uses it on the next call, dsh needs no new start.
      use([{ ...box, key: 'new-key', address: 'http://10.0.0.6:8000' }]);
      assert.deepEqual(await warnings(), []);
      // A new provider: dsh reads its providers only when it starts.
      use([box, open]);
      assert.deepEqual(await warnings(), ['dsh-providers-changed']);
      use([]);
      assert.deepEqual(await warnings(), ['dsh-no-models', 'dsh-providers-changed']);
      use([box]);
      assert.deepEqual(await warnings(), []);

      // Closed: its pass stops working.
      for (const p of dsh.listRunningProcesses()) await dsh.closeProcess(p.processId);
      assert.equal(door.passCount, 0);
      assert.equal(gitPasses.size, 0);
    } finally {
      for (const p of dsh.listRunningProcesses()) await dsh.closeProcess(p.processId);
      ws.cleanup();
    }
  });
});
