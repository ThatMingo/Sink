import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyTurnChanges, type Turn, type ServerEvent } from '@sink/shared';
import { sendBroadcast } from '../src/app.js';
import { compare } from '../src/transcript-log.js';
import { type TurnChange } from '@sink/shared';
import { mergeImportedTurns } from '../src/transcript-merge.js';
import { LiveTurns } from '../src/live-turns.js';
import {
  createTestWorkspace,
  createTestSessionManager,
  createMockConnector,
  waitFor,
} from './test-helpers.js';
import type { SendTurnContext } from '../src/connectors/types.js';

test('live messages reconstruct a turn without resending unrelated output', () => {
  const stream = new LiveTurns();
  const turn: Turn = {
    id: 'a',
    sessionId: 's',
    harnessId: 'claude',
    userMessage: { id: 'u', text: 'go', attachments: [], createdAt: 'now' },
    status: 'running',
    startedAt: 'now',
    answerText: '',
    preWorkText: '',
    workItems: [],
  };
  const send = (ev: ServerEvent) => stream.event(ev, () => turn);
  const start = send({ type: 'turn_started', sessionId: 's', turn });
  assert.equal(start.type, 'turn_started');
  let screen: Turn = structuredClone(turn);
  function check(event: ServerEvent, large = false) {
    const msg = send(event);
    assert.equal(msg.type, 'turn_patch');
    const wire = JSON.stringify(msg);
    if (!large) assert.ok(wire.length < 1024, wire.length + ' bytes');
    const old = screen;
    screen = applyTurnChanges(screen, { id: msg.turnId, changes: JSON.parse(wire).changes }, true);
    screen.liveRevision = msg.revision;
    assert.deepEqual(screen, turn);
    assert.notEqual(old, screen);
  }
  const update = () => check({ type: 'turn_updated', sessionId: 's', turn });
  const step = {
    id: 'step',
    turnId: 'a',
    sessionId: 's',
    kind: 'command' as const,
    status: 'running' as const,
    verb: 'Run',
    startedAt: 'now',
    output: 'x'.repeat(1024 * 1024),
  };
  turn.workItems.push({ type: 'step', id: 'w', step });
  check({ type: 'step_started', turnId: 'a', sessionId: 's', step }, true);
  const original = screen.workItems;
  turn.plan = { items: [], text: 'plan', updatedAt: 'now' };
  update();
  assert.equal(screen.workItems, original);
  turn.answerText += 'answer';
  check({ type: 'turn_delta', target: 'answer', sessionId: 's', turnId: 'a', delta: 'answer' });
  step.output += '!';
  check({ type: 'step_updated', sessionId: 's', turnId: 'a', step });
  assert.equal(original[0].type === 'step' && original[0].step.output?.length, 1024 * 1024);
  delete turn.plan;
  turn.status = 'completed';
  turn.completedAt = 'done';
  check({ type: 'turn_completed', sessionId: 's', turn });
  turn.status = 'running';
  turn.completedAt = null;
  check({ type: 'turn_started', sessionId: 's', turn });
});

test('reports after a newer turn append without reading history and respect replacement and deletion', async (t) => {
  const ws = createTestWorkspace();
  t.after(ws.cleanup);
  const project = await ws.store.createNewProject('late');
  const runs: SendTurnContext[] = [];
  const manager = createTestSessionManager(ws, {
    claude: createMockConnector('claude', {
      async sendTurn(ctx) {
        runs.push(ctx);
        ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'answer' });
      },
    }),
  });
  const stream = new LiveTurns();
  const messages: ServerEvent[] = [];
  t.mock.method(manager, 'broadcast', (event: ServerEvent) => {
    const msg = stream.event(event, (id) => manager.activeTurns.get(id)?.turn);
    if (msg.type === 'turn_patch' || msg.type === 'turn_updated' || msg.type === 'turn_started')
      messages.push(structuredClone(msg));
  });
  const { session } = await manager.createSessionAndSend({
    projectId: project.id,
    harnessId: 'claude',
    text: 'first',
  });
  await waitFor(() => runs.length === 1 && !manager.activeTurns.has(session.id), 'first turn');
  await manager.sendTurn(session.id, { text: 'second', attachments: [] });
  await waitFor(() => runs.length === 2 && !manager.activeTurns.has(session.id), 'second turn');
  // Every read of the saved chat goes through this one, also getSessionTurns.
  const read = ws.store.readSavedTurns.bind(ws.store);
  const spy = t.mock.method(ws.store, 'readSavedTurns');
  const report = async (id: string) => {
    runs[0].onEvent({
      type: 'harness_event',
      event: { id, type: 'notice', label: id, timestamp: new Date().toISOString() },
    });
    await new Promise((resolve) => setImmediate(resolve));
  };
  await report('late1');
  await report('late2');
  assert.equal(spy.mock.callCount(), 0);
  const turns = read(session.id);
  assert.deepEqual(
    turns[0].harnessEvents?.map((e) => e.id),
    ['late1', 'late2'],
  );
  assert.deepEqual(turns[1].harnessEvents, []);
  const last = messages.at(-1)!;
  assert.equal(last.type, 'turn_patch');
  assert.equal(turns[0].liveRevision, last.revision);
  turns[0].liveRevision = 0;
  turns[0].answerText = 'replaced';
  turns[0].undone = true;
  ws.store.saveSessionTurns(session.id, turns);
  spy.mock.resetCalls();
  await report('after-undo');
  const reset = messages.at(-1)!;
  assert.equal(reset.type, 'turn_updated');
  assert.equal(reset.turn.answerText, 'replaced');
  assert.ok(reset.turn.liveRevision! > last.revision);
  assert.equal(read(session.id)[0].liveRevision, reset.turn.liveRevision);
  await report('again');
  const next = messages.at(-1)!;
  assert.equal(next.type, 'turn_patch');
  assert.equal(next.revision, reset.turn.liveRevision! + 1);
  assert.equal(
    next.changes.some(([path]) => path[0] === 'answerText'),
    false,
  );
  assert.equal(spy.mock.callCount(), 1);
  assert.equal(read(session.id)[0].undone, true);
  assert.equal(read(session.id)[0].harnessEvents?.at(-1)?.id, 'again');
  runs[0].onEvent({ type: 'turn_resumed' });
  await waitFor(() => manager.activeTurns.has(session.id), 'resume');
  const resumed = read(session.id)[0];
  assert.equal(resumed.status, 'running');
  assert.equal(resumed.liveRevision, next.revision + 1);
  assert.equal(resumed.liveRevision, manager.activeTurns.get(session.id)?.turn.liveRevision);
  runs[0].onEvent({ type: 'completed', status: 'completed' });
  await waitFor(() => !manager.activeTurns.has(session.id), 'finish again');
  ws.store.saveSessionTurns(session.id, [turns[1]]);
  await report('gone');
  assert.deepEqual(read(session.id), [turns[1]]);
});

