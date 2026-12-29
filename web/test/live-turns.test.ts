import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Turn, TurnPatch } from '@sink/shared';
import { patchTurns, TurnLoads } from '../src/state/live-turns.js';
import { mergeSingleTurn, mergeTranscriptTurns } from '../src/state/turn-merge.js';

test('a late response does not duplicate or lose words, including during reconnect', async () => {
  const initial: Turn = {
    id: 'a',
    sessionId: 's',
    harnessId: 'claude',
    userMessage: { id: 'u', text: 'go', attachments: [], createdAt: 'now' },
    status: 'running',
    startedAt: 'now',
    answerText: '',
    preWorkText: '',
    workItems: [],
    liveRevision: 1,
  };
  const loads = new TurnLoads();
  const event: TurnPatch = {
    type: 'turn_patch',
    sessionId: 's',
    turnId: 'a',
    revision: 2,
    changes: [[['answerText'], 'append', 'one']],
    status: 'running',
    completed: false,
  };
  const live = patchTurns([initial], event);
  const before = loads.load(
    async () => [initial],
    (data) => data,
  );
  const after = loads.load(
    async () => live.slice(),
    (data) => data,
    's',
  );
  loads.receive(event);
  loads.receive({ ...event, revision: 3, changes: [[['answerText'], 'append', ' two']] });
  assert.equal((await before)[0].answerText, 'one two');
  assert.equal((await after)[0].answerText, 'one two');
  assert.equal(mergeSingleTurn(live[0], initial, false).answerText, 'one');
  assert.equal(initial.answerText, '');
  assert.deepEqual(patchTurns(live, event), live);
});

test('bad live and queued updates leave the original intact and reload history', async () => {
  const initial = {
    id: 'a',
    sessionId: 's',
    answerText: 'old',
    status: 'completed',
    liveRevision: 4,
    workItems: [],
  } as Turn;
  const fresh = { ...initial, answerText: 'fresh', liveRevision: 6 };
  assert.equal(mergeSingleTurn(fresh, initial, true), fresh);
  const bad: TurnPatch = {
    type: 'turn_patch',
    sessionId: 's',
    turnId: 'a',
    revision: 5,
    completed: false,
    status: 'completed',
    changes: [
      [['answerText'], 'append', ' partial'],
      [['workItems', 12, 'text'], 'append', 'bad'],
    ],
  };
  const list = [initial];
  for (const revision of [3, 4, 5, 6]) {
    const event = { ...bad, revision };
    assert.equal(patchTurns(list, event), list);
    assert.equal(initial.answerText, 'old');
  }
  for (const revision of [5, 7]) {
    const loads = new TurnLoads();
    let calls = 0;
    const pending = loads.load(
      async () => (++calls === 1 ? [initial] : [fresh]),
      (data) => data,
    );
    loads.receive({ ...bad, revision });
    assert.deepEqual(await pending, [fresh]);
    assert.equal(calls, 2);
  }
});

test('after restart a saved interruption replaces newer live words on desktop and phone', () => {
  const active = {
    id: 'a',
    sessionId: 's',
    status: 'running',
    answerText: 'through word20',
    liveRevision: 21,
    workItems: [],
  } as Turn;
  const interrupted: Turn = {
    ...active,
    status: 'interrupted',
    answerText: 'through word18',
    liveRevision: 19,
    interruptedByServerRestart: true,
  };
  for (const status of ['running', 'starting'] as const) {
    const shown = { ...active, status };
    assert.deepEqual(mergeTranscriptTurns([shown], [interrupted]), [interrupted]);
    assert.equal(mergeSingleTurn(shown, interrupted, false), interrupted);
    const completed: Turn = { ...interrupted, status: 'completed', liveRevision: undefined };
    assert.equal(mergeSingleTurn(shown, completed, true), completed);
    assert.equal(mergeSingleTurn(shown, { ...shown, liveRevision: 19 }, true), shown);
    assert.equal(mergeSingleTurn(interrupted, { ...shown, liveRevision: 18 }, true), interrupted);
  }
});
