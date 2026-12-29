// The owner's M3 test (2026-12-19): "Limit reached · resets at 03:00 PM" at 3:52 PM, for a weekly warning whose reset
// was on another day. The Chat now names the limit, says a warning is one, and gives the day. Failed on master 65a328d.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { rateLimitLine, resetTime } from '../src/lib/rate-limit-words';

describe('How the Chat words a limit', () => {
  it('says which limit, how much is used, and the reset day when it is not today', () => {
    const today = new Date(2026, 11, 19, 15, 52);
    const monday = new Date(2026, 11, 21, 15, 0).toISOString();
    assert.match(resetTime(monday, today) ?? '', /^Monday /);
    assert.match(resetTime(new Date(2026, 11, 19, 18, 0).toISOString(), today) ?? '', /^at /);
    assert.equal(resetTime(new Date(2026, 11, 19, 15, 0).toISOString(), today), null);
    assert.match(
      rateLimitLine(
        { message: '', warning: true, limitName: 'weekly limit', percent: 38 },
        resetTime(monday, today),
      ),
      /^Close to your weekly limit · 38% used · resets Monday /,
    );
    assert.equal(
      rateLimitLine({ message: '', limitName: '5-hour limit' }, 'at 6:00 PM'),
      '5-hour limit reached · resets at 6:00 PM',
    );
  });
});
