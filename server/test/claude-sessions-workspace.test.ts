// Claude Code's chats read, listed and deleted through the workspace service (M2d part 1), with the real Claude Agent
// SDK: what Sink shows must be what the SDK gives when it reads Claude Code's files on the same disk itself.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { buildTurnsFromClaudeMessages } from '../src/connectors/claude-utils.js';
import { createClaudeConnector } from '../src/connectors/claude.js';
import type { ClaudeSdkModule } from '../src/connectors/claude/sdk-types.js';
import { createWorkspaceSessionStore } from '../src/connectors/claude/session-store.js';
import type { HarnessConnector } from '../src/connectors/types.js';
import { createTestWorkspace, defaultLiteLLMRuntime, type TestWorkspace } from './test-helpers.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-claude-sessions-'));
const configDir = path.join(root, 'claude-config');
const oldConfigDir = process.env.CLAUDE_CONFIG_DIR;
process.env.CLAUDE_CONFIG_DIR = configDir;

let ws: TestWorkspace;
let claude: HarnessConnector;
let sdk: ClaudeSdkModule;

before(async () => {
  ws = createTestWorkspace();
  claude = createClaudeConnector({
    dataDir: ws.dataDir,
    harnessesDir: ws.harnessesDir,
    litellm: () => defaultLiteLLMRuntime(),
  } as Parameters<typeof createClaudeConnector>[0]);
  sdk = (await import('@anthropic-ai/claude-agent-sdk')) as unknown as ClaudeSdkModule;
});

after(async () => {
  await claude.closeAllProcesses();
  ws.cleanup();
  fs.rmSync(root, { recursive: true, force: true });
  if (oldConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = oldConfigDir;
});

/** Claude Code's folder name for a project, as Claude Code itself makes it (short paths). */
function folderOf(projectPath: string): string {
  return path.join(
    configDir,
    'projects',
    fs.realpathSync(projectPath).replace(/[^a-zA-Z0-9]/g, '-'),
  );
}

interface Line {
  [key: string]: unknown;
}

let clock = Date.parse('2026-12-01T10:00:00Z');
function stamp(): string {
  clock += 1000;
  return new Date(clock).toISOString();
}

function user(sessionId: string, cwd: string, parentUuid: string | null, text: string): Line {
  return {
    type: 'user',
    uuid: crypto.randomUUID(),
    parentUuid,
    sessionId,
    cwd,
    isSidechain: false,
    userType: 'external',
    version: '2.1.341',
    gitBranch: 'main',
    timestamp: stamp(),
    message: { role: 'user', content: text },
  };
}

function assistant(sessionId: string, cwd: string, parentUuid: string, text: string): Line {
  return {
    type: 'assistant',
    uuid: crypto.randomUUID(),
    parentUuid,
    sessionId,
    cwd,
    isSidechain: false,
    userType: 'external',
    version: '2.1.341',
    gitBranch: 'main',
    timestamp: stamp(),
    message: {
      id: `msg_${crypto.randomUUID()}`,
      type: 'message',
      role: 'assistant',
      model: 'claude-test-model',
      content: [{ type: 'text', text }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 10, output_tokens: 5 },
    },
  };
}

function writeSession(dir: string, id: string, lines: Line[]): string {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  return file;
}

/** A chat of `turns` questions and answers; returns its lines. */
function chat(id: string, cwd: string, turns: string[]): Line[] {
  const lines: Line[] = [];
  let parent: string | null = null;
  for (const t of turns) {
    const u = user(id, cwd, parent, t);
    const a = assistant(id, cwd, u.uuid as string, `Answer to ${t}`);
    lines.push(u, a);
    parent = a.uuid as string;
  }
  return lines;
}

const plainList = (list: Awaited<ReturnType<HarnessConnector['listSessions']>>) =>
  list.map((s) => ({
    id: s.externalSessionId,
    title: s.title,
    createdAt: s.createdAt,
    lastActivityAt: s.lastActivityAt,
    branch: s.worktreeBranch,
  }));

/** When the newest message in a chat's file was written, read here on its own. */
function newestMessageAt(id: string): string {
  const projects = path.join(configDir, 'projects');
  const dir = fs
    .readdirSync(projects)
    .find((d) => fs.existsSync(path.join(projects, d, `${id}.jsonl`)))!;
  const lines = fs
    .readFileSync(path.join(projects, dir, `${id}.jsonl`), 'utf8')
    .trim()
    .split('\n');
  const messages = lines
    .map((l) => JSON.parse(l) as Line)
    .filter((l) => l.type === 'user' || l.type === 'assistant');
  return messages
    .map((l) => l.timestamp as string)
    .sort()
    .at(-1)!;
}

/** The list the SDK makes when it reads Claude Code's files itself, with the time of each chat's newest message. */
async function listedBySdkItself(dir: string) {
  const sessions = (await sdk.listSessions!({ dir })) ?? [];
  return sessions
    .map((s) => ({
      id: s.sessionId,
      title: s.customTitle || s.summary || s.firstPrompt?.slice(0, 80) || undefined,
      createdAt: s.createdAt ? new Date(s.createdAt).toISOString() : undefined,
      lastActivityAt: newestMessageAt(s.sessionId),
      branch: s.gitBranch ?? null,
    }))
    .sort((a, b) => Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt));
}