test('streaming updates cover the notice and prose without visiting unrelated history', () => {
  const stream = new LiveTurns();
  const turn = {
    id: 'a',
    sessionId: 's',
    status: 'starting',
    coldStartNotice: 'starting',
    answerText: '',
    preWorkText: '',
    workItems: [
      { type: 'prose', id: 'p', text: '', streaming: true, createdAt: 'now' },
      { type: 'thinking', id: 't', text: '', streaming: false, startedAt: 'now' },
      { type: 'subagent_prose', id: 'sub', text: '', createdAt: 'now', subagentName: 'child' },
      { type: 'step', id: 'w', step: { id: 'cmd', output: '' } },
    ],
  } as Turn;
  const send = (ev: ServerEvent) => stream.event(ev, () => turn);
  send({ type: 'turn_started', sessionId: 's', turn });
  let screen = structuredClone(turn);
  Object.defineProperty(turn, 'plan', {
    enumerable: true,
    get() {
      throw Error('walked unrelated plan');
    },
  });
  const base = { sessionId: 's', turnId: 'a', delta: '!' };
  function verify(event: ServerEvent) {
    const patch = send(event);
    assert.equal(patch.type, 'turn_patch');
    screen = applyTurnChanges(screen, { id: 'a', changes: patch.changes }, true);
    assert.deepEqual(screen.workItems, turn.workItems);
  }
  turn.coldStartNotice = null;
  turn.status = 'running';
  turn.answerText = '!';
  const prose = turn.workItems[0];
  assert.equal(prose.type, 'prose');
  prose.streaming = false;
  verify({ ...base, type: 'turn_delta', target: 'answer' });
  assert.equal(screen.coldStartNotice, null);
  for (const item of turn.workItems) {
    if (item.type === 'step') {
      item.step.output = '!';
      item.step.liveOutput = '!';
      verify({ ...base, type: 'step_output_delta', stepId: 'cmd' });
    } else if (item.type !== 'steer') {
      item.text += '!';
      verify({ ...base, type: 'turn_delta', target: item.type, itemId: item.id });
    }
  }
});

test('a shorter list is replaced and an invalid removal cannot leave holes', () => {
  const changes: TurnChange[] = [];
  compare([1, 2], [1], ['workItems'], changes);
  assert.deepEqual(changes, [[['workItems'], 'set', [1]]]);
  const turn = { id: 'a', workItems: [{ type: 'prose', text: 'one' }] } as Turn;
  assert.throws(
    () => applyTurnChanges(turn, { id: 'a', changes: [[['workItems', 0], 'remove']] }),
    /array removal/,
  );
  assert.ok(0 in turn.workItems);
});

test('a failed socket write forces reconnect even on the last message', () => {
  let closed = false;
  sendBroadcast(
    {
      send(_data: unknown, done: (err: Error) => void) {
        done(Error('write failed'));
      },
      terminate() {
        closed = true;
      },
    } as Parameters<typeof sendBroadcast>[0],
    'message',
  );
  assert.equal(closed, true);
});

test('a continuation outside Sink advances the saved turn number', () => {
  const local = {
    id: 'a',
    sessionId: 's',
    harnessId: 'claude',
    status: 'completed',
    liveRevision: 8,
    preWorkText: '',
    answerText: 'first',
    workItems: [],
  } as Turn;
  const external = { ...local, answerText: 'first and second', liveRevision: undefined };
  const [merged] = mergeImportedTurns([local], [external]);
  assert.equal(merged.answerText, external.answerText);
  assert.equal(merged.liveRevision, 9);
  assert.equal(mergeImportedTurns([local], [{ ...external, answerText: 'x' }])[0], local);
});
