import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { Provider, ProviderCheck } from '@sink/shared';
import { buildCodexModelCatalog, type CodexNativeModel } from '../src/connectors/codex-rpc.js';
import { hasUsableProvider, providerOfModel } from '../src/connectors/harness-providers.js';
import type { HarnessProvider } from '../src/connectors/types.js';
import type { checkProviderListed } from '../src/provider-checks.js';
import { ProviderModels } from '../src/provider-models.js';
import {
  byFormat,
  createTestWorkspace,
  defaultLiteLLMRuntime,
  type TestWorkspace,
} from './test-helpers.js';

// GPT's re-check of review checkpoint B (/mnt/project-files/public-plan/REVIEW-B-RECHECK.md, master 806d816), provider
// lists and sizes: findings 8, 9, 10, 11 and 12 (partly fixed) and 19 (new). Each test failed on master 806d816.

async function withWorkspace(run: (ws: TestWorkspace) => Promise<void>): Promise<void> {
  const ws = createTestWorkspace();
  try {
    await run(ws);
  } finally {
    ws.cleanup();
  }
}

const box = (over: Partial<HarnessProvider> = {}): HarnessProvider => ({
  id: 'box-1',
  name: 'Home box',
  type: 'own',
  address: 'http://10.0.0.5:8000',
  key: 'k',
  localModels: true,
  offline: false,
  answered: true,
  responsesApi: null,
  models: { openai: [{ name: 'llama' }] },
  ...over,
});

const savedBox: Provider = {
  id: 'box-1',
  name: 'Home box',
  type: 'own',
  formats: ['openai'],
  address: 'http://10.0.0.5:8000',
  localModels: true,
};

/** Provider checks the test steers: what each check answers, and the key Sink has now. */
function steeredChecks(dataDir: string, saved: () => Provider[]) {
  let answer: Pick<ProviderCheck, 'status' | 'models'> = { status: 'online', models: [] };
  let key: string | null = 'first-key';
  const check: typeof checkProviderListed = async (provider) => ({
    check: {
      providerId: provider.id,
      ...answer,
      answers: [],
      checkedAt: new Date().toISOString(),
    } satisfies ProviderCheck,
    listed: byFormat(answer.models),
  });
  const service = new ProviderModels({
    dataDir: fs.mkdtempSync(path.join(dataDir, 'pm-')),
    providers: saved,
    keyFor: () => key,
    check,
  });
  return {
    service,
    answer: (a: typeof answer) => (answer = a),
    setKey: (k: string | null) => (key = k),
  };
}

describe('Review B re-check: provider lists and sizes (8, 9, 10, 11, 12, 19)', () => {
  it('8: with no known context size, a reported output limit is not handed to the harnesses', () =>
    withWorkspace(async (ws) => {
      const c = steeredChecks(ws.rootDir, () => [savedBox]);
      c.answer({
        status: 'online',
        models: [{ id: 'big-out', format: 'openai', maxOutputTokens: 99999 }],
      });
      await c.service.check(savedBox);
      const [m] = c.service.harnessProviders()[0].models.openai ?? [];
      assert.equal(m.maxOutputTokens, undefined);
    }));

  it('9: a name LiteLLM and a provider both offer gets the smaller context in Codex', () => {
    const catalog = buildCodexModelCatalog(
      defaultLiteLLMRuntime({
        models: [{ id: 'qwen', contextWindow: 65536 }],
        providers: [box({ models: { openai: [{ name: 'qwen', contextWindow: 8192 }] } })],
      } as never),
      'instructions',
    );
    assert.equal(catalog.catalog.models.find((m) => m.slug === 'qwen')?.context_window, 8192);
  });

  it("9: a sign-in model a provider also offers keeps Codex's own description, with the smaller context", () => {
    const native = {
      slug: 'gpt-x',
      display_name: 'GPT X',
      visibility: 'list',
      base_instructions: 'native instructions',
      context_window: 400000,
    } as unknown as CodexNativeModel;
    const catalog = buildCodexModelCatalog(
      defaultLiteLLMRuntime({
        providers: [box({ models: { openai: [{ name: 'gpt-x', contextWindow: 8192 }] } })],
      }),
      'instructions',
      [],
      [native],
    );
    const entry = catalog.catalog.models.find((m) => m.slug === 'gpt-x');
    assert.equal(entry?.base_instructions, 'native instructions');
    assert.equal(entry?.context_window, 8192);
  });

  it("11: after only the key changed, the first account's models are not offered with the new key", () =>
    withWorkspace(async (ws) => {
      const c = steeredChecks(ws.rootDir, () => [savedBox]);
      c.answer({ status: 'online', models: [{ id: 'first-account-model', format: 'openai' }] });
      await c.service.check(savedBox);
      c.setKey('second-key');
      const [p] = c.service.harnessProviders();
      assert.equal(p.key, 'second-key');
      assert.deepEqual(p.models.openai, []);
    }));

  it('19: a provider whose key was refused is not a working way in, even with a model added by name', () =>
    withWorkspace(async (ws) => {
      const saved = { ...savedBox, manualModels: ['by-name'] };
      const c = steeredChecks(ws.rootDir, () => [saved]);
      c.answer({
        status: 'key_refused',
        models: [{ id: 'by-name', format: 'openai', byName: true }],
      });
      await c.service.check(saved);
      assert.equal(hasUsableProvider(c.service.harnessProviders(), 'openai'), false);
    }));

  it("12: a removed provider's model is gone, even when LiteLLM lists a model of the same full name", () => {
    const r = defaultLiteLLMRuntime({
      models: [{ id: 'sink-box-1/llama' }],
      providers: [],
    } as never);
    assert.equal(providerOfModel(r, 'openai', 'sink-box-1/llama'), 'gone');
  });
});
