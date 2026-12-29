import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  codexWindowLabel,
  isNoPlanError,
  readCodexRateLimits,
  readCodexRateLimitsUpdate,
} from '../src/connectors/codex/rate-limits.js';

// CHAT.md "Usage": the Usage Panel shows the ChatGPT plan's 5-hour and weekly limits that Codex reports. Shapes from
// Codex 0.179's own protocol (`codex app-server generate-ts`).

const snapshot = (over: Record<string, unknown> = {}) => ({
  limitId: 'codex',
  limitName: null,
  normalModelSlug: null,
  primary: { usedPercent: 12.5, windowDurationMins: 300, resetsAt: 1_798_000_000 },
  secondary: { usedPercent: 81, windowDurationMins: 10_080, resetsAt: 1_798_500_000 },
  credits: null,
  individualLimit: null,
  spendControlReached: null,
  planType: 'plus',
  rateLimitReachedType: null,
  ...over,
});

describe('Codex: where the ChatGPT plan stands', () => {
  it('reads the 5-hour and weekly windows with their reset times', () => {
    const limits = readCodexRateLimits({
      ordinaryUsageAllowed: true,
      rateLimits: snapshot(),
      rateLimitsByLimitId: null,
      rateLimitResetCredits: null,
      accountId: null,
      rateLimitUpsell: null,
    });
    assert.deepEqual(limits, [
      {
        id: 'codex-300m',
        label: '5-hour limit',
        percent: 12.5,
        resetsAt: new Date(1_798_000_000_000).toISOString(),
      },
      {
        id: 'codex-10080m',
        label: 'Weekly limit',
        percent: 81,
        resetsAt: new Date(1_798_500_000_000).toISOString(),
      },
    ]);
  });

  it('uses the codex bucket when Codex names buckets', () => {
    const limits = readCodexRateLimits({
      rateLimits: snapshot({
        primary: { usedPercent: 1, windowDurationMins: 300, resetsAt: null },
      }),
      rateLimitsByLimitId: {
        codex: snapshot(),
        other: snapshot({ limitId: 'other', primary: null, secondary: null }),
      },
    });
    assert.equal(limits?.[0].percent, 12.5);
  });

  it('a window in either slot keeps its bar by its length', () => {
    const swapped = readCodexRateLimits({
      rateLimits: snapshot({
        primary: { usedPercent: 81, windowDurationMins: 10_080, resetsAt: null },
        secondary: { usedPercent: 12, windowDurationMins: 300, resetsAt: null },
      }),
    });
    assert.deepEqual(
      swapped?.map((l) => [l.id, l.label]),
      [
        ['codex-10080m', 'Weekly limit'],
        ['codex-300m', '5-hour limit'],
      ],
    );
  });

  it('no windows, or not an answer, is no limits', () => {
    assert.equal(
      readCodexRateLimits({ rateLimits: snapshot({ primary: null, secondary: null }) }),
      null,
    );
    assert.equal(readCodexRateLimits('nope'), null);
    assert.equal(
      readCodexRateLimits({
        rateLimits: snapshot({ primary: { usedPercent: 'x' }, secondary: null }),
      }),
      null,
    );
  });

  it('a rolling update names only what changed, and only the codex bucket counts', () => {
    assert.deepEqual(
      readCodexRateLimitsUpdate({ rateLimits: snapshot({ secondary: null }) }).map((l) => l.id),
      ['codex-300m'],
    );
    assert.deepEqual(readCodexRateLimitsUpdate({ rateLimits: snapshot({ limitId: 'other' }) }), []);
    assert.deepEqual(readCodexRateLimitsUpdate({}), []);
  });

  it('names windows in plain words, and keeps percents between 0 and 100', () => {
    assert.equal(codexWindowLabel(300), '5-hour limit');
    assert.equal(codexWindowLabel(10_080), 'Weekly limit');
    assert.equal(codexWindowLabel(120), '2-hour limit');
    assert.equal(codexWindowLabel(43_200), '30-day limit');
    assert.equal(codexWindowLabel(null), 'Limit');
    const over = readCodexRateLimits({
      rateLimits: snapshot({
        primary: { usedPercent: 140, windowDurationMins: 300, resetsAt: null },
      }),
    });
    assert.equal(over?.[0].percent, 100);
  });

  it('knows Codex 0.179’s words for "no ChatGPT sign-in"', () => {
    // Codex 0.179 without a sign-in, checked here: error -32600 with these words.
    assert.ok(
      isNoPlanError(new Error('codex account authentication required to read rate limits')),
    );
    assert.ok(!isNoPlanError(new Error('request timed out')));
  });
});
