// What Sink does to the harnesses' own folders when it gets Pi and Codex ready to start, checked on the disk itself
// (GPT's fourth M3 re-check, critical 2 and low; the owner's rules of 2026-12-20): every file there stays byte for byte,
// nothing is added or removed, except Pi's rules file when there is none (made once, set to Ask). Sink's generated
// files go to Sink's own folder next to them. This checks the results, not the spelling of the code.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { getCodexHomeDir, getPiAgentDir, getSinkGeneratedDir } from '../src/agents/paths.js';
import { HarnessConfigFileProblem } from '../src/agents/config-files.js';
import {
  ensureCodexConfigToml,
  resetCodexBaseInstructionsCache,
} from '../src/connectors/codex-rpc.js';
import {
  createPiConnector,
  ensurePiRulesFile,
  NEW_PI_RULES_FILE,
  piRulesFilePath,
} from '../src/connectors/pi.js';
import { writePiProvidersFile } from '../src/connectors/pi-models-config.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
  defaultLiteLLMRuntime,
  testProvider,
} from './test-helpers.js';

/** Every entry under `dir` with its content (files) or kind, so an added, changed or removed one shows. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const full = path.join(entry.parentPath, entry.name);
    out[path.relative(dir, full)] = entry.isFile() ? fs.readFileSync(full, 'utf8') : 'folder';
  }
  return out;
}

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !check(); i += 1) await new Promise((r) => setTimeout(r, 5));
  assert.ok(check(), 'timed out');
}

/** GPT's case: a number JSON can't hold exactly; a whole-file rewrite rounds it. */
const PERSONAL_RULES =
  '{\n  "defaultMode": "deny",\n  "bash": { "allow": ["ls"] },\n  "myNumber": 9007199254740993\n}\n';

