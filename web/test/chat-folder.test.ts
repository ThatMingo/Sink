import assert from 'node:assert/strict';
import test from 'node:test';
import { harnessTraits } from '@sink/shared';
import { groupChats, importHarnesses, readChatFolder } from '../src/lib/chat-folder.js';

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

test('lists a chat whose first or last message is bigger than the part read', async () => {
  const picture = { type: 'image', source: { type: 'base64', data: 'A'.repeat(700_000) } };
  const first = user('/a', [picture, { type: 'text', text: 'What is on this picture?' }]);
  const last = {
    ...user('/a', 'x'.repeat(200_000), '2026-12-20T10:00:00.000Z'),
    type: 'assistant',
  };
  const small = { ...user('/a', 'Short answer'), type: 'assistant' };
  for (const all of [
    [first, last],
    [first, small],
    [small, first, last],
    [first, { type: 'mode', mode: 'default' }],
  ]) {
    const [chat] = await read([pick(`p/${id(1)}.jsonl`, lines(...all), 5)]);
    assert.equal(chat?.title, 'What is on this picture?');
    assert.equal(chat.folder, '/a');
    const end = all.includes(last) ? '2026-12-20T10:00:00.000Z' : '2026-12-01T10:00:00.000Z';
    assert.equal(chat.lastUsedAt, Date.parse(end));
  }
  const noChat = lines({ type: 'mode', big: 'x'.repeat(400_000) }, { type: 'mode' });
  assert.deepEqual(await read([pick(`p/${id(1)}.jsonl`, noChat)]), []);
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
  const offered = (...on: string[]) =>
    importHarnesses(
      [],
      ['claude', 'codex', 'pi', 'dsh'].map((id) => harness(id, on.includes(id))),
    );
  assert.deepEqual(offered('claude', 'dsh', 'pi', 'codex').sort(), ['claude', 'codex', 'pi']);
  assert.deepEqual(offered('pi'), ['pi']);
  assert.deepEqual(offered('dsh'), []);
});

const CODEX = (n: number) => `rollout-2026-12-0${n}T10-00-00-${id(n)}.jsonl`;
const codexMeta = (n: number, more: object = {}) => ({
  type: 'session_meta',
  payload: { id: id(n), cwd: '/Users/you/app', cli_version: '0.180.0', source: 'cli', ...more },
});
const codexSaid = (message: string) => ({
  type: 'event_msg',
  timestamp: '2026-12-01T10:00:00.000Z',
  payload: { type: 'user_message', message },
});

test('Codex: names a chat by the first words, and leaves out subagents and empty chats', async () => {
  const path = (n: number) => `sessions/2026/12/0${n}/${CODEX(n)}`;
  const found = await readChatFolder(
    [
      pick(
        path(1),
        lines(
          codexMeta(1),
          {
            type: 'response_item',
            payload: { type: 'message', role: 'user', content: '<environment_context>' },
          },
          codexSaid('# Context from my IDE setup:\n\n## My request for Codex:\nFix the login'),
        ),
      ),
      pick(
        path(2),
        lines(codexMeta(2), {
          type: 'event_msg',
          payload: {
            type: 'item_completed',
            item: { type: 'UserMessage', content: [{ type: 'text', text: 'Newer form' }] },
          },
        }),
      ),
      pick(
        path(3),
        lines(codexMeta(3, { source: { subagent: 'review' } }), codexSaid('Helper work')),
      ),
      pick(path(4), lines(codexMeta(4))),
      pick('.codex/session_index.jsonl', '{}\n'),
    ],
    harnessTraits('codex').chatFiles!,
  );
  assert.deepEqual(found.map((c) => [c.title, c.folder]).sort(), [
    ['Fix the login', '/Users/you/app'],
    ['Newer form', '/Users/you/app'],
  ]);
});

test('Codex: a chat split off from another takes that one along, back to the first', async () => {
  const split = (n: number) => ({ forked_from_id: id(n), forked_from_ordinal_exclusive: 5 });
  const found = await readChatFolder(
    [
      pick(CODEX(1), lines(codexMeta(1), codexSaid('One'))),
      pick(CODEX(2), lines(codexMeta(2, split(1)), codexSaid('Two'))),
      pick(CODEX(3), lines(codexMeta(3, split(2)), codexSaid('Three'))),
      // An older Codex copied everything into the new chat.
      pick(CODEX(4), lines(codexMeta(4, { forked_from_id: id(1) }), codexSaid('Four'))),
    ],
    harnessTraits('codex').chatFiles!,
  );
  const along = Object.fromEntries(
    found.map((c) => [c.title, c.sideFiles.map((s) => s.relativePath)]),
  );
  assert.deepEqual(along, {
    One: [],
    Two: [`basis/${CODEX(1)}`],
    Three: [`basis/${CODEX(2)}`, `basis/${CODEX(1)}`],
    Four: [],
  });
});

test('Codex: a split-off chat nobody wrote in yet is a chat, and the ones after it still find the first', async () => {
  const split = (n: number) => ({ forked_from_id: id(n), forked_from_ordinal_exclusive: 5 });
  const found = await readChatFolder(
    [
      pick(CODEX(1), lines(codexMeta(1), codexSaid('One'))),
      pick(CODEX(2), lines(codexMeta(2, split(1)))),
      pick(CODEX(3), lines(codexMeta(3, split(2)), codexSaid('Three'))),
      pick(CODEX(4), lines(codexMeta(4, split(2)))),
    ],
    harnessTraits('codex').chatFiles!,
  );
  const along = (n: number) =>
    found.find((c) => c.name === CODEX(n))?.sideFiles.map((s) => s.relativePath);
  assert.deepEqual(along(2), [`basis/${CODEX(1)}`]);
  assert.deepEqual(along(3), [`basis/${CODEX(2)}`, `basis/${CODEX(1)}`]);
  // Without words of its own it has the name of the chat it goes on from.
  const title = (n: number) => found.find((c) => c.name === CODEX(n))?.title;
  assert.deepEqual([title(2), title(3), title(4)], ['One', 'Three', 'One']);
});

test('Pi: names a chat by its name or the first words, and leaves out subagents', async () => {
  const name = (n: number) =>
    `sessions/--Users-you-app--/2026-12-0${n}T10-00-00-000Z_${id(n)}.jsonl`;
  const start = (n: number, more: object = {}) => ({
    type: 'session',
    id: id(n),
    cwd: '/Users/you/app',
    ...more,
  });
  const said = { type: 'message', message: { role: 'user', content: 'Which\ncolor?' } };
  const info = (text: string) => ({ type: 'session_info', name: text });
  const found = await readChatFolder(
    [
      pick(name(1), lines(start(1), said)),
      pick(name(2), lines(start(2), said, info('Colors'))),
      pick(name(3), lines(start(3, { parentSession: 'x' }), said, info('Explore#0a1b2c3d'))),
      pick(name(4), lines(start(4))),
    ],
    harnessTraits('pi').chatFiles!,
  );
  assert.deepEqual(found.map((c) => c.title).sort(), ['Colors', 'Which color?']);
});
