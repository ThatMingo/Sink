import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { limitsWithinContext } from '@sink/shared';

// Going public, step 5 (PROVIDERS.md "Model limits"): an output limit or an auto-compact point is never above the
// model's context size. Before, a PC model whose context was set to 32K kept the PC default auto-compact point of
// 128K, so Claude Code would never compact before the server ran out of room.

describe('step 5: limits never above the context size', () => {
  it('lowers the output limit and auto-compact point to the context size', () => {
    assert.deepEqual(
      limitsWithinContext({
        contextWindow: 32768,
        maxOutputTokens: 65536,
        autoCompactWindow: 131072,
      }),
      { contextWindow: 32768, maxOutputTokens: 32768, autoCompactWindow: 32768 },
    );
    assert.deepEqual(limitsWithinContext({ maxOutputTokens: 65536 }), { maxOutputTokens: 65536 });
    assert.deepEqual(limitsWithinContext({ contextWindow: 8192 }), { contextWindow: 8192 });
  });
});
