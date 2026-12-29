import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { getCodexHomeDir, getSinkGeneratedDir } from '../src/agents/paths.js';
import { createCodexConnector } from '../src/connectors/codex.js';
import {
  ensureCodexConfigToml,
  resetCodexBaseInstructionsCache,
} from '../src/connectors/codex-rpc.js';
import { withEnv } from './fake-harnesses.js';
import { createTestWorkspace, defaultLiteLLMRuntime } from './test-helpers.js';

// The owner's second Mac test (2026-12-14, after PR 176): signed in to Codex with a ChatGPT account, the Codex card
// said "Could not read native base_instructions from Codex" and Codex's own group left the model picker. PR 176 read
// Codex's list in Codex's own folder with its login. Real Codex 0.177.4 there (owner's container) listed the models Sink
// itself had given it mixed in with its own, still listed gpt-5.5, and when that reading failed, Codex's words were
// thrown away and every Codex model went with it. Each test failed on master 5e535a1 first.

/**
 * A stand-in for real Codex 0.177: `debug models --bundled` gives its built-in list wherever it runs (or fails with the
 * words in `bundled-fail.txt`). Plain `debug models` in a folder with a login behaves like the owner's: it fails with
 * the words in `account-fail.txt`, or else lists the models of Sink's own catalogue next to its own.
 */
function fakeCodex(dir: string): string {
  const bin = path.join(dir, 'fake-codex.mjs');
  fs.writeFileSync(
    bin,
    `#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
const home = process.env.CODEX_HOME ?? '';
const here = ${JSON.stringify(dir)};
fs.appendFileSync(path.join(here, 'starts.log'), JSON.stringify(process.argv.slice(2)) + '\\n');
const entry = (slug) => ({ slug, visibility: 'list', base_instructions: 'codex own words' });
const fail = (file) => {
  process.stderr.write('WARNING: proceeding, even though we could not create PATH aliases: in /tmp\\n');
  process.stderr.write(fs.readFileSync(path.join(here, file), 'utf8'));
  process.exit(1);
};
const builtIn = ['gpt-5.5', 'gpt-builtin'];
if (process.argv[2] === 'debug' && process.argv.includes('--bundled')) {
  if (fs.existsSync(path.join(here, 'bundled-fail.txt'))) fail('bundled-fail.txt');
  console.log(JSON.stringify({ models: builtIn.map(entry) }));
  process.exit(0);
}
if (process.argv[2] === 'debug') {
  if (!fs.existsSync(path.join(home, 'auth.json'))) {
    console.log(JSON.stringify({ models: builtIn.map(entry) }));
    process.exit(0);
  }
  if (fs.existsSync(path.join(here, 'account-fail.txt'))) fail('account-fail.txt');
  let sinks = [];
  try { sinks = JSON.parse(fs.readFileSync(path.join(home, 'model_catalog.json'), 'utf8')).models.map((m) => m.slug); } catch {}
  console.log(JSON.stringify({ models: [...sinks, ...builtIn].map(entry) }));
  process.exit(0);
}
if (process.argv[2] === 'sandbox') process.exit(0);
process.stdin.resume();
`,
    { mode: 0o755 },
  );
  return bin;
}

function signedInHome(ws: ReturnType<typeof createTestWorkspace>): string {
  const home = getCodexHomeDir(ws.dataDir);
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, 'auth.json'), '{}');
  return home;
}

const runtime = () =>
  defaultLiteLLMRuntime({ signIns: ['codex'], models: [{ id: 'mac-oai/qwen' }] } as never);

async function signInGroup(ws: ReturnType<typeof createTestWorkspace>, bin: string) {
  return withEnv({ CODEX_BIN: bin }, async () => {
    const config = runtime();
    const codex = createCodexConnector({
      dataDir: ws.dataDir,
      harnessesDir: ws.harnessesDir,
      litellm: () => config,
    });
    const models = (await codex.getCapabilities!(config)).models
      .map((m) => m.id)
      .filter((id) => id.startsWith('sink-signin/'));
    return { models, card: await codex.checkHealth(config) };
  });
}

