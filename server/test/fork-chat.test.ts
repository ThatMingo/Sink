// Fork (CHAT.md, "Agent reply"): a new chat with everything up to a reply. Claude Code with its real Agent SDK, Codex
// and what Sink does around them with stand-ins; the real programs do it in server/real-agents/agents.test.ts.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { Session, Turn, WorkBlockItem } from '@sink/shared';
import { createClaudeConnector } from '../src/connectors/claude.js';
import { createCodexConnector } from '../src/connectors/codex.js';
import type { ChatForkPoint, HarnessConnector } from '../src/connectors/types.js';
import { mergeImportedTurns } from '../src/transcript-merge.js';
import { withEnv, writeFakeCodex } from './fake-harnesses.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
  defaultLiteLLMRuntime,
  type TestWorkspace,
} from './test-helpers.js';

let ws: TestWorkspace;
let project: { id: string; path: string };
beforeEach(async () => {
  ws = createTestWorkspace();
  project = await ws.store.createNewProject('demo');
});
afterEach(() => ws.cleanup());

const at = (minute: number) => new Date(Date.UTC(2026, 11, 30, 10, minute)).toISOString();

function turn(n: number, more: Partial<Turn> = {}): Turn {
  return {
    id: `turn-${n}`,
    sessionId: 'first',
    harnessId: 'codex',
    externalTurnId: `ext-${n}`,
    userMessage: { text: `question ${n}`, attachments: [], createdAt: at(n * 10) },
    status: 'completed',
    startedAt: at(n * 10),
    completedAt: at(n * 10 + 1),
    preWorkText: '',
    workItems: [],
    answerText: `answer ${n}`,
    ...more,
  } as Turn;
}

function chat(more: Partial<Session> = {}): Session {
  return ws.store.upsertSession({
    id: 'first',
    projectId: project.id,
    harnessId: 'codex',
    externalSessionId: 'thread-1',
    title: 'Plan',
    customLabel: null,
    model: 'box/qwen',
    effort: 'high',
    approvalMode: 'auto',
    createdAt: at(0),
    lastActivityAt: at(0),
    activeTurnId: null,
    queuedMessages: [],
    signs: { working: false, failed: false, newMessages: false },
    ...more,
  } as unknown as Session);
}

/** A harness that has the chat's turns and notes where it is asked to cut. */
function harness(native: Turn[], more: Partial<HarnessConnector> = {}) {
  const cuts: ChatForkPoint[] = [];
  const connector = createMockConnector('codex', {
    loadSessionTranscript: async () => ({ turns: structuredClone(native) }),
    forkChat: async (_path, _id, point) => {
      cuts.push(point);
      return { externalSessionId: `fork-${cuts.length}` };
    },
    ...more,
  });
  return { cuts, sm: createTestSessionManager(ws, { codex: connector }) };
}

