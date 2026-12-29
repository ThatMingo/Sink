import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { Provider, ProviderCheck, ProviderModel } from '@sink/shared';
import type { checkProviderListed } from '../src/provider-checks.js';
import { ProviderModels } from '../src/provider-models.js';
import { createTestWorkspace, type TestWorkspace } from './test-helpers.js';

// GPT's third re-check of review checkpoint B (/mnt/project-files/public-plan/REVIEW-B-RECHECK-3.md, master f909fb2),
// saved lists and sizes: findings 36 and 37. Each test failed on master f909fb2. They run the provider checks and the
// LiteLLM manager with fake servers, not a helper.

async function withWorkspace(run: (ws: TestWorkspace) => Promise<void>): Promise<void> {
  const ws = createTestWorkspace();
  try {
    await run(ws);
  } finally {
    ws.cleanup();
  }
}

const model = (id: string): ProviderModel => ({ id, format: 'openai' });

/** Provider checks the test steers (online with a list, or offline), for a provider the test can change. */
function steered(dataDir: string, provider: () => Provider) {
  let answer: ProviderModel[] | null = null;
  const check: typeof checkProviderListed = async (p) => ({
    check: {
      providerId: p.id,
      status: answer ? 'online' : 'offline',
      answers: [],
      models: answer ?? [],
      checkedAt: new Date().toISOString(),
    } satisfies ProviderCheck,
    listed: answer ? { openai: answer } : {},
  });
  const service = new ProviderModels({
    dataDir,
    providers: () => [provider()],
    keyFor: () => 'same-key',
    check,
  });
  return {
    service,
    answer: (models: ProviderModel[] | null) => (answer = models),
    offered: () => (service.harnessProviders()[0].models.openai ?? []).map((m) => m.name),
  };
}

describe('Review B third re-check: saved lists and sizes (36, 37)', () => {
  it('36: a kept list is used only for the same list address, not one that differs by /v1', () =>
    withWorkspace(async (ws) => {
      let address = 'http://10.0.0.5:8000/team/v1';
      const provider = (): Provider => ({
        id: 'box-1',
        name: 'Team box',
        type: 'own',
        formats: ['openai'],
        address,
        localModels: true,
      });
      const c = steered(fs.mkdtempSync(path.join(ws.rootDir, 'pm-')), provider);
      c.answer([model('alpha')]);
      await c.service.check(provider());
      assert.deepEqual(c.offered(), ['alpha']);
      // `/team/v1/models` before, `/team/models` now: another list.
      address = 'http://10.0.0.5:8000/team';
      c.answer(null);
      await c.service.check(provider());
      assert.deepEqual(c.offered(), []);
    }));
});
