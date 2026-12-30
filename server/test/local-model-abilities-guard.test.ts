import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { Provider, ProviderCheck } from '@sink/shared';
import { createCodexCapabilities } from '../src/connectors/codex/capabilities.js';
import type { CodexRuntime } from '../src/connectors/codex/runtime.js';
import { buildCodexModelCatalog } from '../src/connectors/codex-rpc.js';
import { buildDshOverlay } from '../src/connectors/dsh.js';
import { createPiModels } from '../src/connectors/pi/models.js';
import type { PiRuntime } from '../src/connectors/pi/runtime.js';
import { piProvidersFileText } from '../src/connectors/pi-models-config.js';
import type { HarnessProvider } from '../src/connectors/types.js';
import { ModelGateway } from '../src/model-gateway.js';
import type { checkProviderListed } from '../src/provider-checks.js';
import { ProviderModels } from '../src/provider-models.js';
import { byFormat, createTestWorkspace, defaultLiteLLMRuntime } from './test-helpers.js';

// Local-model recovery, plan PR 7 (docs/WORK/local-models/RECOVERY-PLAN.md, item #5): the guard. A local model the
// owner marked in Settings → Models as thinking (Low and High) and seeing pictures keeps both all the way: saved on the
// provider, in the list Sink gives the harnesses, in each harness's own generated settings, and in Sink's picker. And a
// model nobody marked stays as it was. Replaces the positive checks removed in #180 (they read LiteLLM's old model
// info, which is gone). If one of these fails, a local model lost its thinking levels or its pictures again.

async function throughSettings(): Promise<{ providers: HarnessProvider[]; cleanup: () => void }> {
  const ws = createTestWorkspace();
  const own = ws.store.providers.add({
    name: 'Home box',
    type: 'own',
    formats: ['openai', 'anthropic'],
    address: 'http://10.0.0.5:8000',
  });
  // The owner's clicks in Settings → Models.
  ws.store.providers.setModelLimits(own.id, 'qwen', {
    thinks: true,
    thinkingLevels: ['low', 'high'],
    seesImages: true,
  });
  const check: typeof checkProviderListed = async (provider) => ({
    check: {
      providerId: provider.id,
      status: 'online',
      answers: [],
      models: [
        { id: 'qwen', format: 'openai' },
        { id: 'plain', format: 'openai' },
        { id: 'qwen', format: 'anthropic' },
      ],
      checkedAt: new Date().toISOString(),
    } satisfies ProviderCheck,
    listed: byFormat([
      { id: 'qwen', format: 'openai' },
      { id: 'plain', format: 'openai' },
      { id: 'qwen', format: 'anthropic' },
    ]),
  });
  const saved = () => ws.store.providers.list() as Provider[];
  const service = new ProviderModels({
    dataDir: fs.mkdtempSync(path.join(ws.dataDir, 'pm-')),
    providers: saved,
    keyFor: () => 'k',
    check,
  });
  await service.check(saved().find((p) => p.id === own.id)!);
  const providers = service.harnessProviders().filter((p) => p.id === own.id);
  return { providers, cleanup: ws.cleanup };
}

describe('Guard: a local model keeps its thinking levels and pictures (item #5)', () => {
  it('the list Sink gives the harnesses', async () => {
    const { providers, cleanup } = await throughSettings();
    try {
      const [p] = providers;
      for (const format of ['openai', 'anthropic'] as const)
        assert.deepEqual(
          p.models[format]?.find((m) => m.name === 'qwen'),
          { name: 'qwen', thinks: true, thinkingLevels: ['low', 'high'], seesImages: true },
          format,
        );
      assert.deepEqual(
        p.models.openai?.find((m) => m.name === 'plain'),
        { name: 'plain' },
      );
    } finally {
      cleanup();
    }
  });

  it("Pi: its providers file and Sink's picker", async () => {
    const { providers, cleanup } = await throughSettings();
    try {
      const gateway = new ModelGateway({ providers: () => providers });
      const doc = JSON.parse(piProvidersFileText(providers, await gateway.address())) as {
        providers: Record<string, { models: Array<Record<string, unknown>> }>;
      };
      const models = Object.values(doc.providers)[0].models;
      const qwen = models.find((m) => m.id === 'qwen')!;
      assert.equal(qwen.reasoning, true);
      assert.deepEqual(qwen.input, ['text', 'image']);
      const map = qwen.thinkingLevelMap as Record<string, unknown>;
      assert.deepEqual(
        Object.keys(map).filter((k) => map[k] !== null),
        ['low', 'high'],
      );
      assert.deepEqual(
        models.find((m) => m.id === 'plain'),
        { id: 'plain', name: 'plain' },
      );
      const r = defaultLiteLLMRuntime({ providers });
      const options = createPiModels({
        getLiteLLM: () => r,
        cachedModels: [],
      } as unknown as PiRuntime).mergeModels(r);
      const picked = options.find((o) => o.id.endsWith('/qwen'))!;
      assert.deepEqual(
        picked.effortLevels!.map((l) => l.id),
        ['low', 'high'],
      );
      assert.equal(options.find((o) => o.id.endsWith('/plain'))!.supportsEffort, false);
    } finally {
      cleanup();
    }
  });

  it("Codex: its model list and Sink's picker", async () => {
    const { providers, cleanup } = await throughSettings();
    try {
      const r = defaultLiteLLMRuntime({ providers });
      const list = buildCodexModelCatalog(r, 'native').catalog.models;
      const qwen = list.find((m) => m.slug === 'qwen')!;
      assert.deepEqual(
        qwen.supported_reasoning_levels.map((l) => l.effort),
        ['low', 'high'],
      );
      assert.deepEqual(qwen.input_modalities, ['text', 'image']);
      const plain = list.find((m) => m.slug === 'plain')!;
      assert.deepEqual(plain.supported_reasoning_levels, []);
      assert.equal(plain.input_modalities, undefined);
      const codex = {
        cachedCodexModels: [],
        cachedSkills: [],
        sandboxStarts: null,
      } as unknown as CodexRuntime;
      const caps = createCodexCapabilities(codex).buildCapabilitiesSnapshot(r);
      assert.deepEqual(
        caps.models.find((m) => m.id.endsWith('/qwen'))!.effortLevels!.map((l) => l.id),
        ['low', 'high'],
      );
    } finally {
      cleanup();
    }
  });

  it('dsh: its overlay', async () => {
    const { providers, cleanup } = await throughSettings();
    try {
      const [entry] = JSON.parse(buildDshOverlay({ providers }, 'http://127.0.0.1:1')!) as Array<{
        config: { providers: Record<string, { models: Array<Record<string, unknown>> }> };
      }>;
      const models = Object.values(entry.config.providers)[0].models;
      assert.deepEqual(
        models.find((m) => m.id === 'qwen'),
        {
          id: 'qwen',
          reasoningEfforts: { low: 'low', high: 'high' },
          input: ['text', 'image'],
        },
      );
      assert.deepEqual(
        models.find((m) => m.id === 'plain'),
        { id: 'plain' },
      );
    } finally {
      cleanup();
    }
  });
});
