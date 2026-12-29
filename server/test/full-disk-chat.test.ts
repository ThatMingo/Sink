// A chat while Sink's disk is full or its answer gets lost on the way (reliability audit 2026-12-26, findings 6 and 7).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { ServerEvent, Turn } from '@sink/shared';
import type { SendTurnContext } from '../src/connectors/types.js';
import { whyNotSaved } from '../src/save-later.js';
import { SinkStore } from '../src/store.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
  waitFor,
} from './test-helpers.js';

const now = Date.now().toString(16).padStart(12, '0');
const id = (n: number) => `desk2-${now}${n.toString(16).padStart(20, '0')}`;

/** Saving to paths that match fails as on a full disk, until it is freed. */
function fullDisk(t: test.TestContext, match: RegExp) {
  const full = () =>
    Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
  const { writeFileSync, appendFileSync } = fs;
  const write = t.mock.method(fs, 'writeFileSync', ((file: string, ...rest: [never]) => {
    if (match.test(String(file))) throw full();
    return writeFileSync(file, ...rest);
  }) as never);
  const append = t.mock.method(fs, 'appendFileSync', ((file: string, data: string) => {
    if (!match.test(String(file))) return appendFileSync(file, data);
    // A real one can take a part of it.
    appendFileSync(file, data.slice(0, 20));
    throw full();
  }) as never);
  return () => {
    write.mock.restore();
    append.mock.restore();
  };
}

/** The folder with the chats can't be looked into for a moment: its files are there, but every look at them fails. */
function noAccess(t: test.TestContext) {
  const mocks: { mock: { restore(): void } }[] = [];
  const inside = (file: unknown) => /\/sessions\//.test(String(file));
  for (const name of ['statSync', 'openSync', 'readFileSync', 'writeFileSync', 'appendFileSync']) {
    const real = fs[name as 'statSync'] as (...args: unknown[]) => unknown;
    mocks.push(
      t.mock.method(
        fs,
        name as 'statSync',
        ((file: unknown, ...rest: unknown[]) => {
          if (inside(file))
            throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
          return real(file, ...rest);
        }) as never,
      ),
    );
  }
  const { existsSync } = fs;
  mocks.push(
    t.mock.method(fs, 'existsSync', ((file: string) =>
      inside(file) ? false : existsSync(file)) as never),
  );
  return () => mocks.forEach((m) => m.mock.restore());
}

const texts = (turns: Turn[]) => turns.map((turn) => [turn.status, turn.answerText]);

async function setup(t: test.TestContext) {
  const ws = createTestWorkspace();
  t.after(ws.cleanup);
  const runs: string[] = [];
  let release = () => {};
  let hold = false;
  let last: SendTurnContext | null = null;
  const pi = createMockConnector('pi', {
    async sendTurn(ctx: SendTurnContext) {
      last = ctx;
      runs.push(ctx.text);
      if (hold) await new Promise<void>((r) => (release = r));
      ctx.onEvent({ type: 'completed', status: 'completed', answerText: `answer to ${ctx.text}` });
    },
  });
  const sm = createTestSessionManager(ws, { pi });
  fs.mkdirSync(path.join(ws.projectsDir, 'one'));
  const { project } = await ws.store.openExistingProject(path.join(ws.projectsDir, 'one'));
  const idle = (chat: string) =>
    waitFor(() => !sm.activeTurns.has(chat) && !ws.store.getSession(chat)?.signs.working, 'idle');
  const create = (text: string, phoneMessageId?: string) =>
    sm.createSessionAndSend({ projectId: project.id, harnessId: 'pi', text, phoneMessageId });
  const { session } = await create('first');
  await idle(session.id);
  const events = <T extends ServerEvent['type']>(type: T) =>
    ws.events.filter((e): e is Extract<ServerEvent, { type: T }> => e.type === type);
  return {
    ...ws,
    sm,
    runs,
    /** What the agent says after its reply ended. */
    say: (event: Parameters<SendTurnContext['onEvent']>[0]) => last!.onEvent(event),
    project,
    chat: session.id,
    idle,
    create,
    events,
    hold: () => {
      hold = true;
    },
    release: () => {
      hold = false;
      release();
    },
    onDisk: () => new SinkStore(ws.config).getSessionTurns(session.id),
  };
}

