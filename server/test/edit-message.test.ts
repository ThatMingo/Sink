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
  const codex = createMockConnector('codex', {
    loadSessionTranscript: async (_path, id) => ({ turns: structuredClone(native.get(id) ?? []) }),
    deleteSession: async (_path, id) => void deleted.push(id),
    forkChat: async (_path, from, point) => {
      forks.push({ from, point });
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
afterEach(() => ws.cleanup());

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
