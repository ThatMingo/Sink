import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatCompactTokens,
  formatRelativeAge,
  tokenParts,
  tokenTotals,
} from '../src/components/UsagePanel.js';

describe('Step 6: Usage UI formatting helpers', () => {
  it('formats token counts compactly', () => {
    assert.equal(formatCompactTokens(0), '0');
    assert.equal(formatCompactTokens(512), '512');
    assert.equal(formatCompactTokens(42_400), '42k');
    assert.equal(formatCompactTokens(1_550_000), '1.6M');
  });

  it('formats relative report timestamps cleanly', () => {
    const justNow = new Date(Date.now() - 10_000).toISOString();
    assert.equal(formatRelativeAge(justNow), 'just now');
    const fiveMin = new Date(Date.now() - 5 * 60_000).toISOString();
    assert.equal(formatRelativeAge(fiveMin), '5m ago');
    assert.equal(formatRelativeAge(null), '');
  });

  it('adds up tokens for today and the last seven days in the viewer’s own time', () => {
    const at = (daysAgo: number, hour: number) => {
      const d = new Date(2026, 11, 20, hour);
      d.setDate(d.getDate() - daysAgo);
      return d.toISOString();
    };
    const t = (input: number) => ({ input, cacheRead: input * 10, cacheWrite: 0, output: 1 });
    const now = new Date(2026, 11, 20, 15).getTime();
    const totals = tokenTotals(
      [
        { hour: at(7, 23), tokens: t(1000) }, // eight days back counting today: not in the week
        { hour: at(6, 0), tokens: t(100) },
        { hour: at(1, 23), tokens: t(10) },
        { hour: at(0, 0), tokens: t(1) },
        { hour: at(0, 14), tokens: t(2) },
      ],
      now,
    );
    assert.deepEqual(totals?.today, { input: 3, cacheRead: 30, cacheWrite: 0, output: 2 });
    assert.deepEqual(totals?.week, { input: 113, cacheRead: 1130, cacheWrite: 0, output: 4 });
    assert.equal(tokenTotals([{ hour: at(9, 0), tokens: t(5) }], now), null);
    assert.equal(tokenTotals(undefined, now), null);
    assert.equal(
      tokenParts({ input: 1500, cacheRead: 2_000_000, cacheWrite: 0, output: 300 }),
      "2k new input, 2.0M read from the model's cache, 300 output",
    );
  });
});
