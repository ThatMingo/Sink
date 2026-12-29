import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { Provider, ProviderCheck } from '@sink/shared';
import {
  checkLimits,
  checkProvider,
  type checkProviderListed,
  type ProviderFetch,
} from '../src/provider-checks.js';
import { ProviderModels } from '../src/provider-models.js';
import { createTestWorkspace } from './test-helpers.js';

// Local-model recovery, plan PR 8 (docs/WORK/local-models/RECOVERY-PLAN.md, item #1): a model list that is slow (up to
// 20 seconds, as Sink allowed before step 10c) still arrives, and a slow provider doesn't hold back the model list of
// the others. Each test failed on master before this change.

const own: Provider = {
  id: 'box-1',
  name: 'Home box',
  type: 'own',
  formats: ['openai'],
  address: 'http://10.0.0.5:8000',
  localModels: true,
};

/** A server whose model list answers after `listMs`, and everything else at once; honours Sink's time limit. */
function slowList(listMs: number): ProviderFetch {
  return (url, init) =>
    new Promise((resolve, reject) => {
      const answer = (status: number, body: unknown) =>
        resolve({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
      if (!url.endsWith('/models')) return answer(404, {});
      const timer = setTimeout(() => answer(200, { data: [{ id: 'qwen' }] }), listMs);
      (init as { signal?: AbortSignal }).signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
      });
    });
}

describe('A slow model list (item #1)', () => {
  it('a model list has 20 seconds; other questions keep 5', () => {
    const limits = checkLimits(own.address);
    assert.equal(limits.listTimeoutMs, 20_000);
    assert.equal(limits.timeoutMs, 5_000);
  });

  it('a list slower than the other questions still arrives, within its own time', async () => {
    // Scaled down: other questions 50 ms, the list 400 ms, the server answers its list after 200 ms.
    const check = await checkProvider(own, null, {
      fetchImpl: slowList(200),
      timeoutMs: 50,
      listTimeoutMs: 400,
    });
    assert.deepEqual(
      check.models.map((m) => m.id),
      ['qwen'],
    );
    // Past the list's own time it is still "no answer", naming that time.
    const late = await checkProvider(own, null, {
      fetchImpl: slowList(300),
      timeoutMs: 50,
      listTimeoutMs: 100,
    });
    assert.equal(late.models.length, 0);
  });

  it("a slow provider doesn't hold back the others' list: its earlier answer is given, its new one follows", async () => {
    const ws = createTestWorkspace();
    try {
      const fast: Provider = { ...own, id: 'fast', name: 'Fast' };
      let slowRound = 0;
      const answered = (provider: Provider, model: string): ProviderCheck => ({
        providerId: provider.id,
        status: 'online',
        answers: [],
        models: [{ id: model, format: 'openai' }],
        checkedAt: new Date(Date.now() - 60_000).toISOString(),
      });
      const check: typeof checkProviderListed = async (provider) => {
        if (provider.id === own.id) {
          slowRound += 1;
          // The second check of the slow box takes 400 ms.
          if (slowRound > 1) await new Promise((r) => setTimeout(r, 400));
          return { check: answered(provider, `qwen-${slowRound}`), listed: {} };
        }
        return { check: answered(provider, 'fast-model'), listed: {} };
      };
      const service = new ProviderModels({
        dataDir: fs.mkdtempSync(path.join(ws.dataDir, 'pm-')),
        providers: () => [own, fast],
        keyFor: () => null,
        check,
        slowAfterMs: 50,
      });
      await service.checkAll();
      const started = Date.now();
      // The model picker asks for fresh answers (both are older than 30 s).
      const checks = await service.latestChecks(30_000);
      assert.ok(Date.now() - started < 300, 'not held back by the slow box');
      assert.deepEqual(
        checks.map((c) => c.models[0].id),
        ['qwen-1', 'fast-model'],
      );
      await new Promise((r) => setTimeout(r, 500));
      assert.equal(
        (await service.latestChecks()).find((c) => c.providerId === own.id)?.models[0].id,
        'qwen-2',
        'the new answer arrived and is used',
      );
    } finally {
      ws.cleanup();
    }
  });
});
