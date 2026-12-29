import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTO_OFF_MS,
  AUTO_STAYS_MS,
  autoServer,
  seeServer,
  serverWork,
  type ServerSeen,
  type ServerWork,
} from '../src/index.ts';

const STEP = 5000;

/** Plays rounds of answers, one each 5 s, and gives what Auto showed after each. */
function play(rounds: Record<string, ServerWork | null>[], order = ['a', 'b']): (string | null)[] {
  const seen: Record<string, ServerSeen> = {};
  let current: string | null = null;
  return rounds.map((round, i) => {
    const now = 1_000_000 + i * STEP;
    for (const [id, work] of Object.entries(round)) seen[id] = seeServer(seen[id], work, now);
    current = autoServer(order, seen, current, now);
    return current;
  });
}
const times = (n: number, round: Record<string, ServerWork | null>) =>
  Array.from({ length: n }, () => round);

test('what a server says about its work', () => {
  assert.equal(serverWork({ basalt_requests_running: 1 }), 'working');
  assert.equal(serverWork({ basalt_requests_running: 0 }), 'ready');
  assert.equal(serverWork({ 'llamacpp:requests_processing': 2 }), 'working');
  assert.equal(serverWork({ 'vllm:num_requests_running': 1 }), 'working');
  assert.equal(serverWork({ 'sglang:num_running_reqs': 1 }), 'working');
  const omlx = { avg_generation_tps: 0, active_requests: 0, models_loaded: 0 };
  assert.equal(serverWork(omlx), 'no_model');
  assert.equal(serverWork({ ...omlx, models_loaded: 1 }), 'ready');
  assert.equal(serverWork({ ...omlx, models_loaded: 1, active_requests: 1 }), 'working');
  assert.equal(serverWork({ loaded_model: 'None loaded' }), 'no_model');
  assert.equal(serverWork({ some_number: 5 }), 'ready', 'an unknown server only counts as running');
});

test('a working server wins, then one that is ready, then one without a model', () => {
  assert.deepEqual(play([{ a: 'no_model', b: 'working' }]), ['b']);
  assert.deepEqual(play([{ a: 'ready', b: 'working' }]), ['b']);
  assert.deepEqual(play([{ a: 'no_model', b: 'ready' }]), ['b']);
  assert.deepEqual(play([{ a: 'ready', b: 'ready' }]), ['a']);
  assert.deepEqual(play([{ a: null, b: 'no_model' }]), ['b']);
  assert.deepEqual(play([{ a: null, b: null }]), [null]);
});

test('two servers that take turns, or work at once, never make it jump', () => {
  const turns = Array.from({ length: 100 }, (_, i): Record<string, ServerWork> => {
    const aWorks = Math.floor(i / 12) % 2 === 0;
    return { a: aWorks ? 'working' : 'ready', b: aWorks ? 'ready' : 'working' };
  });
  assert.deepEqual(new Set(play(turns)), new Set(['a']));
  assert.deepEqual(new Set(play(times(50, { a: 'working', b: 'working' }))), new Set(['a']));
});

test('it moves on once its server did nothing for 5 minutes and another works', () => {
  const quiet = AUTO_STAYS_MS / STEP;
  const shown = play([
    { a: 'working', b: 'ready' },
    ...times(quiet + 1, { a: 'ready', b: 'working' }),
  ]);
  assert.equal(shown[quiet - 1], 'a');
  assert.equal(shown[quiet], 'b');
  const alone = play([
    { a: 'working', b: 'ready' },
    ...times(quiet * 2, { a: 'ready', b: 'ready' }),
  ]);
  assert.equal(alone.at(-1), 'a', 'nobody else works: it stays');
});

test('it leaves a server that is off, but not for one missed answer', () => {
  const off = AUTO_OFF_MS / STEP;
  for (const gone of [null, 'no_model'] as const) {
    const blip = play([
      { a: 'working', b: 'working' },
      { a: gone, b: 'working' },
      { a: 'working', b: 'working' },
    ]);
    assert.deepEqual(blip, ['a', 'a', 'a']);
    const left = play([{ a: 'working', b: 'ready' }, ...times(off + 1, { a: gone, b: 'ready' })]);
    assert.equal(left.at(-1), 'b');
  }
});

test('a server taken out of the list is left at once', () => {
  const seen = { a: seeServer(undefined, 'working', 0), b: seeServer(undefined, 'ready', 0) };
  assert.equal(autoServer(['b'], seen, 'a', 0), 'b');
});
