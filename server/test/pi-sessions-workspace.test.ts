// Pi's chats listed, read and deleted through the workspace service (M2d part 2).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { getPiAgentDir } from '../src/agents/paths.js';
import { createPiConnector } from '../src/connectors/pi.js';
import { createTestWorkspace, defaultLiteLLMRuntime, type TestWorkspace } from './test-helpers.js';

async function withPi(
  run: (ws: TestWorkspace, pi: ReturnType<typeof createPiConnector>) => Promise<void>,
): Promise<void> {
  const ws = createTestWorkspace();
  const pi = createPiConnector({
    dataDir: ws.dataDir,
    harnessesDir: ws.harnessesDir,
    litellm: () => defaultLiteLLMRuntime(),
  });
  try {
    await run(ws, pi);
  } finally {
    await pi.closeAllProcesses();
    ws.cleanup();
  }
}

function piFolder(ws: TestWorkspace, projectPath: string): string {
  const encoded = `--${path
    .resolve(projectPath)
    .replace(/^[/\\]+/, '')
    .replace(/[/\\:]/g, '-')}--`;
  return path.join(getPiAgentDir(ws.dataDir), 'sessions', encoded);
}

function session(id: string, cwd: string, question: string): string {
  return [
    { type: 'session', version: 3, id, timestamp: '2026-12-01T10:00:00.000Z', cwd },
    {
      type: 'message',
      id: 'u',
      parentId: null,
      timestamp: '2026-12-01T10:00:01.000Z',
      message: { role: 'user', content: question },
    },
    {
      type: 'message',
      id: 'a',
      parentId: 'u',
      timestamp: '2026-12-01T10:00:02.000Z',
      message: { role: 'assistant', content: `Answer to ${question}` },
    },
  ]
    .map((row) => JSON.stringify(row))
    .join('\n');
}

describe('Pi chats through the Workspace', () => {
  it('lists, reads and deletes a chat', () =>
    withPi(async (ws, pi) => {
      const project = await ws.store.createNewProject('pi-listed');
      const dir = piFolder(ws, project.path);
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, '2026-12-01_one.jsonl');
      fs.writeFileSync(file, session('one', project.path, 'hello pi'));

      const listed = await pi.listSessions(project.path, {});
      assert.deepEqual(
        listed.map((s) => [s.externalSessionId, s.title, s.externalSessionPath]),
        [['one', 'hello pi', file]],
      );
      const loaded = await pi.loadSessionTranscript(project.path, 'one', {});
      assert.deepEqual(
        loaded.turns.map((t) => [t.userMessage.text, t.answerText]),
        [['hello pi', 'Answer to hello pi']],
      );
      await pi.deleteSession!(project.path, 'one', {});
      assert.ok(!fs.existsSync(file));
      assert.deepEqual(await pi.listSessions(project.path, {}), []);
    }));

  it('a chat whose header Pi is still writing is found once the header is complete', () =>
    withPi(async (ws, pi) => {
      const project = await ws.store.createNewProject('pi-starting');
      const dir = path.join(getPiAgentDir(ws.dataDir), 'sessions', 'elsewhere');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, 'two.jsonl');
      const text = session('two', project.path, 'started');
      fs.writeFileSync(file, text.slice(0, 20));
      assert.deepEqual(await pi.listSessions(project.path, {}), []);
      fs.writeFileSync(file, text);
      assert.deepEqual(
        (await pi.listSessions(project.path, {})).map((s) => s.externalSessionId),
        ['two'],
      );
    }));

  it('never deletes outside Pi’s sessions folders, also through a folder link', () =>
    withPi(async (ws, pi) => {
      const project = await ws.store.createNewProject('pi-outside');
      const outside = path.join(ws.rootDir, 'outside');
      fs.mkdirSync(outside, { recursive: true });
      const outsideFile = path.join(outside, 'kept.jsonl');
      fs.writeFileSync(outsideFile, session('kept', project.path, 'keep me'));

      // A path Sink was given that isn't in a sessions folder.
      await assert.rejects(
        () => pi.deleteSession!(project.path, 'kept', { externalSessionPath: outsideFile }),
        /outside Pi sessions directory/,
      );
      // A sessions folder that is a link to somewhere else.
      const sessions = path.join(getPiAgentDir(ws.dataDir), 'sessions');
      fs.mkdirSync(sessions, { recursive: true });
      fs.symlinkSync(outside, path.join(sessions, 'linked'));
      await assert.rejects(() =>
        pi.deleteSession!(project.path, 'kept', {
          externalSessionPath: path.join(sessions, 'linked', 'kept.jsonl'),
        }),
      );
      assert.ok(fs.existsSync(outsideFile), 'the file outside is kept');
    }));
});
