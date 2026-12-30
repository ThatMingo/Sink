import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { Provider, ProviderCheck } from '@sink/shared';
import { createPiModels } from '../src/connectors/pi/models.js';
import type { PiRuntime } from '../src/connectors/pi/runtime.js';
import {
  PI_OFF_EFFORT,
  piAbilities,
  piProvidersFileText,
} from '../src/connectors/pi-models-config.js';
import { piProviderConfig } from '../src/connectors/pi-extensions/sink-providers.js';
import type { HarnessProvider, LiteLLMRuntimeConfig } from '../src/connectors/types.js';
import type { checkProviderListed } from '../src/provider-checks.js';
import { ProviderModels } from '../src/provider-models.js';
import { ModelGateway } from '../src/model-gateway.js';
import { byFormat, createTestWorkspace } from './test-helpers.js';

// Local-model recovery, plan PR 3 (docs/WORK/local-models/RECOVERY-PLAN.md): what the user said in Settings → Models
// reaches Pi in Pi's own model fields (Pi's docs, models.md "Map thinking levels"): `reasoning`, `thinkingLevelMap` and
// `input`. Sink's picker offers the same levels. A model nobody set stays as before. Items #7 (Pi), #8, #20, #11. Each
// test failed on master before this change.

const box = (models: NonNullable<HarnessProvider['models']['openai']>): HarnessProvider => ({
  id: 'box-1',
  name: 'Home box',
  type: 'own',
  address: 'http://10.0.0.5:8000',
  key: 'k',
  localModels: true,
  offline: false,
  answered: true,
  responsesApi: null,
  models: { openai: models },
});

function runtime(providers: HarnessProvider[]): LiteLLMRuntimeConfig {
  return {
    baseUrl: '',
    apiKey: '',
    claudeRoles: {} as LiteLLMRuntimeConfig['claudeRoles'],
    models: [],
    modelLimits: {},
    providers,
    gateway: new ModelGateway({ providers: () => providers }),
  };
}

