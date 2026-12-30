import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import type { Provider, ProviderCheck } from '@sink/shared';
import { createClaudeConnector } from '../src/connectors/claude.js';
import { buildCodexModelCatalog } from '../src/connectors/codex-rpc.js';
import type { HarnessProvider } from '../src/connectors/types.js';
import type { checkProviderListed } from '../src/provider-checks.js';
import { ProviderModels } from '../src/provider-models.js';
import { fakeClaudeSdkEntry, turnContext, writeFakeClaudeSdk } from './fake-harnesses.js';
import {
  byFormat,
  createTestWorkspace,
  defaultLiteLLMRuntime,
  type TestWorkspace,
} from './test-helpers.js';

// Review checkpoint B, findings 8, 9, 10, 11 and 13 (docs/WORK/REVIEW-B.md): model sizes that fit, the right
// server and key for a size, lists that match the provider's settings, each way into Claude Code keeping its own model
// names. Each test failed on the code the review read (master cea63ac). (Finding 15 was about the old firewall's list;
// its settings are now read in one place, internet-gateway.test.ts.)

const opened: Array<{ closeAllProcesses: () => Promise<void> }> = [];
function closeLater<T extends { closeAllProcesses: () => Promise<void> }>(connector: T): T {
  opened.push(connector);
  return connector;
}
after(async () => {
  for (const c of opened) await c.closeAllProcesses().catch(() => undefined);
});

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
  key: 'box-secret-key-one',
  localModels: true,
  offline: false,
  answered: true,
  responsesApi: null,
  models: { openai: [{ name: 'llama' }] },
  ...over,
});

function providerService(
  saved: () => Provider[],
  models: (p: Provider) => ProviderCheck['models'],
): ProviderModels {
  const dir = fs.mkdtempSync(path.join(createTestWorkspace().rootDir, 'pm-'));
  const check: typeof checkProviderListed = async (provider) => ({
    check: {
      providerId: provider.id,
      status: 'online',
      answers: [],
      models: models(provider),
      checkedAt: new Date().toISOString(),
    } satisfies ProviderCheck,
    listed: byFormat(models(provider)),
  });
  return new ProviderModels({
    dataDir: dir,
    providers: saved,
    keyFor: () => 'k',
    check,
  });
}

const savedBox: Provider = {
  id: 'box-1',
  name: 'Home box',
  type: 'own',
  formats: ['openai'],
  address: 'http://10.0.0.5:8000',
  localModels: true,
};

describe('Review B 8, 9, 10, 11: model sizes and lists', () => {
  it("B8: a provider's output limit is never above its context size", async () => {
    const service = providerService(
      () => [savedBox],
      () => [{ id: 'small', format: 'openai', contextWindow: 8192, maxOutputTokens: 99999 }],
    );
    await service.check(savedBox);
    const [m] = service.harnessProviders()[0].models.openai ?? [];
    assert.equal(m.contextWindow, 8192);
    assert.ok((m.maxOutputTokens ?? 0) <= 8192, String(m.maxOutputTokens));
  });

  it('B9: the same model name at two providers gets the smaller context in Codex', () => {
    const catalog = buildCodexModelCatalog(
      defaultLiteLLMRuntime({
        providers: [
          box({ models: { openai: [{ name: 'qwen', contextWindow: 65536 }] } }),
          box({ id: 'box-2', models: { openai: [{ name: 'qwen', contextWindow: 8192 }] } }),
        ],
      }),
      'instructions',
    );
    const entry = catalog.catalog.models.find((m) => m.slug === 'qwen');
    assert.equal(entry?.context_window, 8192);
  });

  it('B11: right after an address change the old models are not offered with the new address', async () => {
    let saved = savedBox;
    const service = providerService(
      () => [saved],
      () => [{ id: 'old-model', format: 'openai' }],
    );
    await service.check(savedBox);
    saved = { ...savedBox, address: 'http://10.0.0.9:8000' };
    const [p] = service.harnessProviders();
    assert.equal(p.address, 'http://10.0.0.9:8000');
    assert.deepEqual(p.models.openai, []);
  });
});

describe('Review B 13: Claude Code keeps each way in apart', () => {
  it("B13: Claude Code's sign-in models never show under LiteLLM", () =>
    withWorkspace(async (ws) => {
      const fake = writeFakeClaudeSdk(ws);
      (fake as unknown as { models: unknown[] }).models = [
        { value: 'opus', displayName: 'Opus', description: 'own sign-in' },
      ];
      const sdk = fakeClaudeSdkEntry(ws);
      fs.writeFileSync(
        sdk,
        fs
          .readFileSync(sdk, 'utf8')
          .replace(
            'gen.supportedModels = async () => [];',
            'gen.supportedModels = async () => state.models ?? [];',
          ),
      );
      const claude = closeLater(
        createClaudeConnector({
          dataDir: ws.dataDir,
          harnessesDir: ws.harnessesDir,
          litellm: () => defaultLiteLLMRuntime(),
          sdkEntryForTests: sdk,
        } as Parameters<typeof createClaudeConnector>[0]),
      );
      const project = await ws.store.createNewProject('b13');
      const on = defaultLiteLLMRuntime({ baseUrl: '', apiKey: '', signIns: ['claude'] });
      await claude.sendTurn(turnContext(ws, project, { model: 'sink-signin/opus', litellm: on }));
      const off = defaultLiteLLMRuntime({ baseUrl: '', apiKey: '' });
      const caps = await claude.getCapabilities!(off, { dataDir: ws.dataDir });
      assert.deepEqual(
        caps.models.filter((m) => m.group === 'LiteLLM').map((m) => m.id),
        [],
      );
    }));
});