test('a finished answer that could not be saved stays, is marked, and is saved once there is room', async (t) => {
  const { store, sm, chat, runs, hold, release, idle, events, onDisk } = await setup(t);
  hold();
  await sm.sendTurn(chat, { text: 'second', mode: 'send' });
  await waitFor(() => runs.length === 2, 'the agent works');
  const free = fullDisk(t, /sessions/);
  release();
  await idle(chat);
  const shown = store.getSessionTurns(chat).at(-1)!;
  assert.equal(shown.answerText, 'answer to second');
  assert.equal(shown.status, 'completed');
  assert.match(shown.notSaved!, /disk.*is full/);
  const errors = events('error').map((e) => e.message);
  assert.equal(errors.length, 1, 'said once');
  assert.match(errors[0]!, /disk.*is full.*tries again/);
  // Still no room: nothing changes.
  store.later.tryAll();
  assert.equal(store.getSessionTurns(chat).at(-1)!.answerText, 'answer to second');

  free();
  store.later.tryAll();
  const saved = onDisk().at(-1)!;
  assert.deepEqual(
    [saved.status, saved.answerText, saved.notSaved],
    ['completed', 'answer to second', undefined],
  );
  assert.equal(store.getSessionTurns(chat).at(-1)!.notSaved, undefined);
  assert.equal(runs.length, 2, 'the agent ran once');
  assert.equal(new SinkStore(store['config']).getSession(chat)!.signs.failed, false);

  await sm.sendTurn(chat, { text: 'third', mode: 'send' });
  await idle(chat);
  assert.deepEqual(
    onDisk().map((turn) => turn.answerText),
    ['answer to first', 'answer to second', 'answer to third'],
  );
});

test('a message whose chat could not be saved was not sent, and can be sent again', async (t) => {
  const { store, sm, chat, runs, idle, onDisk } = await setup(t);
  for (const file of [/\/sessions\.json/, /\/sessions/]) {
    const before = runs.length;
    const free = fullDisk(t, file);
    const message = { text: 'again', phoneMessageId: id(before), mode: 'send' as const };
    await assert.rejects(sm.sendTurn(chat, message), /ENOSPC/);
    assert.equal(store.getSession(chat)!.signs.working, false);
    assert.equal(store.getSession(chat)!.activeTurnId, null);
    assert.equal(store.getSessionTurns(chat).length, before, 'no turn is left over');
    free();
    store.later.tryAll();
    assert.equal(onDisk().length, before);
    const sent = await sm.sendTurn(chat, message);
    assert.equal(sent.turn?.id, message.phoneMessageId);
    await idle(chat);
    assert.equal(runs.length, before + 1);
  }
});

test('a new chat that could not be saved leaves nothing behind', async (t) => {
  const { store, project, create, runs, idle } = await setup(t);
  const free = fullDisk(t, /\/sessions\.json/);
  await assert.rejects(create('new', id(9)), /ENOSPC/);
  assert.equal(store.listSessions(project.id).length, 1);
  free();
  const { session } = await create('new', id(9));
  await idle(session.id);
  assert.deepEqual(runs, ['first', 'new']);
});

test('the same message sent again by a computer is taken once: a chat, a new chat, the queue', async (t) => {
  const { store, sm, chat, runs, project, create, idle, hold, release } = await setup(t);
  store.saveSessionDraft(chat, 'second', []);
  const second = { text: 'second', phoneMessageId: id(1), mode: 'send' as const };
  const one = await sm.sendTurn(chat, second);
  assert.equal(store.getSession(chat)!.draft.text, '', 'its draft is empty, unlike with a phone');
  await idle(chat);
  const two = await sm.sendTurn(chat, second);
  assert.equal(two.turn?.id, one.turn?.id);

  store.saveBlankDraft(project.id, 'new', []);
  const a = await create('new', id(2));
  assert.equal(store.getBlankDrafts()[project.id], undefined);
  await idle(a.session.id);
  const b = await create('new', id(2));
  assert.equal(b.session.id, a.session.id);

  hold();
  await sm.sendTurn(chat, { text: 'works', mode: 'send' });
  const queued = { text: 'later', phoneMessageId: id(3), mode: 'queue' as const };
  await sm.sendTurn(chat, queued);
  await sm.sendTurn(chat, queued);
  assert.equal(store.getSession(chat)!.queuedMessages.length, 1);
  release();
  await waitFor(() => runs.includes('later'), 'the queue goes on');
  await idle(chat);
  await sm.sendTurn(chat, { ...queued, mode: 'send' });
  assert.deepEqual(runs, ['first', 'second', 'new', 'works', 'later']);
});

test('the reason a save failed is said in plain words', () => {
  const why = (code: string) => whyNotSaved(Object.assign(new Error('x'), { code }));
  assert.match(why('ENOSPC')!, /full/);
  assert.match(why('EACCES')!, /may not write/);
  assert.equal(why('ENOENT'), null);
  assert.equal(whyNotSaved(null), null);
});

const both = [
  ['completed', 'answer to first'],
  ['completed', 'answer to second'],
];

