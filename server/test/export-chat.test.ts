// Export for another Sink: only the chat's own files, and a whole file or none.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import { after, it } from 'node:test';
import { exportClaudeChat } from '../src/connectors/claude/export-chat.js';
import type { ClaudeSdkModule, ClaudeSessionStore } from '../src/connectors/claude/sdk-types.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
} from './test-helpers.js';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sink-export-chat-')));
const oldConfigDir = process.env.CLAUDE_CONFIG_DIR;
process.env.CLAUDE_CONFIG_DIR = path.join(root, 'claude');
after(() => {
  fs.rmSync(root, { recursive: true, force: true });
  if (oldConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = oldConfigDir;
});

it("exports no chat of another project, whatever id or link stands for this project's", async () => {
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const put = (key: string, file: string, body: string) => {
    const target = path.join(root, 'claude/projects', key, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, body);
  };
  put('mine', `${id(1)}.jsonl`, 'my chat\n');
  put('mine', `${id(1)}/subagents/agent-a.jsonl`, 'my helper\n');
  put('mine', `${id(4)}.jsonl`, 'its side folder is a link\n');
  put('other', `${id(2)}.jsonl`, 'a secret of the other project\n');
  put('other', `${id(2)}/subagents/agent-b.jsonl`, 'another secret\n');
  const mine = path.join(root, 'claude/projects/mine');
  fs.symlinkSync(`../other/${id(2)}.jsonl`, path.join(mine, `${id(3)}.jsonl`));
  fs.symlinkSync(`../other/${id(2)}`, path.join(mine, id(4)));
  const mod = {
    listSessions: async ({ sessionStore }: { sessionStore: ClaudeSessionStore }) =>
      sessionStore.listSessions!('mine'),
  } as unknown as ClaudeSdkModule;
  const out = async (sessionId: string) => {
    const files = await exportClaudeChat({
      mod,
      sessionStore: {} as ClaudeSessionStore,
      projectPath: root,
      sessionId,
    });
    return Promise.all(files.map(async (f) => text(await f.open())));
  };
  assert.deepEqual(await out(id(1)), ['my chat\n', 'my helper\n']);
  for (const way of [`../other/${id(2)}`, `./${id(1)}`, '']) await assert.rejects(out(way));
  await assert.rejects(out(id(3)), /link/);
  await assert.rejects(out(id(4)));
});

it('breaks off when a file got shorter or longer meanwhile, instead of a damaged export', async () => {
  const ws = createTestWorkspace();
  try {
    let sent = 'abcdef';
    const files = [
      { relativePath: 'a', size: 6, open: async () => Readable.from([Buffer.from(sent)]) },
      { relativePath: 'b', size: 2, open: async () => Readable.from([Buffer.from('xy')]) },
    ];
    const sm = createTestSessionManager(ws, {
      claude: createMockConnector('claude', { exportChat: async () => files }),
    } as never);
    const project = await ws.store.createNewProject('demo');
    const now = new Date().toISOString();
    const session = ws.store.upsertSession({
      id: crypto.randomUUID(),
      projectId: project.id,
      harnessId: 'claude',
      externalSessionId: 'x',
      title: 'A chat',
      createdAt: now,
      updatedAt: now,
      lastActivityAt: now,
      signs: { working: false, needsAttention: false, failed: false, newMessages: false },
    } as never);
    const { size, body } = await sm.exportChat(session.id);
    const whole = await text(body);
    assert.equal(Buffer.byteLength(whole), size);
    assert.ok(whole.endsWith('abcdefxy'));
    for (sent of ['abc', 'abcdefgh']) {
      const { body: broken } = await sm.exportChat(session.id);
      await assert.rejects(text(broken), /changed while/);
    }
  } finally {
    ws.cleanup();
  }
});