describe('Claude Code chats through the Workspace', () => {
  it('the list is the one the SDK makes from the files itself, and follows lines added later', async () => {
    const project = await ws.store.createNewProject('listed');
    const dir = folderOf(project.path);
    const a = crypto.randomUUID();
    const b = crypto.randomUUID();
    const aLines = chat(a, project.path, ['first question', 'second question']);
    writeSession(dir, a, aLines);
    writeSession(dir, b, [
      ...chat(b, project.path, ['other chat']),
      { type: 'custom-title', customTitle: 'Named by hand', sessionId: b },
    ]);
    // A subagent's own file (older Claude Code) is not a chat.
    writeSession(dir, `agent-${crypto.randomUUID()}`, chat(a, project.path, ['subagent']));

    const listed = plainList(await claude.listSessions(project.path, {}));
    assert.deepEqual(listed, await listedBySdkItself(project.path));
    assert.deepEqual(listed.map((s) => s.id).sort(), [a, b].sort());
    assert.equal(listed.find((s) => s.id === b)?.title, 'Named by hand');

    // Claude Code adds lines (a new title, more messages): only those are read, and the list follows.
    const more = chat(a, project.path, ['third question']);
    more[0].parentUuid = aLines.at(-1)!.uuid;
    fs.appendFileSync(
      path.join(dir, `${a}.jsonl`),
      [...more, { type: 'custom-title', customTitle: 'Renamed later', sessionId: a }]
        .map((l) => JSON.stringify(l))
        .join('\n') + '\n',
    );
    const after = plainList(await claude.listSessions(project.path, {}));
    assert.deepEqual(after, await listedBySdkItself(project.path));
    assert.equal(after.find((s) => s.id === a)?.title, 'Renamed later');

    // A file replaced by a shorter one is read again from the start.
    writeSession(dir, a, chat(a, project.path, ['started over']));
    const again = plainList(await claude.listSessions(project.path, {}));
    assert.deepEqual(again, await listedBySdkItself(project.path));
  });

  // Claude Code 2.1.358 adds a line without a time when its program closes (owner, 2026-12-31: chats an hour old said 19m).
  it('closing Claude Code is no activity, a new message is, also one written outside Sink', async () => {
    const project = await ws.store.createNewProject('closed');
    const id = crypto.randomUUID();
    const lines = chat(id, project.path, ['a question']);
    const file = writeSession(folderOf(project.path), id, lines);
    const listed = async () => (await claude.listSessions(project.path, {}))[0]!.lastActivityAt;
    const answered = lines.at(-1)!.timestamp;
    assert.equal(await listed(), answered);

    fs.appendFileSync(file, JSON.stringify({ type: 'cost-state', sessionId: id }) + '\n');
    assert.equal(await listed(), answered, 'looked at before and after');
    const fresh = createClaudeConnector({
      dataDir: ws.dataDir,
      harnessesDir: ws.harnessesDir,
      litellm: () => defaultLiteLLMRuntime(),
    } as Parameters<typeof createClaudeConnector>[0]);
    const [seenFirst] = await fresh.listSessions(project.path, {});
    assert.equal(seenFirst!.lastActivityAt, answered, 'looked at only after');

    const more = chat(id, project.path, ['another question']);
    fs.appendFileSync(file, more.map((l) => JSON.stringify(l)).join('\n') + '\n');
    assert.equal(await listed(), more.at(-1)!.timestamp);
  });

  it('a chat in a folder without a branch has none, though Claude Code writes "HEAD" for it', async () => {
    const project = await ws.store.createNewProject('no-branch');
    const without = crypto.randomUUID();
    const on = crypto.randomUUID();
    writeSession(
      folderOf(project.path),
      without,
      chat(without, project.path, ['no repository']).map((line) => ({
        ...line,
        gitBranch: 'HEAD',
      })),
    );
    writeSession(folderOf(project.path), on, chat(on, project.path, ['on a branch']));
    const listed = plainList(await claude.listSessions(project.path, {}));
    assert.equal(listed.find((s) => s.id === without)?.branch, null);
    assert.equal(listed.find((s) => s.id === on)?.branch, 'main');
  });

  it('reading only the lines added since the last look gives the same summary as reading the whole file', async () => {
    const project = await ws.store.createNewProject('grown');
    const dir = folderOf(project.path);
    const id = crypto.randomUUID();
    const first = chat(id, project.path, ['one']);
    writeSession(dir, id, first);
    const kept = createWorkspaceSessionStore(async () => sdk);
    const key = path.basename(dir);
    await kept.listSessionSummaries(key);

    const more = chat(id, project.path, ['two', 'three']);
    more[0].parentUuid = first.at(-1)!.uuid;
    more.push({ type: 'custom-title', customTitle: 'Title at the end', sessionId: id });
    const text = more.map((l) => JSON.stringify(l)).join('\n') + '\n';
    // Claude Code still writing the last line (the title): it is left for the next look.
    fs.appendFileSync(path.join(dir, `${id}.jsonl`), text.slice(0, -40));
    const half = await kept.listSessionSummaries(key);
    const fresh = () => createWorkspaceSessionStore(async () => sdk).listSessionSummaries(key);
    assert.deepEqual(half, await fresh(), 'the line cut short is not read yet');
    fs.appendFileSync(path.join(dir, `${id}.jsonl`), text.slice(-40));
    const whole = await kept.listSessionSummaries(key);
    assert.deepEqual(whole, await fresh());
    assert.equal(whole[0].data.customTitle, 'Title at the end');
  });

  it('a chat reads back as the SDK reads it itself, on the current branch after an edit', async () => {
    const project = await ws.store.createNewProject('branched');
    const dir = folderOf(project.path);
    const id = crypto.randomUUID();
    const [u1, a1, u2, a2] = chat(id, project.path, ['hello', 'old question']);
    const u2b = user(id, project.path, a1.uuid as string, 'edited question');
    const a2b = assistant(id, project.path, u2b.uuid as string, 'Answer to the edit');
    writeSession(dir, id, [u1, a1, u2, a2, u2b, a2b]);

    const itself = await sdk.getSessionMessages!(id, { dir: project.path });
    const store = createWorkspaceSessionStore(async () => sdk);
    assert.deepEqual(
      await sdk.getSessionMessages!(id, { dir: project.path, sessionStore: store }),
      itself,
    );

    const loaded = await claude.loadSessionTranscript(project.path, id, {});
    const expected = await buildTurnsFromClaudeMessages({
      messages: itself,
      sessionId: id,
      projectPath: project.path,
    });
    assert.deepEqual(
      loaded.turns.map((t) => [t.userMessage.text, t.answerText]),
      expected.turns.map((t) => [t.userMessage.text, t.answerText]),
    );
    assert.deepEqual(
      loaded.turns.map((t) => t.userMessage.text),
      ['hello', 'edited question'],
    );
  });

  it('a compacted chat shows the part before the compaction too', async () => {
    const project = await ws.store.createNewProject('compacted');
    const dir = folderOf(project.path);
    const id = crypto.randomUUID();
    const early = chat(id, project.path, ['earlier request']);
    const boundary = {
      type: 'system',
      subtype: 'compact_boundary',
      uuid: crypto.randomUUID(),
      parentUuid: null,
      logicalParentUuid: early.at(-1)!.uuid,
      sessionId: id,
      cwd: project.path,
      isSidechain: false,
      timestamp: stamp(),
      content: 'Conversation compacted',
      compactMetadata: { trigger: 'manual', preTokens: 1000 },
    };
    const summary = {
      ...user(id, project.path, boundary.uuid, 'This session is being continued. Summary.'),
      isCompactSummary: true,
      isVisibleInTranscriptOnly: true,
    };
    const later = chat(id, project.path, ['later request']);
    later[0].parentUuid = summary.uuid;
    writeSession(dir, id, [...early, boundary, summary, ...later]);

    const loaded = await claude.loadSessionTranscript(project.path, id, {});
    const texts = loaded.turns.map((t) => t.userMessage.text);
    assert.ok(texts.includes('earlier request'), `before the compaction: ${JSON.stringify(texts)}`);
    assert.ok(texts.includes('later request'));
    assert.ok(texts.indexOf('earlier request') < texts.indexOf('later request'));
  });

  it('chats made in a worktree of the project are listed and read too', async () => {
    const project = await ws.store.createNewProject('with-worktree');
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'safe.directory=*', ...args], { cwd: project.path });
    git('init', '-q', '-b', 'main');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'x');
    const tree = path.join(root, 'trees', 'side');
    git('worktree', 'add', '-q', '-b', 'side', tree);
    const realTree = fs.realpathSync(tree);
    const id = crypto.randomUUID();
    writeSession(folderOf(realTree), id, chat(id, realTree, ['made in the worktree']));
    const main = crypto.randomUUID();
    writeSession(folderOf(project.path), main, chat(main, project.path, ['made in the project']));

    const listed = plainList(await claude.listSessions(project.path, {}));
    assert.deepEqual(listed.map((s) => s.id).sort(), [id, main].sort());
    assert.deepEqual(listed, await listedBySdkItself(project.path));
    const loaded = await claude.loadSessionTranscript(project.path, id, {});
    assert.deepEqual(
      loaded.turns.map((t) => t.userMessage.text),
      ['made in the worktree'],
    );
  });

  it('a chat of any size is listed part by part, the same as in one go, also as it grows', async () => {
    const project = await ws.store.createNewProject('in-parts');
    const dir = folderOf(project.path);
    const id = crypto.randomUUID();
    const texts = ['first', 'x'.repeat(5_000), 'žluťoučký 🐎'.repeat(40), 'last'];
    const file = writeSession(dir, id, chat(id, project.path, texts));
    const list = async (partBytes?: number) => {
      const store = createWorkspaceSessionStore(async () => sdk, { partBytes });
      const read = () => store.listSessionSummaries(path.basename(dir));
      return { first: await read(), read };
    };
    const whole = await list();
    assert.equal(whole.first.length, 1);
    // Smaller than one line, uneven, and exactly the file's size.
    const parts = await Promise.all([64, 1_000, 7_777, fs.statSync(file).size].map(list));
    for (const p of parts) assert.deepEqual(p.first, whole.first);

    const more = chat(id, project.path, ['and more'.repeat(300)]);
    fs.appendFileSync(file, more.map((l) => JSON.stringify(l)).join('\n') + '\n');
    const grown = (await list()).first;
    assert.notDeepEqual(grown, whole.first);
    for (const p of parts) assert.deepEqual(await p.read(), grown);
  });

  it('one chat Sink can’t read doesn’t take the project’s other chats with it', async () => {
    const project = await ws.store.createNewProject('one-huge');
    const dir = folderOf(project.path);
    const small = crypto.randomUUID();
    writeSession(dir, small, chat(small, project.path, ['small']));
    // Over the 128 MB Sink reads into memory: many lines are fine, one endless line is not.
    const many = crypto.randomUUID();
    const manyFile = writeSession(dir, many, chat(many, project.path, ['many lines']));
    const pad = `${JSON.stringify({ type: 'padding', x: 'x'.repeat(15 * 1024 * 1024) })}\n`;
    for (let i = 0; i < 9; i++) fs.appendFileSync(manyFile, pad);
    const endless = crypto.randomUUID();
    fs.writeFileSync(path.join(dir, `${endless}.jsonl`), '');
    fs.truncateSync(path.join(dir, `${endless}.jsonl`), 130 * 1024 * 1024);

    const said: string[] = [];
    const connector = createClaudeConnector({
      dataDir: ws.dataDir,
      harnessesDir: ws.harnessesDir,
      litellm: () => defaultLiteLLMRuntime(),
      onLog: (_level: string, message: string) => said.push(message),
    } as Parameters<typeof createClaudeConnector>[0]);
    for (let i = 0; i < 2; i++) {
      const listed = await connector.listSessions(project.path, {});
      const names = Object.fromEntries(listed.map((l) => [l.externalSessionId, l.title]));
      assert.deepEqual(names, { [small]: 'small', [many]: 'many lines', [endless]: undefined });
    }
    const left = said.filter((m) => m.includes('listed without its name'));
    assert.equal(left.length, 1, 'said once, not at every refresh');
    assert.match(left[0], new RegExp(endless));
    await assert.rejects(
      () => connector.loadSessionTranscript(project.path, many, {}),
      /this chat is bigger than Sink can show \(128 MB\)\. Claude Code still has all of it/,
    );
  });

  it('delete removes the chat’s file and folder through the Workspace, and a chat already gone is fine', async () => {
    const project = await ws.store.createNewProject('deleted');
    const dir = folderOf(project.path);
    const id = crypto.randomUUID();
    const other = crypto.randomUUID();
    const file = writeSession(dir, id, chat(id, project.path, ['to delete']));
    fs.mkdirSync(path.join(dir, id, 'subagents'), { recursive: true });
    fs.writeFileSync(path.join(dir, id, 'subagents', 'agent-x.jsonl'), '{}\n');
    const kept = writeSession(dir, other, chat(other, project.path, ['to keep']));

    await claude.deleteSession!(project.path, id, {});
    assert.ok(!fs.existsSync(file), 'the chat is gone');
    assert.ok(!fs.existsSync(path.join(dir, id)), 'its folder is gone');
    assert.ok(fs.existsSync(kept), 'other chats stay');
    await claude.deleteSession!(project.path, id, {});
    assert.deepEqual(
      plainList(await claude.listSessions(project.path, {})).map((s) => s.id),
      [other],
    );
  });

  it('a session name that would leave Claude Code’s folder is never read or deleted', async () => {
    const store = createWorkspaceSessionStore(async () => sdk);
    const outside = path.join(root, 'outside.jsonl');
    fs.writeFileSync(outside, `${JSON.stringify({ type: 'user', uuid: 'x' })}\n`);
    assert.equal(await store.load({ projectKey: '..', sessionId: 'outside' }), null);
    assert.equal(await store.load({ projectKey: 'p', sessionId: '../../outside' }), null);
    await store.delete({ projectKey: '..', sessionId: 'outside' });
    assert.ok(fs.existsSync(outside));
  });
});
