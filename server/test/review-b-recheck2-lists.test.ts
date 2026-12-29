import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { Provider, ProviderCheck, ProviderModel } from '@sink/shared';
import { codexModelRoute } from '../src/connectors/codex/connector.js';
import { buildCodexModelCatalog, type CodexNativeModel } from '../src/connectors/codex-rpc.js';
import { providerOfModel } from '../src/connectors/harness-providers.js';
import type { HarnessProvider } from '../src/connectors/types.js';
import { LiteLLMManager } from '../src/litellm.js';
import type { checkProviderListed } from '../src/provider-checks.js';
import { ProviderModels } from '../src/provider-models.js';
import { createTestWorkspace, defaultLiteLLMRuntime, type TestWorkspace } from './test-helpers.js';

// GPT's second re-check of review checkpoint B (/mnt/project-files/public-plan/REVIEW-B-RECHECK-2.md, master
// fcfe517), provider lists and sizes: findings 25, 26, 27 and 28. Each test failed on master fcfe517. The tests use
// Sink's own parts as they run (the provider checks, the LiteLLM manager with fake servers), not only a helper.

async function withWorkspace(run: (ws: TestWorkspace) => Promise<void>): Promise<void> {
  const ws = createTestWorkspace();
  try {
    await run(ws);
  } finally {
    ws.cleanup();
  }
}

const savedBox: Provider = {
  id: 'box-1',
  name: 'Home box',
  type: 'own',
  formats: ['openai'],
  address: 'http://10.0.0.5:8000',
  localModels: true,
};

const model = (id: string): ProviderModel => ({ id, format: 'openai' });

/**
 * Provider checks the test steers: each check waits for the test to answer it, with a model list (online) or nothing
 * (offline). The key Sink has now is the test's too.
 */
function steeredChecks(dataDir: string) {
  let key: string | null = 'key-a';
  const waiting: Array<{ key: string | null; answer: (models: ProviderModel[] | null) => void }> =
    [];
  const check: typeof checkProviderListed = (provider, askedKey) =>
    new Promise((resolve) => {
      waiting.push({
        key: askedKey,
        answer: (models) =>
          resolve({
            check: {
              providerId: provider.id,
              status: models ? 'online' : 'offline',
              answers: [],
              models: models ?? [],
              checkedAt: new Date().toISOString(),
            } satisfies ProviderCheck,
            listed: models ? { openai: models } : {},
          }),
      });
    });
  const make = () =>
    new ProviderModels({
      dataDir,
      providers: () => [savedBox],
      keyFor: () => key,
      check,
    });
  /** Answers the oldest check still waiting. */
  const answer = async (models: ProviderModel[] | null, whose?: string) => {
    for (let i = 0; i < 50 && !waiting.length; i += 1) await new Promise((r) => setTimeout(r, 5));
    const at = whose ? waiting.findIndex((w) => w.key === whose) : 0;
    assert.ok(at >= 0, `a check with ${whose} waits`);
    const [w] = waiting.splice(at, 1);
    w.answer(models);
  };
  return { make, answer, setKey: (k: string | null) => (key = k) };
}

const offered = (service: ProviderModels) =>
  (service.harnessProviders()[0].models.openai ?? []).map((m) => m.name);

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
  models: { openai: [{ name: 'qwen', contextWindow: 8192 }] },
  ...over,
});

describe('Review B second re-check: provider lists and sizes (25, 26, 27, 28)', () => {
  it("25: an offline check after a key change doesn't bring back the other account's models", () =>
    withWorkspace(async (ws) => {
      const c = steeredChecks(fs.mkdtempSync(path.join(ws.rootDir, 'pm-')));
      const service = c.make();
      const first = service.check(savedBox);
      await c.answer([model('alpha')]);
      await first;
      c.setKey('key-b');
      const second = service.check(savedBox);
      await c.answer(null);
      await second;
      assert.deepEqual(offered(service), []);
    }));

  it("25: a late answer of the old key never replaces the new key's kept list", () =>
    withWorkspace(async (ws) => {
      const c = steeredChecks(fs.mkdtempSync(path.join(ws.rootDir, 'pm-')));
      const service = c.make();
      const old = service.check(savedBox);
      c.setKey('key-b');
      const fresh = service.check(savedBox);
      await c.answer([model('beta')], 'key-b');
      await fresh;
      await c.answer([model('alpha')], 'key-a');
      await old;
      const offline = service.check(savedBox);
      await c.answer(null);
      await offline;
      assert.deepEqual(offered(service), ['beta']);
    }));

  it('25: the same account keeps its list when offline, also after a restart', () =>
    withWorkspace(async (ws) => {
      const c = steeredChecks(fs.mkdtempSync(path.join(ws.rootDir, 'pm-')));
      const first = c.make();
      const online = first.check(savedBox);
      await c.answer([model('alpha')]);
      await online;
      const again = c.make();
      const offline = again.check(savedBox);
      await c.answer(null);
      await offline;
      assert.deepEqual(offered(again), ['alpha']);
    }));

  it('26: Codex never gets an auto-compact point above the shared context size', () => {
    const catalog = buildCodexModelCatalog(
      defaultLiteLLMRuntime({
        providers: [
          box({
            models: { openai: [{ name: 'qwen', contextWindow: 8192, autoCompactWindow: 50000 }] },
          }),
        ],
      }),
      'instructions',
    );
    const entry = catalog.catalog.models.find((m) => m.slug === 'qwen');
    assert.equal(entry?.context_window, 8192);
    // Exactly the shared context size, not only at most (GPT's third re-check: a missing value also passed "at most").
    assert.equal(entry?.auto_compact_token_limit, 8192);
  });

  it("26: also when Codex's own description gives the auto-compact point", () => {
    const native = {
      slug: 'gpt-x',
      display_name: 'GPT X',
      visibility: 'list',
      base_instructions: 'native instructions',
      context_window: 400000,
      auto_compact_token_limit: 350000,
    } as unknown as CodexNativeModel;
    const catalog = buildCodexModelCatalog(
      defaultLiteLLMRuntime({
        providers: [box({ models: { openai: [{ name: 'gpt-x', contextWindow: 8192 }] } })],
      }),
      'instructions',
      [],
      [native],
    );
    const entry = catalog.catalog.models.find((m) => m.slug === 'gpt-x') as
      { context_window?: number; auto_compact_token_limit?: number } | undefined;
    assert.equal(entry?.context_window, 8192);
    // Exactly the shared context size, not only at most (GPT's third re-check: a missing value also passed "at most").
    assert.equal(entry?.auto_compact_token_limit, 8192);
  });

  it('28: a saved default named like a provider model but without one is no default', () =>
    withWorkspace(async (ws) => {
      ws.store.updateSettings({
        litellm: { defaultPiModel: 'sink-legacy', defaultCodexModel: 'sink-legacy' },
      });
      const runtime = new LiteLLMManager(ws.config, ws.store).getRuntimeConfig();
      assert.equal(runtime.defaultPiModel, undefined);
      assert.equal(runtime.defaultCodexModel, undefined);
      const catalog = buildCodexModelCatalog(runtime, 'instructions');
      assert.equal(
        catalog.catalog.models.some((m) => m.slug === 'sink-legacy'),
        false,
      );
    }));

  it('28: a chat model named like a provider model but without one is gone', () => {
    const runtime = defaultLiteLLMRuntime({ providers: [box()] });
    assert.equal(providerOfModel(runtime, 'openai', 'sink-legacy'), 'gone');
    assert.throws(() => codexModelRoute(runtime, 'sink-legacy'), /no longer in Settings/);
  });
});