describe("Pi gets what a model can do in Pi's own fields", () => {
  it('says nothing for a model nobody set, so Pi fills in what it did before', () => {
    assert.deepEqual(piAbilities({}), {});
    const [model] = piProviderConfig({ models: [{ id: 'q', name: 'q' }] }).models as Array<
      Record<string, unknown>
    >;
    assert.equal(model.reasoning, false);
    assert.deepEqual(model.input, ['text']);
  });

  it('Thinks with ticked levels: reasoning on, exactly those levels, and Off sent as a value', () => {
    assert.deepEqual(piAbilities({ thinks: true, thinkingLevels: ['off', 'low', 'high'] }), {
      reasoning: true,
      thinkingLevelMap: {
        off: PI_OFF_EFFORT,
        minimal: null,
        low: 'low',
        medium: null,
        high: 'high',
        xhigh: null,
        max: null,
      },
    });
    assert.equal(PI_OFF_EFFORT, 'none');
    // XHigh and Max are opt-in in Pi: offered only when named.
    const map = piAbilities({ thinks: true, thinkingLevels: ['medium', 'xhigh', 'max'] })
      .thinkingLevelMap as Record<string, unknown>;
    assert.equal(map.xhigh, 'xhigh');
    assert.equal(map.max, 'max');
    assert.equal(map.off, null, 'Off not ticked: not offered');
  });

  it("Thinks without ticked levels keeps Pi's own levels; Thinks No says so", () => {
    assert.deepEqual(piAbilities({ thinks: true }), { reasoning: true });
    assert.deepEqual(piAbilities({ thinks: false, thinkingLevels: ['low'] }), { reasoning: false });
  });

  it('Sees images Yes lets Pi send pictures; No keeps text only', () => {
    assert.deepEqual(piAbilities({ seesImages: true }), { input: ['text', 'image'] });
    assert.deepEqual(piAbilities({ seesImages: false }), { input: ['text'] });
    const [model] = piProviderConfig({
      models: [{ id: 'q', name: 'q', ...piAbilities({ seesImages: true, thinks: true }) }],
    }).models as Array<Record<string, unknown>>;
    assert.deepEqual(model.input, ['text', 'image'], 'the add-on keeps what Sink said');
    assert.equal(model.reasoning, true);
  });

  it("Sink's providers file carries them per model", async () => {
    const r = runtime([
      box([
        { name: 'qwen', thinks: true, thinkingLevels: ['low', 'high'], seesImages: true },
        { name: 'plain' },
      ]),
    ]);
    const doc = JSON.parse(piProvidersFileText(r.providers, await r.gateway.address())) as {
      providers: Record<string, { models: Array<Record<string, unknown>> }>;
    };
    const [qwen, plain] = doc.providers['sink-box-1'].models;
    assert.equal(qwen.reasoning, true);
    assert.deepEqual(qwen.input, ['text', 'image']);
    assert.equal((qwen.thinkingLevelMap as Record<string, unknown>).high, 'high');
    assert.deepEqual(plain, { id: 'plain', name: 'plain' });
  });

  it("the picker offers the ticked levels, Pi's own Off to High with none ticked, and none otherwise", () => {
    const r = runtime([
      box([
        { name: 'ticked', thinks: true, thinkingLevels: ['off', 'low', 'high'] },
        { name: 'thinks', thinks: true },
        { name: 'no', thinks: false },
        { name: 'unset' },
      ]),
    ]);
    const pi = { getLiteLLM: () => r, cachedModels: [] } as unknown as PiRuntime;
    const options = createPiModels(pi).mergeModels(r);
    const of = (name: string) => options.find((o) => o.id === `sink-box-1/${name}`)!;
    assert.deepEqual(
      of('ticked').effortLevels!.map((l) => l.id),
      ['off', 'low', 'high'],
    );
    assert.equal(of('ticked').defaultEffort, 'off', 'no Medium ticked: the first level');
    assert.deepEqual(
      of('thinks').effortLevels!.map((l) => l.id),
      ['off', 'minimal', 'low', 'medium', 'high'],
    );
    assert.equal(of('thinks').defaultEffort, 'medium');
    for (const name of ['no', 'unset']) {
      assert.equal(of(name).supportsEffort, false);
      assert.deepEqual(of(name).effortLevels, []);
    }
  });

  it('Settings → Models reaches the harnesses through the provider list', async () => {
    const ws = createTestWorkspace();
    try {
      const saved: Provider = {
        id: 'box-1',
        name: 'Home box',
        type: 'own',
        formats: ['openai'],
        address: 'http://10.0.0.5:8000',
        localModels: true,
        modelLimits: { qwen: { thinks: true, thinkingLevels: ['low'], seesImages: false } },
      };
      const check: typeof checkProviderListed = async (provider) => ({
        check: {
          providerId: provider.id,
          status: 'online',
          answers: [],
          models: [{ id: 'qwen', format: 'openai' }],
          checkedAt: new Date().toISOString(),
        } satisfies ProviderCheck,
        listed: byFormat([{ id: 'qwen', format: 'openai' }]),
      });
      const service = new ProviderModels({
        dataDir: fs.mkdtempSync(path.join(ws.dataDir, 'pm-')),
        providers: () => [saved],
        keyFor: () => 'k',
        check,
      });
      await service.check(saved);
      const [p] = service.harnessProviders();
      assert.deepEqual(p.models.openai, [
        { name: 'qwen', thinks: true, thinkingLevels: ['low'], seesImages: false },
      ]);
    } finally {
      ws.cleanup();
    }
  });
  it("on Google's format, offers only the levels Pi can send there: no Max (GPT review of the recovery, 3)", async () => {
    const google: HarnessProvider = {
      ...box([]),
      models: {
        google: [{ name: 'gem', thinks: true, thinkingLevels: ['off', 'low', 'high', 'max'] }],
      },
    };
    const r = runtime([google]);
    const doc = JSON.parse(piProvidersFileText(r.providers, await r.gateway.address())) as {
      providers: Record<string, { models: Array<Record<string, unknown>> }>;
    };
    const map = doc.providers['sink-box-1'].models[0].thinkingLevelMap as Record<string, unknown>;
    assert.equal(map.max, null, 'Max is not offered on Google');
    assert.equal(map.high, 'high');
    assert.equal(map.off, PI_OFF_EFFORT);
    const pi = { getLiteLLM: () => r, cachedModels: [] } as unknown as PiRuntime;
    const option = createPiModels(pi)
      .mergeModels(r)
      .find((o) => o.id === 'sink-box-1/gem')!;
    assert.deepEqual(
      option.effortLevels!.map((l) => l.id),
      ['off', 'low', 'high'],
    );
  });
});