describe("Sink leaves the harnesses' own folders as they are", () => {
  it('Pi and Codex get ready without a byte changed, added or removed in their folders', async () => {
    const ws = createTestWorkspace();
    try {
      const piDir = getPiAgentDir(ws.dataDir);
      const codexHome = getCodexHomeDir(ws.dataDir);
      fs.mkdirSync(path.join(piDir, 'extensions'), { recursive: true });
      fs.writeFileSync(path.join(piDir, 'models.json'), '{"providers":{"mine":{}}}\n');
      fs.writeFileSync(piRulesFilePath(piDir), PERSONAL_RULES);
      fs.mkdirSync(codexHome, { recursive: true });
      fs.writeFileSync(path.join(codexHome, 'config.toml'), '[profiles.personal]\nmodel = "x"\n');
      fs.writeFileSync(path.join(codexHome, 'model_catalog.json'), 'personal text');
      const before = { pi: snapshot(piDir), codex: snapshot(codexHome) };

      const runtime = defaultLiteLLMRuntime({ providers: [testProvider()] });
      const providersFile = await writePiProvidersFile(ws.dataDir, runtime);
      assert.equal(await ensurePiRulesFile(piDir), piRulesFilePath(piDir));
      const bin = path.join(ws.rootDir, 'fake-codex.mjs');
      fs.writeFileSync(
        bin,
        `#!/usr/bin/env node\nconsole.log(JSON.stringify({ models: [{ slug: 'gpt-generic', base_instructions: 'native', visibility: 'list' }] }));\n`,
        { mode: 0o755 },
      );
      resetCodexBaseInstructionsCache();
      const { catalogPath } = await ensureCodexConfigToml(codexHome, runtime, {
        binPath: bin,
        dataDir: ws.dataDir,
      });

      assert.deepEqual({ pi: snapshot(piDir), codex: snapshot(codexHome) }, before);
      // GPT's critical 2: the owner's number is exactly as written.
      assert.match(fs.readFileSync(piRulesFilePath(piDir), 'utf8'), /9007199254740993/);
      const generated = getSinkGeneratedDir(ws.dataDir);
      for (const file of [providersFile, catalogPath])
        assert.ok(file.startsWith(generated + path.sep), `${file} is in Sink's own folder`);
    } finally {
      resetCodexBaseInstructionsCache();
      ws.cleanup();
    }
  });

  it("Pi's rules file: made once, set to Ask, when there is none; a broken one stays as it is and Pi doesn't start", async () => {
    const ws = createTestWorkspace();
    try {
      const piDir = getPiAgentDir(ws.dataDir);
      const file = await ensurePiRulesFile(piDir);
      assert.equal(fs.readFileSync(file, 'utf8'), NEW_PI_RULES_FILE);
      assert.deepEqual(JSON.parse(NEW_PI_RULES_FILE), { defaultMode: 'ask' });

      for (const broken of ['{ "defaultMode": "deny", ', '[]', '{"defaultMode":"sometimes"}']) {
        fs.writeFileSync(file, broken);
        await assert.rejects(() => ensurePiRulesFile(piDir), HarnessConfigFileProblem);
        assert.equal(fs.readFileSync(file, 'utf8'), broken, 'left exactly as it is');
      }
    } finally {
      ws.cleanup();
    }
  });

  it('a chat saved with the older Ask or Deny is asked to choose again only when the rules file is less strict', async () => {
    const ws = createTestWorkspace();
    try {
      const piDir = getPiAgentDir(ws.dataDir);
      const pi = createPiConnector({
        dataDir: ws.dataDir,
        harnessesDir: ws.harnessesDir,
        litellm: () => defaultLiteLLMRuntime(),
      });
      const ask = async (old: string, next: string) =>
        pi.permissionChangeRefusal!({ piPermissions: old }, { piPermissions: next });
      // No file yet: it will be made with Ask, which is less strict than Deny only.
      assert.equal(await ask('ask', 'rules'), null);
      assert.match((await ask('deny', 'rules'))!.message, /less strict/);
      fs.mkdirSync(path.join(piDir, 'extensions'), { recursive: true });
      fs.writeFileSync(piRulesFilePath(piDir), '{"defaultMode":"deny"}');
      assert.equal(await ask('deny', 'rules'), null);
      assert.equal(await ask('deny', 'deny'), null, 'a queued send names no new choice');
      fs.writeFileSync(piRulesFilePath(piDir), '{"defaultMode":"ask"}');
      const refusal = await ask('deny', 'deny');
      assert.deepEqual(refusal?.adopt, { piPermissions: 'rules' });
      // No defaultMode means Pi allows what no rule covers: less strict than Ask too.
      fs.writeFileSync(piRulesFilePath(piDir), '{"bash":{}}');
      assert.match((await ask('ask', 'rules'))!.message, /less strict/);
      // The owner's own choices are never asked about.
      assert.equal(await ask('deny', 'allow'), null);
      assert.equal(await ask('rules', 'rules'), null);
      assert.equal(await ask('allow', 'rules'), null);
    } finally {
      ws.cleanup();
    }
  });

  it('sending tells the owner once and sends nothing; the chat then keeps the new choice and the next send goes', async () => {
    const ws = createTestWorkspace();
    try {
      const sent: string[] = [];
      const connector = createMockConnector('codex', {
        async sendTurn(ctx) {
          sent.push(ctx.text);
          ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'ok' });
        },
        async permissionChangeRefusal(saved) {
          return saved.mode === 'old'
            ? { message: 'Choose again: less strict', adopt: { mode: 'new' } }
            : null;
        },
      });
      const mgr = createTestSessionManager(ws, { codex: connector });
      const { session } = await mgr.createSessionAndSend({
        projectId: (await ws.store.createNewProject('p')).id,
        harnessId: 'codex',
        text: 'first',
      });
      await until(() => sent.length === 1 && !ws.store.getSession(session.id)!.activeTurnId);
      ws.store.upsertSession({
        ...ws.store.getSession(session.id)!,
        permissionModes: { mode: 'old' },
      });

      await assert.rejects(
        () => mgr.sendTurn(session.id, { text: 'second', attachments: [] }),
        /Choose again/,
      );
      assert.deepEqual(ws.store.getSession(session.id)!.permissionModes, { mode: 'new' });
      assert.deepEqual(sent, ['first']);
      await mgr.sendTurn(session.id, { text: 'second', attachments: [] });
      await until(() => sent.length === 2);
      assert.deepEqual(sent, ['first', 'second']);
    } finally {
      ws.cleanup();
    }
  });
});
