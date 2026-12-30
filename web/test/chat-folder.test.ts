import assert from 'node:assert/strict';
import test from 'node:test';
import { harnessTraits } from '@sink/shared';
import { groupChats, importHarness, readChatFolder } from '../src/lib/chat-folder.js';

const format = harnessTraits('claude').chatFiles!;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const lines = (...all: object[]) => all.map((l) => `${JSON.stringify(l)}\n`).join('');
const user = (cwd: string, content: unknown, timestamp = '2026-12-01T10:00:00.000Z') => ({
  type: 'user',
  cwd,
  timestamp,
  message: { role: 'user', content },
});
const pick = (path: string, text: string, lastModified = 1) => ({
  path,
  file: new File([text], path.split('/').at(-1)!, { lastModified }),
});
const read = (files: ReturnType<typeof pick>[]) => readChatFolder(files, format);

test('finds the chats and their side files, whichever folder above or below was chosen', async () => {
  const chat = lines(user('/Users/you/app', 'Hello'));
  for (const top of ['projects/-Users-someone-app', '.claude/projects/-Users-someone-app', 'x']) {
    const [found, ...more] = await read([
      pick(`${top}/${id(1)}.jsonl`, chat),
      pick(`${top}/${id(1)}/subagents/agent-a1.jsonl`, 'helper'),
      pick(`${top}/${id(1)}/tool-results/big.txt`, 'output'),
      pick(`${top}/${id(1)}/other/thing.txt`, 'not part of a chat'),
      pick(`${top}/${id(2)}/subagents/agent-b1.jsonl`, 'its chat is gone'),
      pick(`${top}/memory/MEMORY.md`, 'private notes'),
      pick(`${top}/agent-old.jsonl`, chat),
      pick('.claude/.credentials.json', 'secret'),
      pick('.claude/history.jsonl', 'every prompt'),
    ]);
    assert.equal(more.length, 0, top);
    assert.equal(found!.name, `${id(1)}.jsonl`);
    assert.deepEqual(found!.sideFiles.map((s) => s.relativePath).sort(), [
      `${id(1)}/subagents/agent-a1.jsonl`,
      `${id(1)}/tool-results/big.txt`,
    ]);
  }
});

test('names a chat as Claude Code does: own name, its title, the first words written', async () => {
  const first = user('/a', [
    { type: 'text', text: '<ide_opened_file>The user opened x</ide_opened_file>' },
    { type: 'text', text: 'Fix the\n  login' },
  ]);
  const meta = { ...user('/a', 'Caveat: not written by the user'), isMeta: true };
  const command = user('/a', '<command-name>/clear</command-name>');
  const ai = { type: 'ai-title', aiTitle: 'Login fix' };
  const own = { type: 'custom-title', customTitle: 'My login chat' };
  const title = async (...all: object[]) =>
    (await read([pick(`p/${id(1)}.jsonl`, lines(...all))]))[0]?.title;
  assert.equal(await title(meta, command, first), 'Fix the login');
  assert.equal(await title(first, ai), 'Login fix');
  assert.equal(await title(first, own, ai), 'My login chat');
  assert.equal(await title(command), 'Chat without a name');
  assert.equal(await title({ type: 'mode' }), undefined, 'no messages: not a chat');
  assert.equal(await title({ ...first, isSidechain: true }), undefined, 'a helper’s chat');
});

test('reads only the start and the end of a big chat', async () => {
  const text =
    lines(user('/a', 'Start')) +
    lines(user('/a', 'x'.repeat(400_000))) +
    lines(user('/a', 'End', '2026-12-20T10:00:00.000Z'), { type: 'ai-title', aiTitle: 'Newest' });
  const [chat] = await read([pick(`p/${id(1)}.jsonl`, text)]);
  assert.equal(chat!.title, 'Newest');
  assert.equal(chat!.folder, '/a');
  assert.equal(chat!.lastUsedAt, Date.parse('2026-12-20T10:00:00.000Z'));
});

test('groups by project: worktrees with theirs, the one named like the project first', async () => {
  const at = (day: number) => `2026-12-${String(day).padStart(2, '0')}T10:00:00.000Z`;
  const found = await read([
    pick(`a/${id(1)}.jsonl`, lines(user('/Users/you/app', 'One', at(1)))),
    pick(
      `b/${id(2)}.jsonl`,
      lines(user('/Users/you/app/.claude/worktrees/brave-fox', 'Two', at(5))),
    ),
    pick(`c/${id(3)}.jsonl`, lines(user('C:\\code\\site', 'Three', at(9)))),
  ]);
  const seen = (project: string) =>
    groupChats(found, project).map((g) => [g.name, g.folder, g.chats.map((c) => c.title)]);
  const app = ['app', '/Users/you/app', ['Two', 'One']];
  const site = ['site', 'C:\\code\\site', ['Three']];
  assert.deepEqual(seen('/projects/App'), [app, site]);
  assert.deepEqual(seen('/projects/else'), [site, app]);
});

test('a chat that lies in two folders is listed once, the newest copy', async () => {
  const found = await read([
    pick(`a/${id(1)}.jsonl`, lines(user('/a', 'Old')), 10),
    pick(`b/${id(1)}.jsonl`, lines(user('/a', 'New')), 20),
  ]);
  assert.deepEqual(
    found.map((c) => c.title),
    ['New'],
  );
});

test('only an installed harness that has a way offers Import chats', () => {
  const harness = (name: string, installed: boolean) =>
    ({ id: name, installed, connectionState: installed ? 'connected' : 'disconnected' }) as never;
  assert.equal(importHarness([], [harness('claude', true), harness('dsh', true)]), 'claude');
  assert.equal(importHarness([], [harness('claude', false), harness('dsh', true)]), null);
});
