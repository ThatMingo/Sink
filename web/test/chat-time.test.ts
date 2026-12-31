import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Session } from '@sink/shared';
import { chatAge, chatTimeWords } from '../src/lib/chat-time';

const ago = (min: number) => new Date(Date.now() - min * 60_000 - 1000).toISOString();
const words = (min: number, signs: Partial<Session['signs']> = {}, more: Partial<Session> = {}) =>
  chatTimeWords({
    signs: signs as Session['signs'],
    createdAt: ago(60 * 24 * 400),
    lastActivityAt: ago(min),
    ...more,
  }).split('\n');

test('the short time in a chat’s row', () => {
  const short = [0, 0.8, 1, 59, 60, 60 * 24, 60 * 24 * 60].map((min) => chatAge(ago(min)));
  assert.deepEqual(short, ['now', 'now', '1m', '59m', '1h', '1d', '2mo']);
  assert.equal(chatAge('invalid'), '');
});

test('in words it says what the time counts from', () => {
  assert.equal(words(25)[0], 'Finished 25 minutes ago');
  assert.equal(words(61)[0], 'Finished 1 hour ago');
  assert.equal(words(0)[0], 'Finished just now');
  assert.equal(words(2, { working: true })[0], 'Working for 2 minutes');
  assert.equal(words(0, { working: true })[0], 'Working for less than a minute');
  assert.equal(
    words(3, { working: true, approval: true })[0],
    'Waiting for your answer. Started 3 minutes ago',
  );
  assert.equal(
    words(3, { agentsWorking: true })[0],
    'Replied 3 minutes ago. Its subagents still work',
  );
  assert.equal(words(3, { failed: true })[0], 'Failed 3 minutes ago');
  assert.equal(words(3, {}, { createdOutsideSink: true })[0], 'Last activity 3 minutes ago');
});

test('and when the chat was created', () => {
  assert.match(words(1)[1]!, /^Created .*\d{4} at /);
  assert.match(words(0, {}, { createdAt: new Date().toISOString() })[1]!, /^Created today at /);
});
