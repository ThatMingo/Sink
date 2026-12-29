import assert from 'node:assert/strict';
import test from 'node:test';
import type { SinkSettings } from '@sink/shared';
import { LiveSettings } from '../src/state/live-settings';

const settings = (name: string) => ({ name }) as unknown as SinkSettings;
const [mine, theirs] = [settings('mine'), settings('theirs')];

const setUp = () => {
  let shown: SinkSettings | null = null;
  const live = new LiveSettings((s) => (shown = s));
  let answer!: (s: SinkSettings) => void;
  const saving = live.save(() => new Promise((resolve) => (answer = resolve)));
  return { live, saving, answer, shown: () => shown };
};

test('a late answer to a save never hides a newer change', async () => {
  const s = setUp();
  s.live.changed(mine);
  s.live.changed(theirs);
  s.answer(mine);
  assert.equal(await s.saving, mine);
  assert.equal(s.shown(), theirs);
});

test('an answer that comes before the live change shows, and so does what comes after it', async () => {
  const s = setUp();
  s.answer(mine);
  await s.saving;
  assert.equal(s.shown(), mine);
  s.live.changed(theirs);
  assert.equal(s.shown(), theirs);
});

test('without a live connection the answer shows', async () => {
  const s = setUp();
  s.answer(mine);
  await s.saving;
  assert.equal(s.shown(), mine);
});

test('a save that fails changes nothing and says so', async () => {
  let shown: SinkSettings | null = null;
  const live = new LiveSettings((s) => (shown = s));
  await assert.rejects(
    live.save(() => Promise.reject(new Error('refused'))),
    /refused/,
  );
  assert.equal(shown, null);
});
