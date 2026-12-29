import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createCodexConnector } from '../src/connectors/codex.js';
import { buildCodexModelCatalog } from '../src/connectors/codex-rpc.js';
import { createPiConnector } from '../src/connectors/pi.js';
import type { HarnessProvider, LiteLLMRuntimeConfig } from '../src/connectors/types.js';
import { LiteLLMManager } from '../src/litellm.js';
import { createTestWorkspace, defaultLiteLLMRuntime, type TestWorkspace } from './test-helpers.js';

// GPT's third re-check of review checkpoint B (/mnt/project-files/public-plan/REVIEW-B-RECHECK-3.md, master f909fb2):
// finding 38, a saved default model. Each test failed on master f909fb2. They ask Sink's own parts (the runtime
// settings, Pi's and Codex's model lists and Pi's settings file), not a helper.

async function withWorkspace(run: (ws: TestWorkspace) => Promise<void>): Promise<void> {
  const ws = createTestWorkspace();
  try {
    await run(ws);
  } finally {
    ws.cleanup();
  }
}

/** Provider "a", which lists only alpha. */
const providerA: HarnessProvider = {
  id: 'a',
  name: 'Box A',
  type: 'own',
  address: 'http://10.0.0.5:8000',
  key: 'k',
  localModels: true,
  offline: false,
  answered: true,
  responsesApi: null,
  models: { openai: [{ name: 'alpha' }] },
};

const runtime = (over: Partial<LiteLLMRuntimeConfig>) =>
  defaultLiteLLMRuntime({ providers: [providerA], ...over });

describe('Review B third re-check: saved default models (38)', () => {
  it("38: a default naming a provider's model it doesn't list is not used", () =>
    withWorkspace(async (ws) => {
      ws.store.updateSettings({ litellm: { defaultPiModel: 'sink-a/missing' } });
      const litellm = new LiteLLMManager(ws.config, ws.store);
      litellm.useHarnessProviders(() => [providerA]);
      assert.equal(litellm.getRuntimeConfig().defaultPiModel, undefined);
    }));

  it("38: a valid provider default is Pi's default", () =>
    withWorkspace(async (ws) => {
      const pi = createPiConnector({
        dataDir: ws.dataDir,
        harnessesDir: ws.harnessesDir,
        litellm: () => defaultLiteLLMRuntime(),
      });
      const caps = await pi.getCapabilities!(runtime({ defaultPiModel: 'sink-a/alpha' }), {
        dataDir: ws.dataDir,
      });
      assert.equal(caps.defaultModel, 'sink-a/alpha');
    }));

  it("38: a valid provider default is Codex's default", () =>
    withWorkspace(async (ws) => {
      const prevCodexBin = process.env.CODEX_BIN;
      process.env.CODEX_BIN = '/nonexistent/codex';
      try {
        const codex = createCodexConnector({
          dataDir: ws.dataDir,
          harnessesDir: ws.harnessesDir,
          litellm: () => defaultLiteLLMRuntime(),
        });
        const caps = await codex.getCapabilities!(runtime({ defaultCodexModel: 'sink-a/alpha' }), {
          dataDir: ws.dataDir,
        });
        assert.equal(caps.defaultModel, 'sink-a/alpha');
      } finally {
        if (prevCodexBin === undefined) delete process.env.CODEX_BIN;
        else process.env.CODEX_BIN = prevCodexBin;
      }
    }));

  it("38: a provider default never becomes a plain name in Codex's model list", () => {
    const { catalog } = buildCodexModelCatalog(
      runtime({ defaultCodexModel: 'sink-a/missing' }),
      'instructions',
    );
    assert.equal(
      catalog.models.some((m) => m.slug.startsWith('sink-')),
      false,
    );
  });
});
