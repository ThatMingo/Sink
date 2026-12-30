import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { Provider, ProviderCheck } from '@sink/shared';
import { buildCodexModelCatalog } from '../src/connectors/codex-rpc.js';
import type { HarnessProvider } from '../src/connectors/types.js';
import type { checkProviderListed } from '../src/provider-checks.js';
import { ProviderModels } from '../src/provider-models.js';
import { SinkStore } from '../src/store.js';
import { byFormat, createTestWorkspace, defaultLiteLLMRuntime } from './test-helpers.js';

// Going public, step 10a (PROVIDERS.md "Model limits", "Harnesses and providers"): Settings → Models has a row for
// each chat model of each provider, and the user's own numbers win over the provider's. Claude Code's roles are one
// list since M3 (claude-gateway.test.ts).

function providerService(
  saved: () => Provider[],
  models: ProviderCheck['models'],
  dataDir: string,
): ProviderModels {
  const check: typeof checkProviderListed = async (provider) => ({
    check: {
      providerId: provider.id,
      status: 'online',
      answers: [],
      models,
      checkedAt: new Date().toISOString(),
    } satisfies ProviderCheck,
    listed: byFormat(models),
  });
  return new ProviderModels({
    dataDir: fs.mkdtempSync(path.join(dataDir, 'pm-')),
    providers: saved,
    keyFor: () => 'k',
    check,
  });
}

const box = (over: Partial<HarnessProvider> = {}): HarnessProvider => ({
  id: 'box-1',
  name: 'Home box',
  type: 'own',
  address: 'http://10.0.0.5:8000',
  key: 'box-key',
  localModels: true,
  offline: false,
  responsesApi: null,
  models: { anthropic: [{ name: 'big' }, { name: 'small' }] },
  ...over,
});

describe('step 10a: model limits per provider', () => {
  it("saves a model's own numbers on its provider, keeps them through an edit, and Reset drops them", () => {
    const ws = createTestWorkspace();
    try {
      const store = ws.store.providers;
      const own = store.add({
        name: 'Box',
        type: 'own',
        formats: ['openai', 'anthropic'],
        address: 'http://box.lan:4000',
      });
      store.setModelLimits(own.id, 'qwen', { contextWindow: 65536, maxOutputTokens: 8192 });
      store.setModelLimits(own.id, 'qwen', { autoCompactWindow: 50000, maxOutputTokens: null });
      assert.deepEqual(store.get(own.id).modelLimits, {
        qwen: { contextWindow: 65536, autoCompactWindow: 50000 },
      });
      // Editing the provider keeps the numbers; they are saved and read back after a new start.
      store.update(own.id, {
        name: 'Box 2',
        type: 'own',
        formats: ['openai', 'anthropic'],
        address: 'http://box.lan:4000',
      });
      const again = new SinkStore(ws.config).providers.get(own.id);
      assert.deepEqual(again.modelLimits, {
        qwen: { contextWindow: 65536, autoCompactWindow: 50000 },
      });
      // Refused: not a whole number, too big, an unknown field, no model.
      assert.throws(
        () => store.setModelLimits(own.id, 'qwen', { contextWindow: 1.5 }),
        /whole number/,
      );
      assert.throws(
        () => store.setModelLimits(own.id, 'qwen', { contextWindow: 1e12 }),
        /whole number/,
      );
      assert.throws(() => store.setModelLimits(own.id, 'qwen', { size: 3 }), /Not a valid setting/);
      assert.throws(() => store.setModelLimits(own.id, '', { contextWindow: 3 }), /which model/);
      // Reset.
      store.setModelLimits(own.id, 'qwen', null);
      assert.equal(store.get(own.id).modelLimits, undefined);
    } finally {
      ws.cleanup();
    }
  });

  it("the harnesses get the user's numbers over the provider's, each within the context size", async () => {
    const ws = createTestWorkspace();
    try {
      let saved: Provider = {
        id: 'box-1',
        name: 'Home box',
        type: 'own',
        formats: ['openai'],
        address: 'http://10.0.0.5:8000',
        localModels: true,
      };
      const service = providerService(
        () => [saved],
        [
          { id: 'qwen', format: 'openai', contextWindow: 262144, maxOutputTokens: 32768 },
          { id: 'other', format: 'openai', contextWindow: 8192 },
        ],
        ws.rootDir,
      );
      await service.check(saved);
      saved = {
        ...saved,
        modelLimits: {
          qwen: { contextWindow: 65536, autoCompactWindow: 90000 },
          other: { maxOutputTokens: 4096 },
        },
      };
      const models = service.harnessProviders()[0].models.openai ?? [];
      assert.deepEqual(
        models.find((m) => m.name === 'qwen'),
        // Typed context wins; the provider's output limit stays; auto-compact used within the context.
        { name: 'qwen', contextWindow: 65536, maxOutputTokens: 32768, autoCompactWindow: 65536 },
      );
      assert.deepEqual(
        models.find((m) => m.name === 'other'),
        { name: 'other', contextWindow: 8192, maxOutputTokens: 4096 },
      );
    } finally {
      ws.cleanup();
    }
  });

  it("Codex's catalog carries a provider model's auto-compact point", () => {
    const catalog = buildCodexModelCatalog(
      defaultLiteLLMRuntime({
        providers: [
          box({
            models: { openai: [{ name: 'qwen', contextWindow: 65536, autoCompactWindow: 50000 }] },
          }),
        ],
      }),
      'instructions',
    );
    const entry = catalog.catalog.models.find((m) => m.slug === 'qwen');
    assert.equal(entry?.context_window, 65536);
    assert.equal(entry?.auto_compact_token_limit, 50000);
  });
});
