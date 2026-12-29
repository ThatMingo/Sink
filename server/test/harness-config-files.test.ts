import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  HarnessConfigFileProblem,
  settingsFolderOf,
  updateHarnessConfigFile,
} from '../src/agents/config-files.js';
import { getPiAgentDir } from '../src/agents/paths.js';
import { ensurePiRulesFile } from '../src/connectors/pi.js';
import { writePiProvidersFile } from '../src/connectors/pi-models-config.js';
import type { HarnessProvider, LiteLLMRuntimeConfig } from '../src/connectors/types.js';
import { ModelGateway } from '../src/model-gateway.js';
import { createTestWorkspace, type TestWorkspace } from './test-helpers.js';

// Review M3, finding 4: a harness settings file that Sink shares with the user (Pi's permissions file) is never taken
// for empty and written over. No file starts from nothing; a file Sink can't take as it is stays
// exactly as it is, and the reason is said; a save happens only if the file is still the one read.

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
  models: { openai: [{ name: 'llama' }] },
};

function runtime(providers: HarnessProvider[]): LiteLLMRuntimeConfig {
  return {
    baseUrl: '',
    apiKey: '',
    claudeRoles: {} as LiteLLMRuntimeConfig['claudeRoles'],
    models: [],
    modelLimits: {},
    providers,
    gateway: new ModelGateway({ providers: () => providers }),
  };
}

async function withWorkspace(run: (ws: TestWorkspace) => Promise<void>): Promise<void> {
  const ws = createTestWorkspace();
  try {
    await run(ws);
  } finally {
    ws.cleanup();
  }
}

const tmp = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), `sink-${name}-`));

describe('Harness settings files the user edits too (review M3, finding 4)', () => {
  // Since GPT's second M3 re-check Sink never changes Pi's models file at all, whatever is in it: a Pi's providers go
  // into a new file of Sink's own, in Sink's own folder.
  for (const [name, text] of [
    [
      'with a mistake in it',
      '{\n  "providers": {\n    "mine": { "baseUrl": "http://mine:1234/v1" },\n  }\n}\n',
    ],
    ['whose providers are a list', JSON.stringify({ providers: [{ name: 'mine' }] })],
    [
      'too big to read',
      JSON.stringify({ providers: { mine: { baseUrl: 'x' } }, pad: 'x'.repeat(5 * 1024 * 1024) }),
    ],
  ] as const)
    it(`leaves Pi's models file ${name} exactly as it is`, async () => {
      const dataDir = tmp('pi-data');
      const dir = tmp('pi-models');
      const file = path.join(dir, 'models.json');
      fs.writeFileSync(file, text);
      const made = await writePiProvidersFile(dataDir, runtime([box]));
      assert.equal(fs.readFileSync(file, 'utf8'), text);
      // Nothing is added to Pi's folder at all: Sink's file is in Sink's own folder (GPT's fourth M3 re-check).
      assert.deepEqual(fs.readdirSync(dir).sort(), ['models.json']);
      assert.ok(!made.startsWith(dir));
    });

  it('never makes a models file; Pis with the same providers share one file, other providers get another', async () => {
    const dataDir = tmp('pi-data');
    const dir = tmp('pi-fresh');
    const r = runtime([box]);
    const made = await writePiProvidersFile(dataDir, r);
    assert.ok(!fs.existsSync(path.join(dir, 'models.json')));
    assert.deepEqual(
      Object.keys((JSON.parse(fs.readFileSync(made, 'utf8')) as { providers: object }).providers),
      ['sink-box-1'],
    );
    assert.equal(await writePiProvidersFile(dataDir, r), made, 'the same content, the same file');
    const other = await writePiProvidersFile(dataDir, runtime([]));
    assert.notEqual(other, made);
    assert.equal(path.dirname(other), path.dirname(made), "the same place of Sink's");
  });

  it("keeps a change made between Sink's read and its save: Sink reads again and changes again", async () => {
    const dir = tmp('pi-race');
    const file = path.join(dir, 'models.json');
    fs.writeFileSync(file, '{"a":1}\n');
    let calls = 0;
    await updateHarnessConfigFile(file, settingsFolderOf(dir), (current) => {
      calls += 1;
      // The first time, the user saves the file while Sink is busy with it.
      if (calls === 1) fs.writeFileSync(file, '{"a":1,"user":true}\n');
      const doc = JSON.parse(current ?? '{}') as Record<string, unknown>;
      return `${JSON.stringify({ ...doc, sink: true })}\n`;
    });
    assert.equal(calls, 2);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { a: 1, user: true, sink: true });
  });

  it('runs the changes asked for the same file one after the other, so none puts back what another read', async () => {
    const dir = tmp('pi-queue');
    const file = path.join(dir, 'count.json');
    fs.writeFileSync(file, '{"n":0}\n');
    const add = () =>
      updateHarnessConfigFile(file, settingsFolderOf(dir), (current) => {
        const doc = JSON.parse(current ?? '{"n":0}') as { n: number };
        return `${JSON.stringify({ n: doc.n + 1 })}\n`;
      });
    await Promise.all(Array.from({ length: 10 }, add));
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { n: 10 });
  });

  it("leaves Pi's permissions file with a mistake in it as it is, so Pi never runs without the user's rules", () =>
    withWorkspace(async (ws) => {
      const dir = getPiAgentDir(ws.dataDir);
      const file = await ensurePiRulesFile(dir);
      const text = '{ "bash": { "deny": ["rm"] ';
      fs.writeFileSync(file, text);
      await assert.rejects(() => ensurePiRulesFile(dir), HarnessConfigFileProblem);
      assert.equal(fs.readFileSync(file, 'utf8'), text);
      assert.equal(
        fs.readdirSync(path.dirname(file)).filter((f) => f.includes('.damaged-')).length,
        0,
      );
    }));
});
