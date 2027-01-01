// Edit a sent message, and Retry a turn (CHAT.md): the chat goes on from before the message, and stays as it was as an
// older version. With a stand-in harness that writes files; the real ones fork in server/real-agents/agents.test.ts.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { Turn } from '@sink/shared';
import { type ChatForkPoint, ChatStillNeededError } from '../src/connectors/types.js';
import type { SessionManager } from '../src/session-manager.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
  type TestWorkspace,
} from './test-helpers.js';

let ws: TestWorkspace;
let project: { id: string; path: string };
let sm: SessionManager;
let forks: { from: string; point: ChatForkPoint }[];
let sent: { chat: string | null; text: string }[];
let deleted: string[];
/** The harness's own copy of each chat. */
let native: Map<string, Turn[]>;
/** The model each fork was asked for. */
let forkModels: unknown[];
/** Lets every reply to "hold" end. */
let release: () => void;

const file = (name: string) => path.join(project.path, name);
const read = (name: string) =>
  fs.existsSync(file(name)) ? fs.readFileSync(file(name), 'utf8') : null;

beforeEach(async () => {
  ws = createTestWorkspace();
  project = await ws.store.createNewProject('demo');
  forks = [];
  sent = [];
  deleted = [];
  native = new Map();
  forkModels = [];
  const held = new Promise<void>((resolve) => (release = resolve));
  const codex = createMockConnector('codex', {
    loadSessionTranscript: async (_path, id) => ({ turns: structuredClone(native.get(id) ?? []) }),
    deleteSession: async (_path, id) => void deleted.push(id),
    forkChat: async (_path, from, point, { model }) => {
      forks.push({ from, point });
      forkModels.push(model);
      const id = `fork-${forks.length}`;
      const turns = native.get(from)!;
      native.set(id, turns.slice(0, turns.findIndex((t) => t.externalTurnId === point.last) + 1));
      return { externalSessionId: id };
    },
    // "write a=1" writes 1 into the file a, "run" runs a command.
    sendTurn: async (ctx) => {
      sent.push({ chat: ctx.externalSessionId, text: ctx.text });
      const chat = ctx.externalSessionId ?? `new-${sent.length}`;
      const externalTurnId = crypto.randomUUID();
      ctx.onEvent({ type: 'external_session_id', externalSessionId: chat });
      ctx.onEvent({ type: 'external_turn_id', externalTurnId });
      const [, name, text] = /^write (\w+)=(.*)$/.exec(ctx.text) ?? [];
      if (name) {
        const id = crypto.randomUUID();
        const step = { id, kind: 'edit', verb: 'Edit', target: name, status: 'running' };
        const startedAt = new Date().toISOString();
        ctx.onEvent({ type: 'step_start', step: { ...step, startedAt } as never });
        await sm.changes.filesSoFar(ctx.turnId);
        fs.writeFileSync(file(name), text!);
        ctx.onEvent({ type: 'step_complete', stepId: id, patch: { status: 'completed' } });
        await sm.changes.filesSoFar(ctx.turnId);
      }
      if (ctx.text === 'run') {
        const step = { id: crypto.randomUUID(), kind: 'command', verb: 'Run', target: 'ls' };
        const at = new Date().toISOString();
        ctx.onEvent({
          type: 'step_start',
          step: { ...step, status: 'completed', startedAt: at } as never,
        });
      }
      if (ctx.text === 'hold') await held;
      const answerText = `did ${ctx.text}`;
      const now = new Date().toISOString();
      const turn = { id: externalTurnId, externalTurnId, harnessId: 'codex', answerText };
      const userMessage = { text: ctx.text, attachments: [], createdAt: now };
      const rest = { sessionId: chat, status: 'completed', startedAt: now, completedAt: now };
      native.set(chat, [
        ...(native.get(chat) ?? []),
        { ...turn, ...rest, userMessage, preWorkText: '', workItems: [] } as unknown as Turn,
      ]);
      ctx.onEvent({ type: 'completed', status: 'completed', answerText });
    },
  });
  sm = createTestSessionManager(ws, { codex });
});
afterEach(() => {
  release();
  ws.cleanup();
});

