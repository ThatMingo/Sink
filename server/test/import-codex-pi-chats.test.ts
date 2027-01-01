// Import chats for Codex and Pi: what is taken in, refused, or there already. The two programs are played here; the
// real ones do the same in server/real-agents/agents.test.ts, every night.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import { after, beforeEach, describe, it } from 'node:test';
import type { CodexRpcClient } from '../src/connectors/codex-rpc.js';
import { exportCodexChat } from '../src/connectors/codex/export-chat.js';
import { exportFile } from '../src/connectors/export-files.js';
import { importCodexChats } from '../src/connectors/codex/import-chats.js';
import { importPiChats } from '../src/connectors/pi/import-chats.js';
import { getHandOffDir, getPiAgentDir } from '../src/agents/paths.js';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sink-import-more-')));
after(() => fs.rmSync(root, { recursive: true, force: true }));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const lines = (...all: object[]) => all.map((l) => `${JSON.stringify(l)}\n`).join('');
const file = (relativePath: string, text: string) => ({
  relativePath,
  open: () => Readable.from([Buffer.from(text)]),
});
/** Every file below a folder with its text, to see that none changed. */
const all = (dir: string): Record<string, string> =>
  Object.fromEntries(
    fs
      .readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((f) => fs.statSync(path.join(dir, f)).isFile())
      .map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]),
  );

let nth = 0;
let dataDir: string;
let project: string;
beforeEach(() => {
  nth += 1;
  dataDir = path.join(root, `data-${nth}`);
  project = path.join(root, `project-${nth}`);
  fs.mkdirSync(dataDir);
  fs.mkdirSync(project);
});

