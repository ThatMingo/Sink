// Opening Sink asks every harness for the chats of all projects at once. With hundreds of models Codex's list is over
// 20 MB in memory, and a copy of it for each project ended Sink, again at each start (owner, 2027-01-02).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createCodexConnector } from '../src/connectors/codex.js';
import { getCodexHomeDir, resetCodexBaseInstructionsCache } from '../src/connectors/codex-rpc.js';
import { withEnv, writeFakeCodex } from './fake-harnesses.js';
import { createTestWorkspace, defaultLiteLLMRuntime, testProvider } from './test-helpers.js';

const PROJECTS = 40;
/** As big as the owner's: 500 models, each with Codex's instructions, which have a character of two bytes. */
const models = Array.from({ length: 500 }, (_, i) => ({ name: `model-${i}` }));
const instructions = 'You are Codex. '.repeat(1500) + '’';

async function lookAtAll() {
  const ws = createTestWorkspace();
  try {
    resetCodexBaseInstructionsCache();
    const fake = writeFakeCodex(ws, {
      instructions,
      delayMs: { 'thread/list': 100 },
      results: {
        'thread/list': { data: [{ id: 'a-chat', preview: 'hello', createdAt: 1, updatedAt: 1 }] },
      },
    });
    const home = getCodexHomeDir(ws.dataDir);
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(home, 'state_5.sqlite'), '');
    const litellm = defaultLiteLLMRuntime({
      providers: [{ ...testProvider(), models: { openai: models } }],
    });
    return await withEnv({ CODEX_BIN: fake.bin }, async () => {
      const codex = createCodexConnector({
        dataDir: ws.dataDir,
        harnessesDir: ws.harnessesDir,
        litellm: () => litellm,
      });
      const folders = Array.from({ length: PROJECTS }, (_, i) =>
        path.join(ws.projectsDir, `p${i}`),
      );
      const found = await Promise.all(folders.map((f) => codex.listSessions(f)));
      const asked = fake.sent().filter((m) => m.method === 'thread/list');
      return {
        found: found.map((chats) => chats.length),
        cwds: asked.map((m) => (m.params as { cwd: string }).cwd).sort(),
        folders: folders.sort(),
        programs: fake.starts().filter((args) => args.includes('app-server')).length,
      };
    });
  } finally {
    resetCodexBaseInstructionsCache();
    ws.cleanup();
  }
}

if (process.env.SINK_TEST_LOOK_AGAIN) {
  console.log(`RESULT ${JSON.stringify(await lookAtAll())}`);
  process.exit(0);
} else
  describe('Looking for the chats of many projects, with hundreds of models', () => {
    it('stays within a small memory, asks for each project, and starts one Codex', () => {
      const here = fileURLToPath(import.meta.url);
      const run = spawnSync(
        process.execPath,
        [
          '--max-old-space-size=400',
          ...['--import', 'tsx', '--import', './server/test/workspace-for-tests.ts', here],
        ],
        {
          cwd: path.resolve(path.dirname(here), '../..'),
          env: { ...process.env, SINK_TEST_LOOK_AGAIN: '1', NODE_TEST_CONTEXT: undefined },
          encoding: 'utf8',
          timeout: 50_000,
        },
      );
      const said = /^RESULT (.*)$/m.exec(run.stdout)?.[1];
      assert.ok(said, `ended with ${run.signal ?? run.status}: ${run.stderr.slice(0, 1500)}`);
      const { found, cwds, folders, programs } = JSON.parse(said);
      assert.deepEqual(found, Array(PROJECTS).fill(1));
      assert.deepEqual(cwds, folders);
      assert.equal(programs, 1);
    });

    it('a Codex that does not start leaves every project without chats, and the next look starts it again', async () => {
      const ws = createTestWorkspace();
      try {
        resetCodexBaseInstructionsCache();
        const home = getCodexHomeDir(ws.dataDir);
        fs.mkdirSync(home, { recursive: true });
        fs.writeFileSync(path.join(home, 'state_5.sqlite'), '');
        const look = (fake: { bin: string }) =>
          withEnv({ CODEX_BIN: fake.bin }, () =>
            Promise.all(
              ['a', 'b', 'c'].map((p) => codex.listSessions(path.join(ws.projectsDir, p))),
            ),
          );
        const codex = createCodexConnector({
          dataDir: ws.dataDir,
          harnessesDir: ws.harnessesDir,
          litellm: () => defaultLiteLLMRuntime({ providers: [testProvider()] }),
        });
        assert.deepEqual(await look(writeFakeCodex(ws, { fail: ['initialize'] })), [[], [], []]);
        const chat = { id: 'a-chat', preview: 'hello', createdAt: 1, updatedAt: 1 };
        const found = await look(
          writeFakeCodex(ws, { results: { 'thread/list': { data: [chat] } } }),
        );
        assert.deepEqual(
          found.map((chats) => chats.length),
          [1, 1, 1],
        );
      } finally {
        resetCodexBaseInstructionsCache();
        ws.cleanup();
      }
    });
  });
