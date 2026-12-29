import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import type { Turn } from '@sink/shared';
import { SinkStore, TranscriptCorruptedError } from '../src/store.js';
import { TurnWriter } from '../src/transcript-log.js';
import { createTestWorkspace } from './test-helpers.js';

function sample(id: string): Turn {
  return {
    id,
    sessionId: 'test',
    harnessId: 'codex',
    userMessage: { id, text: 'go', attachments: [], createdAt: 'now' },
    status: 'running',
    startedAt: 'now',
    answerText: '',
    preWorkText: '',
    workItems: [],
  };
}

test('219: existing history and large work in a single turn stay in place during streaming', (t) => {
  const ws = createTestWorkspace();
  t.after(ws.cleanup);
  const { store } = ws;
  const old = sample('old');
  old.answerText = 'x'.repeat(2 ** 20);
  const file = store.sessionCopyPath('test');
  fs.writeFileSync(file, JSON.stringify([old], null, 2));
  const turn = sample('live');
  store.saveLiveTurn(turn);
  const item = {
    type: 'prose' as const,
    id: 'p',
    text: 'z'.repeat(2 ** 20),
    streaming: true,
    createdAt: 'now',
  };
  turn.workItems.push(item);
  store.saveLiveTurn(turn);
  const before = fs.statSync(file);
  const read = t.mock.method(store, 'getSessionTurns');
  for (let i = 0; i < 100; i++) {
    item.text += '🙂';
    turn.answerText += 'a\n\x1e';
    store.saveLiveTurn(turn);
  }
  item.streaming = false;
  turn.status = 'completed';
  turn.completedAt = 'done';
  store.saveLiveTurn(turn);
  assert.equal(read.mock.callCount(), 0);
  const after = fs.statSync(file);
  assert.equal(before.ino, after.ino);
  assert.ok(after.size - before.size < 30000);
  const fresh = new SinkStore(ws.config);
  assert.deepEqual(fresh.getSessionTurns('test'), [old, turn]);
  const view = fresh.getSessionTurns('test');
  view[1].workItems.length = 0;
  assert.deepEqual(store.getSessionTurns('test'), [old, turn]);
});

test('219: interleaved turns, late edits and full replacements invalidate earlier snapshots', (t) => {
  const ws = createTestWorkspace();
  t.after(ws.cleanup);
  const { store } = ws;
  const first = sample('a'),
    second = sample('b');
  first.error = 'error';
  first.agents = [];
  store.saveLiveTurn(first);
  store.saveLiveTurn(second);
  first.error = undefined;
  first.answerText = 'answer';
  store.saveLiveTurn(first);
  second.answerText = 'another';
  store.saveLiveTurn(second);
  assert.deepEqual(store.getSessionTurns('test'), [
    { ...sample('a'), answerText: 'answer' },
    second,
  ]);
  store.saveSessionTurns('test', [second, first]);
  first.answerText = 'edited';
  store.saveLiveTurn(first);
  assert.deepEqual(store.getSessionTurns('test'), [
    second,
    { ...sample('a'), answerText: 'edited' },
  ]);
});

test('219: an incomplete append keeps all committed records and can be retried', (t) => {
  const ws = createTestWorkspace();
  t.after(ws.cleanup);
  const { store } = ws;
  const turn = sample('a');
  store.saveLiveTurn(turn);
  turn.answerText = 'saved';
  store.saveLiveTurn(turn);
  const file = store.sessionCopyPath('test');
  turn.answerText += ' unfinished';
  store.saveLiveTurn(turn);
  fs.truncateSync(file, fs.statSync(file).size - 5);
  assert.equal(store.getSessionTurns('test')[0].answerText, 'saved');
  assert.equal(store.getDataWarnings().length, 1);
  store.saveLiveTurn(turn);
  assert.deepEqual(store.getSessionTurns('test'), [turn]);
  const bad = fs.readFileSync(file);
  bad[bad.length - 4] ^= 1;
  fs.writeFileSync(file, bad);
  assert.throws(() => store.saveLiveTurn(turn), TranscriptCorruptedError);
  assert.throws(() => store.saveSessionTurns('test', []), TranscriptCorruptedError);
  assert.deepEqual(fs.readFileSync(file), bad);
});

test('219: a failed append never advances the saved state', () => {
  const turn = sample('a');
  const writer = new TurnWriter(0, sample('a'));
  turn.answerText = 'retry';
  let attempted = '';
  assert.throws(
    () =>
      writer.write(turn, 10, (record) => {
        attempted = record;
        throw Error('disk full');
      }),
    /disk full/,
  );
  let saved = '';
  writer.write(turn, 10, (record) => {
    saved = record;
  });
  assert.ok(saved);
  assert.equal(saved, attempted);
});