describe('Importing Codex chats', () => {
  const name = (n: number) => `rollout-2026-12-0${n}T10-00-00-${id(n)}.jsonl`;
  const chat = (n: number, meta: object = {}, said = `question ${n}`) =>
    lines(
      {
        type: 'session_meta',
        payload: {
          id: id(n),
          cwd: '/Users/you/app',
          cli_version: '0.180.0',
          source: 'cli',
          ...meta,
        },
      },
      {
        type: 'event_msg',
        timestamp: `2026-12-0${n}T10:00:00.000Z`,
        payload: { type: 'user_message', message: said },
      },
    );
  const split = (n: number) => ({ forked_from_id: id(n), forked_from_ordinal_exclusive: 2 });

  /** A Codex that makes its copy as the real one does: a new file that names the first one. */
  const take = async (files: ReturnType<typeof file>[], asked: Record<string, unknown>[] = []) => {
    const codexHome = path.join(dataDir, 'codex');
    const results = await importCodexChats({
      codexHome,
      installedVersion: '0.180.0',
      projectPath: project,
      files,
      route: { provider: 'sink-box', model: 'qwen' },
      withCodex: (use) =>
        use({
          request: async (method: string, params: Record<string, unknown>) => {
            assert.equal(method, 'thread/fork');
            asked.push(params);
            if (params.ephemeral) return { thread: { id: 'not kept' } };
            const from = path.basename(String(params.path)).slice(-42, -6);
            const copy = id(900 + asked.length + fs.readdirSync(path.join(codexHome)).length * 10);
            const day = path.join(codexHome, 'sessions/2026/12/30');
            fs.mkdirSync(day, { recursive: true });
            fs.writeFileSync(
              path.join(day, `rollout-2026-12-30T10-00-00-${copy}.jsonl`),
              lines({
                type: 'session_meta',
                payload: { id: copy, cwd: params.cwd, forked_from_id: from },
              }),
            );
            return { thread: { id: copy } };
          },
        } as unknown as CodexRpcClient),
    });
    return results;
  };

  it('adds the file unchanged under its day, and has Codex copy it into the project, oldest first', async () => {
    const asked: Record<string, unknown>[] = [];
    const results = await take([file(name(2), chat(2)), file(name(1), chat(1))], asked);
    assert.deepEqual(
      results.map((r) => [r.file, r.status]),
      [
        [name(1), 'added'],
        [name(2), 'added'],
      ],
    );
    const added = path.join(dataDir, 'codex/sessions/2026/12/01', name(1));
    assert.equal(fs.readFileSync(added, 'utf8'), chat(1));
    assert.deepEqual(asked[0], {
      threadId: '',
      path: added,
      cwd: project,
      modelProvider: 'sink-box',
      model: 'qwen',
    });
  });

  it('knows a chat it has, also after Sink moved it to another copy', async () => {
    await take([file(name(1), chat(1))]);
    const codexHome = path.join(dataDir, 'codex');
    const day = path.join(codexHome, 'sessions/2026/12/30');
    const first = fs.readdirSync(day)[0]!;
    const archive = path.join(codexHome, 'archived_sessions');
    fs.mkdirSync(archive);
    fs.renameSync(path.join(day, first), path.join(archive, first));
    fs.writeFileSync(
      path.join(day, name(8)),
      lines({
        type: 'session_meta',
        payload: { id: id(8), cwd: project, forked_from_id: first.slice(-42, -6) },
      }),
    );
    const before = all(codexHome);
    assert.equal((await take([file(name(1), chat(1))]))[0]?.status, 'there');
    assert.deepEqual(all(codexHome), before);
  });

  it('never changes a file that is there with other messages', async () => {
    const there = path.join(dataDir, 'codex/sessions/2026/12/01', name(1));
    fs.mkdirSync(path.dirname(there), { recursive: true });
    fs.writeFileSync(there, chat(1, {}, 'something else'));
    const [result] = await take([file(name(1), chat(1))]);
    assert.equal(result?.status, 'refused');
    assert.match(result?.message ?? '', /Sink changes none/);
    assert.equal(fs.readFileSync(there, 'utf8'), chat(1, {}, 'something else'));
  });

  it('takes along the chats a split-off chat goes on from, and says when they are missing', async () => {
    const files = [
      file(name(3), chat(3, split(2))),
      file(`basis/${name(2)}`, chat(2, split(1))),
      file(`basis/${name(1)}`, chat(1)),
    ];
    const [missing] = await take(files.slice(0, 2));
    assert.match(missing?.message ?? '', /goes on from another one/);
    const asked: Record<string, unknown>[] = [];
    const results = await take(files, asked);
    assert.deepEqual(
      results.map((r) => [r.file, r.status]),
      [[name(3), 'added']],
    );
    assert.deepEqual(
      asked.map((a) => [path.basename(String(a.path)), a.ephemeral === true]),
      [
        [name(1), true],
        [name(2), true],
        [name(3), false],
      ],
      'Codex opens the earlier ones first, the oldest before the others, and keeps no copy of them',
    );
    for (const n of [1, 2, 3])
      assert.ok(fs.existsSync(path.join(dataDir, `codex/sessions/2026/12/0${n}`, name(n))));
  });

  it('goes on from an earlier chat that is here, also when that one went on or was archived', async () => {
    const files = [file(name(3), chat(3, split(2))), file(`basis/${name(2)}`, chat(2))];
    const codexHome = path.join(dataDir, 'codex');
    for (const [folder, text, wanted] of [
      ['sessions/2026/12/02', chat(2) + lines({ type: 'event_msg' }), [name(2), name(3)]],
      ['archived_sessions', chat(2), [name(3)]],
      ['sessions/2026/12/02', chat(2, {}, 'something else'), null],
    ] as const) {
      fs.rmSync(codexHome, { recursive: true, force: true });
      const there = path.join(codexHome, folder, name(2));
      fs.mkdirSync(path.dirname(there), { recursive: true });
      fs.writeFileSync(there, text);
      const asked: Record<string, unknown>[] = [];
      const [result] = await take(files, asked);
      assert.equal(result?.status, wanted ? 'added' : 'refused', result?.message);
      if (wanted)
        assert.deepEqual(
          asked.map((a) => path.basename(String(a.path))),
          wanted,
        );
      const copies = Object.keys(all(codexHome)).filter((f) => f.endsWith(name(2)));
      assert.equal(copies.length, 1, 'no second file of the same chat');
      assert.equal(fs.readFileSync(there, 'utf8'), text);
    }
  });

  it('is exported with every chat it goes on from, also an archived one', async () => {
    const codexHome = path.join(dataDir, 'codex');
    const put = (folder: string, n: number, text: string) => {
      fs.mkdirSync(path.join(codexHome, folder), { recursive: true });
      fs.writeFileSync(path.join(codexHome, folder, name(n)), text);
    };
    put('sessions/2026/12/03', 3, chat(3, split(2)));
    put('archived_sessions', 2, chat(2, split(1)));
    const out = () => exportCodexChat(codexHome, id(3));
    await assert.rejects(out(), /no longer has the file/);
    put('sessions/2026/12/01', 1, chat(1));
    // Older Codex versions copied everything: such a chat goes alone.
    put('sessions/2026/12/04', 4, chat(4, { forked_from_id: id(1) }));
    const files = await out();
    assert.deepEqual(
      await Promise.all(files.map(async (f) => [f.relativePath, await text(await f.open())])),
      [
        [name(3), chat(3, split(2))],
        [`basis/${name(2)}`, chat(2, split(1))],
        [`basis/${name(1)}`, chat(1)],
      ],
    );
    assert.deepEqual(
      (await exportCodexChat(codexHome, id(4))).map((f) => f.relativePath),
      [name(4)],
    );
    assert.deepEqual(await exportCodexChat(codexHome, id(9)), []);
  });

  it("exports a chat's own file only, never what a link in its place leads to", async () => {
    const codexHome = path.join(dataDir, 'codex');
    const day = path.join(codexHome, 'sessions/2026/12/01');
    fs.mkdirSync(day, { recursive: true });
    fs.writeFileSync(path.join(codexHome, 'auth.json'), `{"token":"${'secret'.repeat(200)}"}`);
    const at = path.join(day, name(1));
    fs.writeFileSync(at, chat(1));
    const [found] = await exportCodexChat(codexHome, id(1));
    fs.rmSync(at);
    fs.symlinkSync('../../../../auth.json', at);
    await assert.rejects(found!.open(), 'put there after Sink looked');
    await assert.rejects(exportFile(at, name(1), codexHome), /link/);
  });

  it('refuses what is no chat of the user, with the reason, and takes the rest', async () => {
    const results = await take([
      file('notes.jsonl', '{}\n'),
      file(name(1), '{"type":"other"}\n'),
      file(name(2), chat(3)),
      file(name(4), chat(4, { source: { subagent: 'review' } })),
      file(name(5), chat(5).trimEnd()),
      file(name(6), chat(6, { cli_version: '9.0.0' })),
    ]);
    const said = Object.fromEntries(results.map((r) => [r.file, `${r.status}: ${r.message}`]));
    assert.match(said['notes.jsonl']!, /refused: This is not the name/);
    assert.match(said[name(1)]!, /refused: This is not a Codex chat/);
    assert.match(said[name(2)]!, /refused: .*renamed/);
    assert.match(said[name(4)]!, /refused: .*subagent/);
    assert.match(said[name(5)]!, /refused: .*middle of a line/);
    assert.match(said[name(6)]!, /added: .*Codex 9\.0\.0, and Sink has 0\.180\.0/);
  });
});