describe('Forking a chat', () => {
  it('makes a new chat with everything up to the reply, and leaves the first one as it was', async () => {
    const step = { type: 'step', id: 's', step: { id: 's', sessionId: 'first', turnId: 'turn-1' } };
    const turns = [
      turn(1, { workItems: [step as unknown as WorkBlockItem], canUndo: true, canRetry: true }),
      turn(2, { pictures: [{ path: '/tmp/shot.png', mtimeMs: 5 }] }),
      turn(3),
    ];
    chat({ pinned: true });
    ws.store.saveSessionTurns('first', turns);
    const { cuts, sm } = harness(turns);
    const before = structuredClone([
      ws.store.getSession('first'),
      ws.store.getSessionTurns('first'),
    ]);

    const fork = await sm.forkChat('first', 'turn-2');
    assert.deepEqual(cuts, [{ last: 'ext-2', next: 'ext-3' }]);
    assert.deepEqual(
      [fork.externalSessionId, fork.customLabel, fork.model, fork.effort, fork.pinned],
      ['fork-1', 'Plan (fork)', 'box/qwen', 'high', false],
    );
    const copies = ws.store.getSessionTurns(fork.id);
    assert.deepEqual(
      copies.map((t) => [t.userMessage.text, t.answerText, t.sessionId, t.canUndo]),
      [
        ['question 1', 'answer 1', fork.id, false],
        ['question 2', 'answer 2', fork.id, false],
      ],
    );
    assert.ok(!copies.some((t) => turns.some((old) => old.id === t.id)));
    assert.deepEqual(copies[1]!.pictures, turns[1]!.pictures, 'the pictures come along');
    const copied = copies[0]!.workItems[0]!;
    assert.ok(copied.type === 'step');
    assert.deepEqual([copied.step.sessionId, copied.step.turnId], [fork.id, copies[0]!.id]);
    assert.deepEqual(fork.forkedFrom, { sessionId: 'first', turnId: copies[1]!.id });
    assert.deepEqual(
      [ws.store.getSession('first'), ws.store.getSessionTurns('first')],
      before,
      'the first chat is as it was',
    );

    // The whole chat, and a fork of a fork: names that aren't taken.
    const whole = await sm.forkChat('first', 'turn-3');
    assert.deepEqual(cuts.at(-1), { last: 'ext-3', next: null });
    assert.equal(whole.customLabel, 'Plan (fork 2)');
  });

  it('a message sent into a running turn belongs to its reply, also where the harness keeps it as a turn', async () => {
    const steer = {
      type: 'steer',
      id: 'x',
      text: 'and faster',
      attachments: [],
      createdAt: at(11),
    };
    const own = [turn(1, { workItems: [steer as WorkBlockItem] }), turn(2)];
    chat();
    ws.store.saveSessionTurns('first', own);
    const { cuts, sm } = harness([
      turn(1),
      turn(5, { userMessage: { text: 'and faster', attachments: [], createdAt: at(11) } }),
      turn(2),
    ]);
    await sm.forkChat('first', 'turn-1');
    assert.deepEqual(cuts, [{ last: 'ext-1', next: 'ext-2' }]);
  });

  it('says why not, and makes nothing', async () => {
    chat();
    ws.store.saveSessionTurns('first', [
      turn(1),
      turn(2, { externalTurnId: null, userMessage: { text: 'gone', attachments: [] } as never }),
      turn(3, { completedAt: null, status: 'running' }),
    ]);
    const { cuts, sm } = harness([turn(1)]);
    await assert.rejects(sm.forkChat('first', 'nope'), /Turn not found/);
    await assert.rejects(sm.forkChat('first', 'turn-2'), /doesn't have this message/);
    await assert.rejects(sm.forkChat('first', 'turn-3'), /still works on this reply/);
    const { sm: refuses } = harness([turn(1)], {
      forkChat: () => Promise.reject(new Error('no room')),
    });
    await assert.rejects(refuses.forkChat('first', 'turn-1'), /could not fork this chat: no room/);
    const { sm: cannot } = harness([turn(1)], { forkChat: undefined });
    await assert.rejects(cannot.forkChat('first', 'turn-1'), /has no way to fork a chat/);
    chat({ readOnly: true, readOnlyReason: 'Only to read' });
    await assert.rejects(sm.forkChat('first', 'turn-1'), /Only to read/);
    assert.deepEqual(cuts, []);
    assert.equal(ws.store.listSessions(project.id).length, 1);
  });
});

describe("The harness's id of a message, which Fork cuts by", () => {
  const imported = (n: number, text: string, minute: number) =>
    turn(n, {
      userMessage: { text, attachments: [], createdAt: at(minute) },
      startedAt: at(minute),
    });
  const local = (n: number, text: string, minute: number, externalTurnId: string | null) =>
    turn(n, {
      externalTurnId,
      userMessage: { text, attachments: [], createdAt: at(minute) },
      startedAt: at(minute),
    });
  const ids = (own: Turn[], theirs: Turn[]) =>
    mergeImportedTurns(own, theirs).map((t) => [t.id, t.externalTurnId]);

  it("comes to Sink's older copy when no other message can be meant", () => {
    assert.deepEqual(
      ids(
        [local(11, 'yes', 10, null), local(12, 'build it', 30, null)],
        [imported(1, 'yes', 10), imported(2, 'build it', 50)],
      ),
      [
        ['turn-11', 'ext-1'],
        ['turn-12', 'ext-2'],
      ],
    );
  });

  it('comes to a message with only a picture, sent at the same time', () => {
    const picture = (turn: Turn, name = 'shot.png'): Turn => ({
      ...turn,
      userMessage: { ...turn.userMessage, text: '', attachments: [{ id: name, name } as never] },
    });
    const claude = (turn: Turn): Turn => ({ ...turn, harnessId: 'claude' });
    assert.deepEqual(
      ids(
        [local(11, 'yes', 10, null), picture(local(12, '', 30, null))].map(claude),
        [imported(1, 'yes', 10), picture(imported(2, '', 30), 'image')].map(claude),
      ),
      [
        ['turn-11', 'ext-1'],
        ['turn-12', 'ext-2'],
      ],
    );
  });

  it('is not guessed when the same words were sent more than once', () => {
    const [first] = ids(
      [local(11, 'go on', 1, null), local(12, 'go on', 5, null)],
      [imported(1, 'go on', 30), imported(2, 'go on', 40)],
    );
    assert.deepEqual(first, ['turn-11', null]);
  });
});

describe('Claude Code', () => {
  for (const second of ['two', 'a picture'])
    it(`forks with its own Agent SDK after ${second}: a new file, the first one untouched`, async () => {
      const configDir = path.join(ws.rootDir, 'claude-config');
      const id = crypto.randomUUID();
      const uuids: string[] = [];
      const lines = ['one', second, 'three'].flatMap((text, n) =>
        (['user', 'assistant'] as const).map((type, k) => {
          const parentUuid = uuids.at(-1) ?? null;
          uuids.push(crypto.randomUUID());
          const picture = {
            type: 'image',
            source: { type: 'base64', media_type: 'image/png', data: '' },
          };
          const words = text === 'a picture' ? [picture] : text;
          const content = type === 'user' ? words : [{ type: 'text', text: `re ${text}` }];
          return JSON.stringify({
            ...{ type, uuid: uuids.at(-1), parentUuid, sessionId: id, cwd: project.path },
            ...{ isSidechain: false, userType: 'external', version: '2.1.358' },
            timestamp: at(n * 10 + k),
            message: { role: type, content, ...(k ? { id: `msg_${n}`, type: 'message' } : {}) },
          });
        }),
      );
      const folder = path.join(
        configDir,
        'projects',
        fs.realpathSync(project.path).replace(/[^a-zA-Z0-9]/g, '-'),
      );
      fs.mkdirSync(folder, { recursive: true });
      const file = path.join(folder, `${id}.jsonl`);
      fs.writeFileSync(file, `${lines.join('\n')}\n`);
      await withEnv({ CLAUDE_CONFIG_DIR: configDir }, async () => {
        const claude = createClaudeConnector({
          dataDir: ws.dataDir,
          harnessesDir: ws.harnessesDir,
          litellm: () => defaultLiteLLMRuntime(),
        });
        const point = { last: uuids[2]!, next: uuids[4]! };
        const forked = await claude.forkChat!(project.path, id, point, { title: 'One (fork)' });
        const { turns } = await claude.loadSessionTranscript(
          project.path,
          forked.externalSessionId,
        );
        assert.deepEqual(
          turns.map((t) => [t.externalTurnId, t.userMessage.text, t.answerText]),
          [
            [forked.turnIds!.get(uuids[0]!), 'one', 're one'],
            [forked.turnIds!.get(uuids[2]!), second === 'two' ? 'two' : '', `re ${second}`],
          ],
        );
        assert.deepEqual(
          turns.map((t) => t.userMessage.attachments.map((a) => [a.kind, a.mimeType])),
          [[], second === 'two' ? [] : [['image', 'image/png']]],
        );
        assert.equal(fs.readFileSync(file, 'utf8'), `${lines.join('\n')}\n`);
        assert.deepEqual(
          fs.readdirSync(folder).sort(),
          [`${id}.jsonl`, `${forked.externalSessionId}.jsonl`].sort(),
        );
        await assert.rejects(
          claude.forkChat!(project.path, id, { last: 'x', next: 'not there' }, { title: 'T' }),
          /no message to fork this chat after/,
        );
      });
    });
});

describe('Codex', () => {
  const codexWith = (opts: Parameters<typeof writeFakeCodex>[1]) => {
    const fake = writeFakeCodex(ws, opts);
    const codex = createCodexConnector({
      dataDir: ws.dataDir,
      harnessesDir: ws.harnessesDir,
      litellm: () => defaultLiteLLMRuntime(),
    });
    return { fake, codex };
  };

  it('forks with its own command, and tells the total that the new chat goes on from', async () => {
    const total = { totalTokens: 30, inputTokens: 20, cachedInputTokens: 0, outputTokens: 10 };
    const { fake, codex } = codexWith({
      results: { 'thread/fork': { thread: { id: 'new', path: '/there' } } },
      notify: {
        'thread/fork': [
          {
            method: 'thread/tokenUsage/updated',
            params: { threadId: 'new', tokenUsage: { total } },
          },
          { method: 'thread/started', params: { thread: { id: 'new' } } },
        ],
      },
    });
    await withEnv({ CODEX_BIN: fake.bin }, async () => {
      const forked = await codex.forkChat!(
        project.path,
        't1',
        { last: 'b', next: 'c' },
        { title: 'T' },
      );
      assert.deepEqual([forked.externalSessionId, forked.externalSessionPath], ['new', '/there']);
      const carried = forked.runningTotals!['codex-chat']!;
      assert.deepEqual([carried.input, carried.output], [20, 10]);
      const asked = fake.sent().find((m) => m.method === 'thread/fork');
      assert.deepEqual(asked?.params, { threadId: 't1', lastTurnId: 'b', cwd: project.path });
    });
  });

  it('says in plain words why a chat with a fork stays', async () => {
    const { fake, codex } = codexWith({
      fail: ['thread/delete'],
      failMessage: 'cannot delete thread t1: forked history still references it',
    });
    await withEnv({ CODEX_BIN: fake.bin }, () =>
      assert.rejects(
        codex.deleteSession!(project.path, 't1'),
        /a chat that was forked from it still needs it. Delete that chat first/,
      ),
    );
  });
});