async function done(sessionId: string): Promise<Turn[]> {
  for (let i = 0; i < 200; i += 1) {
    const turns = ws.store.getSessionTurns(sessionId);
    if (!sm.activeTurns.has(sessionId) && turns.at(-1)?.completedAt) return turns;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('the turn never ended');
}
async function chat(...texts: string[]): Promise<string> {
  const { session } = await sm.createSessionAndSend({
    projectId: project.id,
    harnessId: 'codex',
    text: texts[0]!,
  });
  await done(session.id);
  for (const text of texts.slice(1)) {
    await sm.sendTurn(session.id, { text });
    await done(session.id);
  }
  return session.id;
}
const said = (id: string) => ws.store.getSessionTurns(id).map((t) => t.userMessage.text);
const stored = (id: string) => ws.store.getSession(id)!;

describe('Forking with the first message', () => {
  it('makes the chat and sends, once for each message, and leaves none behind when it can’t', async () => {
    const first = await chat('one', 'two');
    const [one] = ws.store.getSessionTurns(first);
    const phoneMessageId = crypto.randomUUID();
    const go = () => sm.forkAndSend(first, one!.id, { text: 'another way', phoneMessageId });
    const { session, turn } = await go();
    await done(session.id);
    assert.deepEqual(said(session.id), ['one', 'another way']);
    assert.equal(turn?.userMessage.text, 'another way');
    assert.equal(stored(session.id).forkedFrom?.sessionId, first);
    assert.equal(stored(session.id).customLabel, 'one (fork)');
    assert.deepEqual(said(first), ['one', 'two']);
    assert.equal((await go()).session.id, session.id, 'the same message again');
    assert.equal(ws.store.listSessions().length, 2);

    await assert.rejects(sm.forkAndSend(first, one!.id, { text: ' ' }), /text or attachment/);
    sm.sendTurn = () => Promise.reject(new Error('no model'));
    await assert.rejects(sm.forkAndSend(first, one!.id, { text: 'x' }), /no model/);
    assert.equal(ws.store.listSessions().length, 2);
  });
});

describe('Editing a sent message', () => {
  it('goes on from before it under the same name and place; the chat as it was stays under it', async () => {
    const first = await chat('one', 'two', 'three');
    ws.store.upsertSession({ ...stored(first), customLabel: 'Plan', pinned: true });
    const turns = ws.store.getSessionTurns(first);

    const { session, turn } = await sm.editMessage(first, turns[1]!.id, {
      text: 'two, better',
      files: 'keep',
    });
    await done(session.id);
    assert.deepEqual(forks, [
      {
        from: 'new-1',
        point: { last: turns[0]!.externalTurnId, next: turns[1]!.externalTurnId },
      },
    ]);
    assert.deepEqual(sent.at(-1), { chat: 'fork-1', text: 'two, better' });
    assert.equal(turn?.userMessage.text, 'two, better');
    assert.deepEqual(said(session.id), ['one', 'two, better']);
    const next = stored(session.id);
    assert.deepEqual([next.customLabel, next.pinned, next.forkedFrom], ['Plan', true, undefined]);
    assert.deepEqual(said(first), ['one', 'two', 'three']);
    const older = stored(first);
    assert.deepEqual([older.olderVersionOf, older.pinned], [session.id, false]);

    // Edited again: both older versions stand under the newest.
    const again = await sm.editMessage(session.id, turn!.id, { text: 'two, best', files: 'keep' });
    await done(again.session.id);
    assert.equal(stored(first).olderVersionOf, again.session.id);
    assert.equal(stored(session.id).olderVersionOf, again.session.id);

    // An older version edited: all the others stand under the new one, which has the chat's name and pin.
    ws.store.upsertSession({ ...stored(again.session.id), customLabel: 'Plan B' });
    const last = await sm.editMessage(first, turns[2]!.id, { text: 'three, new', files: 'keep' });
    await done(last.session.id);
    const versions = [first, session.id, again.session.id].map(stored);
    assert.ok(versions.every((s) => s.olderVersionOf === last.session.id && !s.pinned));
    const now = stored(last.session.id);
    assert.deepEqual(
      [now.customLabel, now.pinned, now.olderVersionOf],
      ['Plan B', true, undefined],
    );
  });

  it('the first message begins the chat anew, with no fork', async () => {
    const first = await chat('one', 'two');
    const [turn] = ws.store.getSessionTurns(first);
    const { session } = await sm.editMessage(first, turn!.id, { text: 'other', files: 'keep' });
    await done(session.id);
    assert.deepEqual([forks, sent.at(-1)], [[], { chat: null, text: 'other' }]);
    assert.deepEqual([said(session.id), stored(session.id).title], [['other'], 'other']);
    assert.equal(stored(first).olderVersionOf, session.id);
  });

  it('keeps the files, or takes them back from the edited turn on, newest first', async () => {
    const first = await chat('write a=1', 'write a=2', 'write b=9', 'write a=3');
    const turns = ws.store.getSessionTurns(first);
    assert.deepEqual(
      turns.map((t) => t.canUndo),
      [true, true, true, true],
    );
    const plan = await sm.previewEditMessage(first, turns[1]!.id);
    assert.deepEqual(plan.files.map((f) => f.name).sort(), ['a', 'b']);
    assert.deepEqual(plan.skippedFiles, []);

    const kept = await sm.editMessage(first, turns[1]!.id, { text: 'look', files: 'keep' });
    await done(kept.session.id);
    assert.deepEqual([read('a'), read('b')], ['3', '9']);

    const back = await sm.editMessage(first, turns[1]!.id, { text: 'look', files: 'undo' });
    const now = await done(back.session.id);
    assert.deepEqual([read('a'), read('b'), back.skipped], ['1', null, []]);
    // Undo turn still works for the turn that came along.
    assert.equal(now[0]!.canUndo, true);
    await sm.undoTurn(back.session.id, now[0]!.id);
    assert.equal(read('a'), null);
  });

  it('never takes back what the user changed since, and says so', async () => {
    const first = await chat('one', 'write a=1', 'write a=2');
    fs.writeFileSync(file('a'), 'mine');
    const [, turn] = ws.store.getSessionTurns(first);
    const plan = await sm.previewEditMessage(first, turn!.id);
    assert.deepEqual([plan.files, plan.skippedFiles.map((f) => f.name)], [[], ['a']]);
    const { session, skipped } = await sm.editMessage(first, turn!.id, {
      text: 'look',
      files: 'undo',
    });
    await done(session.id);
    assert.deepEqual([read('a'), skipped.map((s) => s.name)], ['mine', ['a']]);
  });

  it('says what it can’t take back: commands, and changes from before a fork', async () => {
    const first = await chat('one', 'write a=1', 'run');
    const [one, write, run] = ws.store.getSessionTurns(first);
    const plan = (id: string, turn: Turn) => sm.previewEditMessage(id, turn.id);
    assert.equal((await plan(first, one!)).commands, true);
    assert.equal((await plan(first, run!)).commands, true);
    assert.deepEqual((await plan(first, write!)).skippedFiles, []);

    const fork = await sm.forkChat(first, write!.id);
    const [, copy] = ws.store.getSessionTurns(fork.id);
    assert.deepEqual(await plan(fork.id, copy!), {
      files: [],
      skippedFiles: [{ name: 'a', reason: 'changed before the fork' }],
      branches: [],
      skippedBranches: [],
      commands: false,
    });
  });

  it('takes the queue and the helpers of the turns that came along with it', async () => {
    const first = await chat('one', 'two');
    const turns = ws.store.getSessionTurns(first);
    const helper = (id: string, askedInTurnId: string) =>
      ws.store.upsertSession({
        ...stored(first),
        id,
        externalSessionId: id,
        helperOf: { sessionId: first, askedInTurnId, turnId: 'x', task: 't' } as never,
      });
    helper('early', turns[0]!.id);
    helper('late', turns[1]!.id);
    const waiting = { id: 'q', text: 'waits', attachments: [], createdAt: '' };
    ws.store.upsertSession({ ...stored(first), queuedMessages: [waiting as never] });
    const { session } = await sm.editMessage(first, turns[1]!.id, { text: 'new', files: 'keep' });
    assert.equal(session.customLabel, 'one', 'Codex would name it after the new message');
    assert.deepEqual(stored(first).queuedMessages, []);
    const [copy] = ws.store.getSessionTurns(session.id);
    assert.deepEqual(
      [stored('early').helperOf?.sessionId, stored('early').helperOf?.askedInTurnId],
      [session.id, copy!.id],
    );
    assert.equal(stored('late').helperOf?.sessionId, first);
    for (let i = 0; i < 200 && said(session.id).length < 3; i += 1)
      await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(said(session.id), ['one', 'new', 'waits']);
    await done(session.id);
  });

  it('refuses while the agent works, in a helper chat and for no words, and leaves no second chat', async () => {
    const first = await chat('one', 'two');
    const [, turn] = ws.store.getSessionTurns(first);
    const edit = (text: string) => sm.editMessage(first, turn!.id, { text, files: 'keep' });
    await assert.rejects(edit(' '), /text or attachment is required/);
    sm.activeTurns.set(first, { turnId: 'x', sessionId: first, turn } as never);
    await assert.rejects(edit('new'), /The agent is working/);
    await assert.rejects(sm.previewEditMessage(first, turn!.id), /The agent is working/);
    sm.activeTurns.delete(first);
    await assert.rejects(
      sm.editMessage(first, 'nope', { text: 'new', files: 'keep' }),
      /Turn not found/,
    );
    ws.store.upsertSession({ ...stored(first), helperOf: { sessionId: 'x' } as never });
    await assert.rejects(edit('new'), /helper chat/);
    ws.store.upsertSession({ ...stored(first), helperOf: null });
    assert.equal(ws.store.listSessions().length, 1);

    // Refused only after the fork: the new chat goes again, also at the harness.
    sm.sendTurn = () => Promise.reject(new Error('refused by the test'));
    await assert.rejects(edit('new'), /refused by the test/);
    assert.deepEqual([ws.store.listSessions().length, deleted], [1, ['fork-1']]);
    assert.equal(stored(first).olderVersionOf, undefined);
  });

  it('a message sent again after its answer got lost goes only once', async () => {
    const first = await chat('one', 'two');
    const [, turn] = ws.store.getSessionTurns(first);
    const phoneMessageId = `desk2-${Date.now().toString(36)}-${crypto.randomUUID()}`;
    const req = { text: 'new', files: 'keep' as const, phoneMessageId };
    const one = await sm.editMessage(first, turn!.id, req);
    await done(one.session.id);
    const two = await sm.editMessage(first, turn!.id, req);
    assert.deepEqual([two.session.id, two.turn?.id], [one.session.id, one.turn?.id]);
    assert.equal(ws.store.listSessions().length, 2);
  });
});

describe('The versions of a message', () => {
  const edit = async (id: string, at: number, text: string) => {
    const turn = ws.store.getSessionTurns(id)[at]!;
    const { session } = await sm.editMessage(id, turn.id, { text, files: 'keep' });
    await done(session.id);
    return session.id;
  };
  /** What the arrows under each message of this chat lead to, as the words there. */
  const arrows = (id: string) =>
    sm.messageVersions(id).map(({ turnId, versions }) => ({
      at: ws.store.getSessionTurns(id).findIndex((t) => t.id === turnId),
      words: versions.map(
        (v) =>
          ws.store.getSessionTurns(v.sessionId).find((t) => t.id === v.turnId)!.userMessage.text,
      ),
      here: versions.findIndex((v) => v.sessionId === id),
    }));

  it('are found under each edited message, also when a version was edited further down', async () => {
    const first = await chat('one', 'two', 'three');
    assert.deepEqual(arrows(first), []);
    const b = await edit(first, 1, 'two b');
    await sm.sendTurn(b, { text: 'four' });
    await done(b);
    const c = await edit(b, 2, 'four c');
    const d = await edit(c, 0, 'one d');
    const two = { at: 1, words: ['two', 'two b'] };
    const one = { at: 0, words: ['one', 'one d'] };
    const four = { at: 2, words: ['four', 'four c'] };
    assert.deepEqual(arrows(first), [
      { ...one, here: 0 },
      { ...two, here: 0 },
    ]);
    assert.deepEqual(arrows(b), [
      { ...one, here: 0 },
      { ...two, here: 1 },
      { ...four, here: 0 },
    ]);
    assert.deepEqual(arrows(c), [
      { ...one, here: 0 },
      { ...two, here: 1 },
      { ...four, here: 1 },
    ]);
    assert.deepEqual(arrows(d), [{ ...one, here: 1 }]);
  });

  it('a message sent in an older version goes on there, under the chat’s name and pin', async () => {
    const first = await chat('one', 'two');
    const second = await edit(first, 1, 'two, better');
    ws.store.upsertSession({ ...stored(second), pinned: true });
    await sm.updateSession(second, { customLabel: 'Plan' });
    assert.equal(stored(first).customLabel, 'Plan');

    sm.activeTurns.set(second, { turnId: 'x', sessionId: second } as never);
    await assert.rejects(sm.sendTurn(first, { text: 'x' }), /works in another version/);
    sm.activeTurns.delete(second);
    assert.equal(stored(first).olderVersionOf, second);

    const { session } = await sm.sendTurn(first, { text: 'three' });
    await done(first);
    assert.deepEqual([session.olderVersionOf, session.pinned], [null, true]);
    assert.deepEqual([stored(second).olderVersionOf, stored(second).pinned], [first, false]);
    assert.deepEqual(said(first), ['one', 'two', 'three']);
  });
});

describe('Deleting a chat with versions and forks', () => {
  const edit = async (id: string, at: number, text: string) => {
    const turn = ws.store.getSessionTurns(id)[at]!;
    const { session } = await sm.editMessage(id, turn.id, { text, files: 'keep' });
    await done(session.id);
    return session.id;
  };
  const left = () => ws.store.listSessions().map((s) => s.id);

  it('deletes every version, the newest first, and leaves other chats alone', async () => {
    const other = await chat('else');
    const first = await chat('one', 'two');
    const newest = await edit(await edit(first, 1, 'two, better'), 1, 'two, best');
    deleted.length = 0;
    await sm.deleteSession(newest);
    assert.deepEqual(left(), [other]);
    assert.deepEqual(deleted, ['fork-2', 'fork-1', 'new-2']);
  });

  it('what could not be deleted stays one chat in the list, and deleting it works later', async () => {
    const first = await chat('one', 'two');
    const second = await edit(first, 1, 'two, better');
    const newest = await edit(second, 1, 'two, best');
    const remove = sm.connectors.codex!.deleteSession!;
    sm.connectors.codex!.deleteSession = async (_path, id) => {
      if (id === 'fork-1') throw new Error('in use');
    };
    await assert.rejects(sm.deleteSession(newest), /could not delete the session: in use/);
    assert.deepEqual(left().sort(), [first, second].sort());
    assert.deepEqual([stored(second).olderVersionOf, stored(first).olderVersionOf], [null, second]);
    sm.connectors.codex!.deleteSession = remove;
    await sm.deleteSession(second);
    assert.deepEqual(left(), []);
  });

  it('a fork stays and works, and the harness lets the first chat go once the fork is gone', async () => {
    const first = await chat('one', 'two');
    const newest = await edit(first, 1, 'two, better');
    const [one] = ws.store.getSessionTurns(first);
    const fork = (await sm.forkChat(first, one!.id)).id;
    // As Codex does it: a chat can't go while one that was forked from it is there.
    const needs = new Map(forks.map((f, i) => [`fork-${i + 1}`, f.from]));
    const gone = new Set<string>();
    sm.connectors.codex!.deleteSession = async (_path, id) => {
      for (const [child, parent] of needs)
        if (parent === id && !gone.has(child)) throw new ChatStillNeededError('still needed');
      gone.add(id);
    };
    sm.connectors.codex!.listSessions = async () =>
      [...native.keys()]
        .filter((id) => !gone.has(id))
        .map((externalSessionId) => ({ externalSessionId, title: 'x' }) as never);

    await sm.deleteSession(newest);
    assert.deepEqual(left(), [fork]);
    assert.deepEqual([...gone], ['fork-1']);
    // Codex still lists the first chat, but the user deleted it. Also in the next Sink.
    await sm.refreshProjectSessions(project.id);
    await createTestSessionManager(ws, { codex: sm.connectors.codex! }).refreshProjectSessions(
      project.id,
    );
    assert.deepEqual(left(), [fork]);
    await sm.deleteSession(fork);
    assert.deepEqual([left(), [...gone]], [[], ['fork-1', 'fork-2', 'new-1']]);
  });

  it('deletes the forks too, with their own versions and forks, when asked', async () => {
    const first = await chat('one', 'two');
    const [one] = ws.store.getSessionTurns(first);
    const fork = (await sm.forkChat(first, one!.id)).id;
    await sm.sendTurn(fork, { text: 'another way' });
    await done(fork);
    const edited = await edit(fork, 1, 'a better way');
    await sm.forkChat(edited, ws.store.getSessionTurns(edited)[1]!.id);
    await edit(first, 1, 'two, better');
    assert.equal(left().length, 5);
    await sm.deleteSession(first, { forks: true });
    assert.deepEqual(left(), []);
  });
});

describe('One chat with several versions is one chat: only one of them works, and nothing is half done', () => {
  const edit = (id: string, at: number, text: string, files: 'keep' | 'undo' = 'keep') =>
    sm.editMessage(id, ws.store.getSessionTurns(id)[at]!.id, { text, files });
  const queue = (id: string, text: string) => {
    const item = { id: `q-${text}`, sessionId: id, text, attachments: [] };
    const at = new Date().toISOString();
    ws.store.upsertSession({
      ...stored(id),
      queuedMessages: [{ ...item, createdAt: at, updatedAt: at }],
    });
  };
  const texts = () => sent.map((s) => s.text);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

  it('a waiting message goes once, after the edited one, also when files are taken back', async () => {
    const first = await chat('write a=1', 'write a=2');
    queue(first, 'waits');
    const { session } = await edit(first, 0, 'edited', 'undo');
    for (let i = 0; i < 100 && said(session.id).length < 2; i += 1)
      await new Promise((resolve) => setTimeout(resolve, 20));
    await done(session.id);
    await settle();
    assert.deepEqual(texts(), ['write a=1', 'write a=2', 'edited', 'waits']);
    assert.deepEqual([said(first).length, said(session.id)], [2, ['edited', 'waits']]);
    assert.equal(read('a'), null);
  });

  it('a waiting message goes on waiting in the chat it is in when the edit can’t be sent', async () => {
    const first = await chat('one', 'two');
    ws.store.upsertSession({ ...stored(first), limitHold: null });
    sm.queueHeldBack = () => true;
    sm.drainNextQueuedMessage = () => undefined;
    queue(first, 'waits');
    sm.sendTurn = () => Promise.reject(new Error('refused by the test'));
    await assert.rejects(edit(first, 1, 'new'), /refused by the test/);
    assert.deepEqual(
      stored(first).queuedMessages.map((q) => [q.text, q.sessionId]),
      [['waits', first]],
    );
  });

  it('a waiting message that came along can be changed and removed', async () => {
    const first = await chat('one', 'two');
    queue(first, 'waits');
    const { session } = await edit(first, 1, 'hold');
    const [item] = stored(session.id).queuedMessages;
    assert.equal(item?.sessionId, session.id);
    sm.updateQueuedMessage(item!.sessionId, item!.id, { text: 'waits more' });
    sm.removeQueuedMessage(item!.sessionId, item!.id);
    assert.deepEqual(stored(session.id).queuedMessages, []);
  });

  it('takes no file back and makes no fork for a message that can’t be sent', async () => {
    const first = await chat('one', 'write a=1');
    const [, turn] = ws.store.getSessionTurns(first);
    const attachments = [{ id: 'not there' } as never];
    const message = { text: 'x', attachments };
    await assert.rejects(
      sm.editMessage(first, turn!.id, { ...message, files: 'undo' }),
      /Attachment not found/,
    );
    await assert.rejects(sm.forkAndSend(first, turn!.id, message), /Attachment not found/);
    assert.deepEqual([read('a'), forks, ws.store.listSessions().length], ['1', [], 1]);
    assert.equal(ws.store.getSessionTurns(first)[1]!.undone, undefined);
  });

  it('takes back what it can when the records of an earlier turn are deleted, and names the rest', async () => {
    const first = await chat('one', 'write x=1');
    ws.store.deleteBranchRecords(first);
    await sm.sendTurn(first, { text: 'write y=1' });
    const [, write] = await done(first);
    const plan = await sm.previewEditMessage(first, write!.id);
    const missing = [{ name: 'x', reason: 'Sink has no copy from before' }];
    assert.deepEqual([plan.files.map((f) => f.name), plan.skippedFiles], [['y'], missing]);
    const { session, skipped } = await edit(first, 1, 'look', 'undo');
    await done(session.id);
    assert.deepEqual([read('x'), read('y'), skipped], ['1', null, missing]);
  });

  it('says what becomes of a file that several turns changed', async () => {
    const first = await chat('write a=1', 'write a=2', 'write b=1');
    const [one] = ws.store.getSessionTurns(first);
    // Made by the first turn and changed by the second: it goes.
    assert.deepEqual((await sm.previewEditMessage(first, one!.id)).files, [
      { name: 'b', action: 'remove' },
      { name: 'a', action: 'remove' },
    ]);

    // Changed once before a fork and once after it: only the later change can be taken back.
    const fork = await sm.forkChat(first, one!.id);
    fs.writeFileSync(file('a'), '1');
    await sm.sendTurn(fork.id, { text: 'write a=3' });
    await done(fork.id);
    const plan = await sm.previewEditMessage(fork.id, ws.store.getSessionTurns(fork.id)[0]!.id);
    const rest = [{ name: 'a', reason: 'an earlier change stays: changed before the fork' }];
    assert.deepEqual([plan.files, plan.skippedFiles], [[{ name: 'a', action: 'restore' }], rest]);
    const { session, skipped } = await edit(fork.id, 0, 'look', 'undo');
    await done(session.id);
    assert.deepEqual([read('a'), skipped], ['1', rest]);
  });

  it('a file the user changed between two turns goes back only as far as that', async () => {
    const first = await chat('one', 'write a=1');
    fs.writeFileSync(file('a'), 'mine');
    await sm.sendTurn(first, { text: 'write a=2' });
    await done(first);
    const plan = await sm.previewEditMessage(first, ws.store.getSessionTurns(first)[1]!.id);
    const rest = [{ name: 'a', reason: 'an earlier change stays: changed again since the turn' }];
    assert.deepEqual([plan.files, plan.skippedFiles], [[{ name: 'a', action: 'restore' }], rest]);
    const { session, skipped } = await edit(first, 1, 'look', 'undo');
    await done(session.id);
    assert.deepEqual([read('a'), skipped], ['mine', rest]);
  });

  it('nothing is undone, queued or edited in one version while another works', async () => {
    const first = await chat('one', 'write a=1');
    const second = (await edit(first, 1, 'hold')).session.id;
    const [, write] = ws.store.getSessionTurns(first);
    await assert.rejects(sm.undoTurn(first, write!.id), /another version/);
    await assert.rejects(sm.previewUndoTurn(first, write!.id), /another version/);
    await assert.rejects(sm.addQueuedMessage(first, 'x'), /another version/);
    await assert.rejects(edit(first, 1, 'x'), /The agent is working/);
    assert.deepEqual([read('a'), stored(first).queuedMessages], ['1', []]);
    await settle();
    assert.deepEqual([sm.activeTurns.has(first), stored(first).olderVersionOf], [false, second]);
  });

  it('a message queued in an older version goes on there, as one that is sent', async () => {
    const first = await chat('one', 'two');
    const second = (await edit(first, 1, 'two, better')).session.id;
    await done(second);
    await sm.addQueuedMessage(first, 'three');
    assert.deepEqual([stored(first).olderVersionOf, stored(second).olderVersionOf], [null, first]);
    for (let i = 0; i < 100 && said(first).length < 3; i += 1)
      await new Promise((resolve) => setTimeout(resolve, 20));
    await done(first);
    assert.deepEqual(said(first), ['one', 'two', 'three']);
  });

  it('two messages sent at once in two versions: one is taken, the other refused', async () => {
    const first = await chat('one', 'two');
    const second = (await edit(first, 1, 'two, better')).session.id;
    await done(second);
    const both = await Promise.allSettled([
      sm.sendTurn(second, { text: 'hold' }),
      sm.sendTurn(first, { text: 'hold' }),
    ]);
    assert.deepEqual(both.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    assert.equal(sm.activeTurns.size, 1);
  });

  it('two edits at once in two versions: one is taken, and nothing is sent meanwhile', async () => {
    const first = await chat('one', 'two');
    const second = (await edit(first, 1, 'two, better')).session.id;
    await done(second);
    const one = edit(second, 1, 'hold');
    await assert.rejects(edit(first, 1, 'hold'), /already being sent|being edited/);
    await assert.rejects(sm.sendTurn(first, { text: 'x' }), /being edited/);
    await one;
    assert.equal(sm.activeTurns.size, 1);
  });

  it('forks with the model chosen for the new message, and says why when it can’t', async () => {
    const first = await chat('one', 'two');
    ws.store.upsertSession({ ...stored(first), model: 'sink-signin/gpt-5' });
    const [one] = ws.store.getSessionTurns(first);
    const model = 'sink-local/qwen';
    await done((await sm.forkAndSend(first, one!.id, { text: 'x', model })).session.id);
    const two = ws.store.getSessionTurns(first)[1]!;
    await done(
      (await sm.editMessage(first, two.id, { text: 'x', model, files: 'keep' })).session.id,
    );
    assert.deepEqual(forkModels, [model, model]);
    sm.connectors.codex!.forkChat = () => {
      throw new Error('signed out');
    };
    await assert.rejects(sm.forkChat(first, one!.id), /could not fork this chat: signed out/);
  });
});
