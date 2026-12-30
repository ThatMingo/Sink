// Chats from someone's own computer, imported into a project: uploaded, checked, and added to Claude Code's own chats
// as new files only. With the real Claude Agent SDK, through the web addresses the screen uses.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  chatPackageNoteRange,
  readChatPackageNote,
  type ImportedChat,
  type Session,
  type Turn,
} from '@sink/shared';
import { createSinkServer } from '../src/app.js';
import { createClaudeConnector } from '../src/connectors/claude.js';
import {
  createMockConnector,
  createTestWorkspace,
  defaultLiteLLMRuntime,
  type TestWorkspace,
} from './test-helpers.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-import-chats-'));
const configDir = path.join(root, 'claude-config');
const oldConfigDir = process.env.CLAUDE_CONFIG_DIR;
process.env.CLAUDE_CONFIG_DIR = configDir;

let ws: TestWorkspace;
let sink: ReturnType<typeof createSinkServer>;
let base: string;
let headers: Record<string, string>;

before(async () => {
  ws = createTestWorkspace();
  sink = createSinkServer({
    config: ws.config,
    store: ws.store,
    litellm: ws.litellm,
    connectors: {
      claude: createClaudeConnector({
        dataDir: ws.dataDir,
        harnessesDir: ws.harnessesDir,
        litellm: () => defaultLiteLLMRuntime(),
      } as Parameters<typeof createClaudeConnector>[0]),
      codex: createMockConnector('codex'),
      pi: createMockConnector('pi'),
    },
  });
  await new Promise<void>((resolve) => sink.server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(sink.server.address() as AddressInfo).port}`;
  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'test-pass-secret-123' }),
  });
  headers = { Cookie: login.headers.get('set-cookie')!.split(';')[0]!, Origin: base };
});

after(async () => {
  await sink.close();
  ws.cleanup();
  fs.rmSync(root, { recursive: true, force: true });
  if (oldConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = oldConfigDir;
});

const MAC = '/Users/you/code/app';

/** A chat as Claude Code on a Mac writes it: one question and answer for each text. */
function chat(id: string, texts: string[], at: string, version = '2.1.300'): string {
  let clock = Date.parse(at);
  let parentUuid: string | null = null;
  const lines: string[] = [];
  const add = (type: 'user' | 'assistant', message: object) => {
    const uuid = crypto.randomUUID();
    clock += 1000;
    lines.push(
      JSON.stringify({
        type,
        uuid,
        parentUuid,
        sessionId: id,
        cwd: MAC,
        isSidechain: false,
        userType: 'external',
        entrypoint: 'claude-desktop',
        version,
        gitBranch: 'main',
        timestamp: new Date(clock).toISOString(),
        message,
      }),
    );
    parentUuid = uuid;
  };
  for (const text of texts) {
    add('user', { role: 'user', content: text });
    add('assistant', {
      id: `msg_${crypto.randomUUID()}`,
      type: 'message',
      role: 'assistant',
      model: 'claude-test-model',
      content: [{ type: 'text', text: `Answer to ${text}` }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 10, output_tokens: 5 },
    });
  }
  return `${lines.join('\n')}\n`;
}

async function newProject(): Promise<{ id: string; path: string }> {
  const res = await fetch(`${base}/api/projects`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'new', name: `p-${crypto.randomUUID().slice(0, 8)}` }),
  });
  return ((await res.json()) as { project: { id: string; path: string } }).project;
}

async function upload(importId: string, relativePath: string, text: string): Promise<number> {
  const body = Buffer.from(text);
  const meta = { importId, relativePath };
  const made = await fetch(`${base}/api/uploads`, {
    method: 'POST',
    headers: {
      ...headers,
      'Tus-Resumable': '1.0.0',
      'Upload-Length': String(body.length),
      'Upload-Metadata': Object.entries(meta)
        .map(([k, v]) => `${k} ${Buffer.from(v).toString('base64')}`)
        .join(','),
    },
  });
  if (made.status !== 201) return made.status;
  // An empty file is whole with that, as for the browser's upload library.
  if (body.length === 0) return 204;
  const sent = await fetch(new URL(made.headers.get('location')!, `${base}/api/uploads`), {
    method: 'PATCH',
    headers: {
      ...headers,
      'Tus-Resumable': '1.0.0',
      'Upload-Offset': '0',
      'Content-Type': 'application/offset+octet-stream',
    },
    body,
  });
  return sent.status;
}

async function finish(projectId: string, importId: string, harnessId = 'claude') {
  const res = await fetch(`${base}/api/projects/${projectId}/import-chats`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ harnessId, importId }),
  });
  return { status: res.status, body: (await res.json()) as { chats: ImportedChat[] } };
}

async function importFiles(projectId: string, files: Record<string, string>) {
  const importId = crypto.randomUUID();
  for (const [name, text] of Object.entries(files))
    assert.equal(await upload(importId, name, text), 204, name);
  const { status, body } = await finish(projectId, importId);
  assert.equal(status, 200, JSON.stringify(body));
  return body.chats;
}

function folderOf(project: { path: string }): string {
  return path.join(
    configDir,
    'projects',
    fs.realpathSync(project.path).replace(/[^a-zA-Z0-9]/g, '-'),
  );
}

describe('Importing Claude Code chats', () => {
  it('adds a chat with its subagents, unchanged, and Sink has its own copy at once', async () => {
    const project = await newProject();
    const id = crypto.randomUUID();
    const text = chat(id, ['first question', 'second question'], '2026-11-01T10:00:00Z');
    const sub = '{"type":"user","isSidechain":true}\n';
    const [result] = await importFiles(project.id, {
      [`${id}.jsonl`]: text,
      [`${id}/subagents/agent-a1.jsonl`]: sub,
      [`${id}/tool-results/b2.txt`]: 'a long output',
    });
    assert.equal(result?.status, 'added');
    assert.ok(result.sessionId);

    const folder = folderOf(project);
    assert.equal(fs.readFileSync(path.join(folder, `${id}.jsonl`), 'utf8'), text);
    assert.equal(
      fs.readFileSync(path.join(folder, id, 'subagents', 'agent-a1.jsonl'), 'utf8'),
      sub,
    );
    assert.equal(
      fs.readFileSync(path.join(folder, id, 'tool-results', 'b2.txt'), 'utf8'),
      'a long output',
    );
    assert.equal(fs.statSync(path.join(folder, `${id}.jsonl`)).mode & 0o777, 0o600);

    // The harness forgets it: Sink's copy, made by the import, is still there.
    fs.rmSync(folder, { recursive: true });
    const turns: Turn[] = ws.store.getSessionTurns(result.sessionId);
    assert.deepEqual(
      turns.map((t) => [t.userMessage.text, t.answerText]),
      [
        ['first question', 'Answer to first question'],
        ['second question', 'Answer to second question'],
      ],
    );
    assert.equal(fs.readdirSync(path.join(ws.dataDir, 'tmp', 'chat-imports')).length, 0);
  });

  it('exports it again for another Sink: every file as it was, behind a note', async () => {
    const project = await newProject();
    const id = crypto.randomUUID();
    const files = {
      [`${id}.jsonl`]: chat(id, ['Grüße 🙂'], '2026-11-01T10:00:00Z'),
      [`${id}/subagents/agent-a1.jsonl`]: '{"type":"user","isSidechain":true}\n',
      [`${id}/tool-results/b2.txt`]: '',
    };
    const [added] = await importFiles(project.id, files);
    fs.writeFileSync(path.join(folderOf(project), id, 'other.txt'), 'not part of a chat');
    const address = `${base}/api/sessions/${added!.sessionId}/export-chat`;
    assert.equal((await fetch(address)).status, 401);
    const res = await fetch(address, { headers });
    assert.equal(res.status, 200);
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.equal(Number(res.headers.get('content-length')), bytes.length);
    const { from, to } = chatPackageNoteRange(bytes.subarray(0, 64).toString());
    const note = readChatPackageNote(bytes.subarray(from, to).toString());
    assert.deepEqual([note.harnessId, note.name, note.renamed], ['claude', 'Grüße 🙂', false]);
    let at = to;
    const back = note.files.map(({ relativePath, size }) => {
      at += size;
      return [relativePath, bytes.subarray(at - size, at).toString()];
    });
    assert.equal(at, bytes.length);
    assert.equal(back[0]![0], `${id}.jsonl`, 'the chat itself stands first');
    assert.deepEqual(Object.fromEntries(back), files);

    await fetch(`${base}/api/sessions/${added!.sessionId}`, {
      method: 'PATCH',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ customLabel: 'Mine' }),
    });
    const again = await (await fetch(address, { headers })).text();
    assert.match(again, /"name":"Mine","renamed":true/);

    fs.rmSync(folderOf(project), { recursive: true });
    const gone = await fetch(address, { headers });
    assert.equal(gone.status, 404);
    assert.match(((await gone.json()) as { error: string }).error, /no longer has the file/);
  });

  it('never writes over a chat that is there', async () => {
    const project = await newProject();
    const id = crypto.randomUUID();
    await importFiles(project.id, {
      [`${id}.jsonl`]: chat(id, ['one'], '2026-11-01T10:00:00Z'),
    });
    const file = path.join(folderOf(project), `${id}.jsonl`);
    const goneOn = `${fs.readFileSync(file, 'utf8')}{"type":"went-on-in-sink"}\n`;
    fs.writeFileSync(file, goneOn);
    const [again] = await importFiles(project.id, {
      [`${id}.jsonl`]: chat(id, ['one', 'two'], '2026-11-01T10:00:00Z'),
    });
    assert.equal(again?.status, 'there');
    assert.ok(again.sessionId);
    assert.equal(fs.readFileSync(file, 'utf8'), goneOn);
  });

  it('goes on after an import that broke off, and refuses when other files are in the way', async () => {
    const project = await newProject();
    const [brokenOff, inTheWay] = [crypto.randomUUID(), crypto.randomUUID()];
    const folder = folderOf(project);
    for (const id of [brokenOff, inTheWay]) {
      fs.mkdirSync(path.join(folder, id, 'subagents'), { recursive: true });
      fs.writeFileSync(path.join(folder, id, 'subagents', 'agent-a.jsonl'), 'here before\n');
    }
    const results = await importFiles(project.id, {
      [`${brokenOff}.jsonl`]: chat(brokenOff, ['x'], '2026-11-01T10:00:00Z'),
      [`${brokenOff}/subagents/agent-a.jsonl`]: 'here before\n',
      [`${inTheWay}.jsonl`]: chat(inTheWay, ['y'], '2026-11-02T10:00:00Z'),
      [`${inTheWay}/subagents/agent-a.jsonl`]: 'something else\n',
    });
    assert.deepEqual(
      results.map((r) => [r.file, r.status]),
      [
        [`${brokenOff}.jsonl`, 'added'],
        [`${inTheWay}.jsonl`, 'refused'],
      ],
    );
    assert.equal(fs.existsSync(path.join(folder, `${inTheWay}.jsonl`)), false);
    assert.equal(
      fs.readFileSync(path.join(folder, inTheWay, 'subagents', 'agent-a.jsonl'), 'utf8'),
      'here before\n',
    );
  });

  it('refuses what is no whole Claude Code chat, says why, and still takes the good ones', async () => {
    const project = await newProject();
    const [good, codex, renamed, cut, helper] = Array.from({ length: 5 }, () =>
      crypto.randomUUID(),
    ) as [string, string, string, string, string];
    const whole = chat(good, ['fine'], '2026-11-01T10:00:00Z');
    const results = await importFiles(project.id, {
      [`${good}.jsonl`]: whole,
      [`${codex}.jsonl`]: '{"type":"session_meta","payload":{"id":"x"}}\n',
      [`${renamed}.jsonl`]: whole,
      [`${cut}.jsonl`]: chat(cut, ['cut'], '2026-11-01T10:00:00Z').slice(0, -20),
      [`${helper}.jsonl`]: chat(helper, ['h'], '2026-11-01T10:00:00Z').replaceAll(
        '"isSidechain":false',
        '"isSidechain":true',
      ),
      'notes.jsonl': whole,
    });
    const of = (name: string) => results.find((r) => r.file === `${name}.jsonl`)!;
    assert.equal(of(good).status, 'added');
    assert.match(of(codex).message ?? '', /not a Claude Code chat/);
    assert.match(of(renamed).message ?? '', /renamed/);
    assert.match(of(cut).message ?? '', /middle of a line/);
    assert.match(of(helper).message ?? '', /no messages/);
    assert.match(of('notes').message ?? '', /not the name/);
    assert.deepEqual(fs.readdirSync(folderOf(project)), [`${good}.jsonl`]);
  });

  it('keeps the order of the chats: the one used last stands first', async () => {
    const project = await newProject();
    const ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    const days = ['2026-11-05', '2026-11-20', '2026-11-10'];
    await importFiles(
      project.id,
      Object.fromEntries(
        ids.map((id, i) => [`${id}.jsonl`, chat(id, [days[i]!], `${days[i]}T10:00:00Z`)]),
      ),
    );
    const listed = ws.store
      .listSessions(project.id)
      .sort((a: Session, b: Session) => b.lastActivityAt.localeCompare(a.lastActivityAt));
    assert.deepEqual(
      listed.map((s) => s.title),
      ['2026-11-20', '2026-11-10', '2026-11-05'],
    );
  });

  it('refuses paths out of the import, an unknown import, and a harness without a way', async () => {
    const project = await newProject();
    const importId = crypto.randomUUID();
    assert.equal(await upload(importId, '../../evil.jsonl', 'x\n'), 400);
    assert.equal(await upload('../../x', 'a.jsonl', 'x\n'), 400);
    assert.equal((await finish(project.id, importId)).status, 400);
    const id = crypto.randomUUID();
    await upload(importId, `${id}.jsonl`, chat(id, ['q'], '2026-11-01T10:00:00Z'));
    assert.equal((await finish(project.id, importId, 'pi')).status, 400);
    // Nothing was lost by the failed try.
    assert.equal((await finish(project.id, importId)).body.chats[0]?.status, 'added');
  });
});