describe('Importing Pi chats', () => {
  const name = (n: number) => `2026-12-0${n}T10-00-00-000Z_${id(n)}.jsonl`;
  const chat = (n: number, header: object = {}) =>
    lines(
      { type: 'session', id: id(n), cwd: '/Users/you/app', ...header },
      { type: 'message', message: { role: 'user', content: `question ${n}` } },
    );
  /** A Pi that copies as the real one does; `broken` makes it fail with what Pi prints. */
  const pi = (broken = false) => {
    const bin = path.join(root, `pi-${nth}-${broken}`);
    fs.writeFileSync(
      bin,
      `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path');
if (${broken}) { console.error('Error: Cannot fork'); process.exit(1); }
const from = process.argv[process.argv.indexOf('--fork') + 1];
const [head, ...rest] = fs.readFileSync(from, 'utf8').split('\\n');
const id = require('node:crypto').randomUUID();
const dir = path.join(process.env.PI_CODING_AGENT_DIR, 'sessions', '--' + process.cwd().slice(1).replace(/\\//g, '-') + '--');
fs.mkdirSync(dir, { recursive: true });
const header = { ...JSON.parse(head), id, cwd: process.cwd(), parentSession: from };
fs.writeFileSync(path.join(dir, '2026-12-30T10-00-00-000Z_' + id + '.jsonl'), [JSON.stringify(header), ...rest].join('\\n'));
`,
      { mode: 0o755 },
    );
    return bin;
  };
  const take = (files: ReturnType<typeof file>[], binPath = pi()) =>
    importPiChats({ dataDir, binPath, projectPath: project, files });

  it('has Pi copy the chat into the project, knows it afterwards, and leaves no upload behind', async () => {
    const [added] = await take([file(name(1), chat(1))]);
    assert.equal(added?.status, 'added', added?.message);
    const sessions = all(path.join(getPiAgentDir(dataDir), 'sessions'));
    assert.equal(Object.keys(sessions).length, 1);
    assert.match(Object.keys(sessions)[0]!, new RegExp(added!.externalSessionId!));
    assert.deepEqual(all(getHandOffDir(dataDir)), {});
    const [again] = await take([file(name(1), chat(1))]);
    assert.deepEqual(
      [again?.status, again?.externalSessionId],
      ['there', added?.externalSessionId],
    );
    assert.deepEqual(all(path.join(getPiAgentDir(dataDir), 'sessions')), sessions);
  });

  it('does not take a chat that was forked in Sink for the imported one', async () => {
    const dir = path.join(getPiAgentDir(dataDir), 'sessions/--p--');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, name(7)),
      chat(7, { cwd: project, parentSession: path.join(dir, name(1)) }),
    );
    const [added] = await take([file(name(1), chat(1))]);
    assert.equal(added?.status, 'added', added?.message);
  });

  it('refuses with the reason, also when Pi itself refuses', async () => {
    const results = await take([
      file('notes.jsonl', '{}\n'),
      file(name(1), '{"type":"other"}\n'),
      file(name(2), chat(3)),
      file(name(4), chat(4).trimEnd()),
    ]);
    const said = Object.fromEntries(results.map((r) => [r.file, r.message ?? '']));
    assert.match(said['notes.jsonl']!, /not the name/);
    assert.match(said[name(1)]!, /not a Pi chat/);
    assert.match(said[name(2)]!, /renamed/);
    assert.match(said[name(4)]!, /middle of a line/);
    const [broken] = await take([file(name(5), chat(5))], pi(true));
    assert.equal(broken?.message, 'Pi could not copy the chat: Error: Cannot fork');
    assert.deepEqual(all(getHandOffDir(dataDir)), {});
  });
});