describe("Mac test 2: Codex's own sign-in group comes from Codex's built-in list", () => {
  it("still shows when Codex's reading in its own folder fails, and Codex starts", async () => {
    const ws = createTestWorkspace();
    try {
      resetCodexBaseInstructionsCache();
      const bin = fakeCodex(ws.rootDir);
      const home = signedInHome(ws);
      fs.writeFileSync(path.join(ws.rootDir, 'account-fail.txt'), 'error: chatgpt.com timed out');
      await ensureCodexConfigToml(home, runtime(), { binPath: bin, dataDir: ws.dataDir });
      const { models } = await signInGroup(ws, bin);
      assert.deepEqual(models, ['sink-signin/gpt-5.5', 'sink-signin/gpt-builtin']);
    } finally {
      resetCodexBaseInstructionsCache();
      ws.cleanup();
    }
  });

  it("never lists the models Sink gave Codex as models of Codex's own sign-in", async () => {
    const ws = createTestWorkspace();
    try {
      resetCodexBaseInstructionsCache();
      const bin = fakeCodex(ws.rootDir);
      const home = signedInHome(ws);
      // A running Sink: its catalogue (with LiteLLM's models) is in Codex's folder already.
      await ensureCodexConfigToml(home, runtime(), { binPath: bin, dataDir: ws.dataDir });
      resetCodexBaseInstructionsCache();
      await ensureCodexConfigToml(home, runtime(), { binPath: bin, dataDir: ws.dataDir });
      const { models } = await signInGroup(ws, bin);
      assert.deepEqual(models, ['sink-signin/gpt-5.5', 'sink-signin/gpt-builtin']);
    } finally {
      resetCodexBaseInstructionsCache();
      ws.cleanup();
    }
  });

  it("shows Codex's own words when it can't give its list", async () => {
    const ws = createTestWorkspace();
    try {
      resetCodexBaseInstructionsCache();
      const bin = fakeCodex(ws.rootDir);
      const home = signedInHome(ws);
      fs.writeFileSync(path.join(ws.rootDir, 'bundled-fail.txt'), 'error: catalog is damaged');
      fs.writeFileSync(path.join(ws.rootDir, 'account-fail.txt'), 'error: catalog is damaged');
      await assert.rejects(
        ensureCodexConfigToml(home, runtime(), { binPath: bin, dataDir: ws.dataDir }),
        (err: Error) => /Codex said: error: catalog is damaged/.test(err.message),
      );
      const { card } = await signInGroup(ws, bin);
      const warning = card.warnings.find((w) => w.id === 'codex-own-models');
      assert.ok(warning, JSON.stringify(card.warnings));
      // Codex's words, without its unrelated warning about helper programs.
      assert.equal(warning.detail, 'error: catalog is damaged');
      // Once Codex answers again, the group is back and the warning goes.
      fs.rmSync(path.join(ws.rootDir, 'bundled-fail.txt'));
      const again = await signInGroup(ws, bin);
      assert.deepEqual(again.models, ['sink-signin/gpt-5.5', 'sink-signin/gpt-builtin']);
      assert.ok(!again.card.warnings.some((w) => w.id === 'codex-own-models'));
    } finally {
      resetCodexBaseInstructionsCache();
      ws.cleanup();
    }
  });

  it("gives Codex its catalogue on its command line, from Sink's own place, and never writes config.toml", async () => {
    const ws = createTestWorkspace();
    try {
      resetCodexBaseInstructionsCache();
      const bin = fakeCodex(ws.rootDir);
      const home = signedInHome(ws);
      const { configArgs, catalogPath } = await ensureCodexConfigToml(home, runtime(), {
        binPath: bin,
        dataDir: ws.dataDir,
      });
      // Checked with real Codex 0.179 (2026-12-20): app-server takes it, with no warning.
      assert.ok(configArgs.includes(`model_catalog_json="${catalogPath}"`), configArgs.join(' '));
      // In Sink's own folder for generated files, never in Codex's (GPT's fourth M3 re-check).
      assert.match(
        path.relative(getSinkGeneratedDir(ws.dataDir), catalogPath),
        /^sink-[0-9a-f]{16}[/\\]model-catalog-[0-9a-f]{16}\.json$/,
      );
      assert.ok(!catalogPath.startsWith(home + path.sep));
      assert.ok(!fs.existsSync(path.join(home, 'config.toml')));
    } finally {
      resetCodexBaseInstructionsCache();
      ws.cleanup();
    }
  });
});