// GPT's check of the fix for finding 7 (REVIEW-C-RECHECK.md): "I can't look at the file" was taken for "deleted".
test('a finished answer waits on while the folder of the chats cannot be looked into', async (t) => {
  const { store, sm, chat, runs, hold, release, idle, onDisk } = await setup(t);
  hold();
  await sm.sendTurn(chat, { text: 'second', mode: 'send' });
  await waitFor(() => runs.length === 2, 'the agent works');
  const free = fullDisk(t, /\/sessions\//);
  release();
  await idle(chat);
  free();
  const open = noAccess(t);
  store.later.tryAll();
  open();
  assert.ok(store.getSessionTurns(chat).at(-1)!.notSaved, 'still marked');
  store.later.tryAll();
  assert.equal(store.getSessionTurns(chat).at(-1)!.notSaved, undefined);
  assert.deepEqual(texts(onDisk()), both);
});

test('the same when the folder is closed before the agent ends, and nothing else of the chat is lost', async (t) => {
  const { store, sm, chat, runs, hold, release, idle, onDisk } = await setup(t);
  hold();
  await sm.sendTurn(chat, { text: 'second', mode: 'send' });
  await waitFor(() => runs.length === 2, 'the agent works');
  const open = noAccess(t);
  release();
  await idle(chat);
  store.later.tryAll();
  assert.throws(() => store.getSessionTurns(chat), /can't read this chat.*EACCES/, 'never empty');
  assert.throws(() => store.saveSessionTurns(chat, []), /can't read this chat/, 'not saved over');
  open();
  store.later.tryAll();
  assert.deepEqual(texts(onDisk()), both);
});

test('a folder that opens again between two looks never makes Sink write the chat anew', async (t) => {
  const { store, sm, chat, runs, hold, release, idle, onDisk } = await setup(t);
  hold();
  await sm.sendTurn(chat, { text: 'second', mode: 'send' });
  await waitFor(() => runs.length === 2, 'the agent works');
  const statSync = fs.statSync;
  const { existsSync } = fs;
  let failed = 0;
  const once = (file: unknown) => /\/sessions\//.test(String(file)) && failed++ === 0;
  const stat = t.mock.method(fs, 'statSync', ((file: string, ...rest: [never]) => {
    if (once(file)) throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
    return statSync(file, ...rest);
  }) as never);
  const exists = t.mock.method(
    fs,
    'existsSync',
    ((file: string) => !once(file) && existsSync(file)) as never,
  );
  release();
  await idle(chat);
  stat.mock.restore();
  exists.mock.restore();
  assert.ok(failed > 0);
  store.later.tryAll();
  assert.deepEqual(texts(onDisk()), both);
});

test('an agent that goes on after its reply is not forgotten while the folder is closed', async (t) => {
  const { store, sm, chat, runs, say, idle, onDisk } = await setup(t);
  const { turn } = await sm.sendTurn(chat, { text: 'second', mode: 'send' });
  await waitFor(() => runs.length === 2, 'the agent works');
  await idle(chat);
  const open = noAccess(t);
  say({ type: 'turn_resumed' });
  say({ type: 'completed', status: 'completed', answerText: 'the late answer' });
  await waitFor(() => store.unsavedTurn(turn!.id)?.answerText === 'the late answer', 'it goes on');
  await idle(chat);
  open();
  store.later.tryAll();
  assert.deepEqual(texts(onDisk()), [both[0], ['completed', 'the late answer']]);
});

test('an answer whose chat file is gone, but whose chat is not deleted, is saved all the same', async (t) => {
  const { store, sm, chat, runs, hold, release, idle, onDisk } = await setup(t);
  hold();
  await sm.sendTurn(chat, { text: 'second', mode: 'send' });
  await waitFor(() => runs.length === 2, 'the agent works');
  const free = fullDisk(t, /\/sessions\//);
  release();
  await idle(chat);
  free();
  fs.rmSync(store.sessionCopyPath(chat));
  store.later.tryAll();
  assert.deepEqual(texts(onDisk()), [both[1]]);
});

test('an answer that waits to be saved never brings a deleted chat back', async (t) => {
  for (const remove of ['deleteSession', 'deleteSessionCopy'] as const) {
    const { store, sm, chat, runs, hold, release, idle } = await setup(t);
    hold();
    await sm.sendTurn(chat, { text: 'second', mode: 'send' });
    await waitFor(() => runs.length === 2, 'the agent works');
    const free = fullDisk(t, /\/sessions\//);
    release();
    await idle(chat);
    free();
    if (remove === 'deleteSession') store.deleteSession(chat);
    else store.deleteSessionCopy(chat, true);
    store.later.tryAll();
    assert.equal(fs.existsSync(store.sessionCopyPath(chat)), false, remove);
    assert.deepEqual(store.getSessionTurns(chat), []);
  }
});

test('a queue whose chat cannot be read waits, and does not end Sink', async (t) => {
  const { sm, store, chat, runs, idle } = await setup(t);
  const session = store.getSession(chat)!;
  session.queuedMessages = [
    { id: 'q1', text: 'later', attachments: [], createdAt: new Date().toISOString() },
  ];
  store.upsertSession(session);
  const open = noAccess(t);
  sm.armQueueWait(chat);
  assert.equal(store.getSession(chat)!.queuedMessages.length, 1);
  assert.ok(sm.rateLimitTimers.has(chat), 'it is looked at again');
  open();
  sm.armQueueWait(chat);
  await waitFor(() => runs.includes('later'), 'the queue goes on');
  await idle(chat);
});
