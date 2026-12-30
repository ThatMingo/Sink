import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { Provider, ProviderCheck } from '@sink/shared';
import { createPiModels } from '../src/connectors/pi/models.js';
import { buildPiChildEnv } from '../src/connectors/pi/permissions.js';
import type { PiRuntime } from '../src/connectors/pi/runtime.js';
import { passKeys } from '../src/connectors/harness-providers.js';
import {
  PI_FORMATS,
  piProviderKeyEnv,
  writePiProvidersFile,
} from '../src/connectors/pi-models-config.js';
import { ModelGateway } from '../src/model-gateway.js';
import type { HarnessProvider, LiteLLMRuntimeConfig } from '../src/connectors/types.js';
import type { checkProviderListed } from '../src/provider-checks.js';
import { byFormat } from './test-helpers.js';
import { ProviderModels } from '../src/provider-models.js';

// Going public, step 7a (PROVIDERS.md "Harnesses and providers"): Pi uses every OpenAI-compatible provider in
// Settings → Providers, each as its own Pi provider. Since M3 each is the provider's door in Sink's model gateway, and
// Pi's environment holds its gateway pass: a provider's key never reaches Pi.

const box: HarnessProvider = {
  id: 'box-1',
  name: 'Home box',
  type: 'own',
  address: 'http://10.0.0.5:8000',
  key: 'box-secret-key',
  localModels: true,
  offline: false,
  answered: true,
  responsesApi: null,
  models: { openai: [{ name: 'org/qwen-32b', contextWindow: 32768 }, { name: 'llama' }] },
};
const cloud: HarnessProvider = {
  id: 'cloud-2',
  name: 'Router',
  type: 'cloud',
  address: 'https://api.example.com/api/v1',
  key: 'cloud-secret-key',
  localModels: false,
  offline: true,
  answered: false,
  responsesApi: null,
  models: { openai: [{ name: 'gpt-x', contextWindow: 200000, maxOutputTokens: 8000 }] },
};
const anthropicOnly: HarnessProvider = {
  ...box,
  id: 'anth-3',
  name: 'Anthropic only',
  models: { anthropic: [{ name: 'claude-x' }] },
};
const gateway: HarnessProvider = {
  ...box,
  id: 'gw',
  name: 'LiteLLM',
  models: { openai: [{ name: 'mac-oai/qwen' }] },
};

function runtime(providers: HarnessProvider[]): LiteLLMRuntimeConfig {
  return {
    // As Sink gives it since step 10b: LiteLLM only as one of the providers.
    baseUrl: '',
    apiKey: '',
    claudeRoles: {} as LiteLLMRuntimeConfig['claudeRoles'],
    models: [],
    modelLimits: {},
    providers,
    gateway: new ModelGateway({ providers: () => providers }),
  };
}

describe("step 7a: Pi's providers", () => {
  it('writes one Pi provider per OpenAI-compatible provider, keys only by name', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-pi-providers-'));
    // Sink's own file (since the M3 re-check): only Sink's providers, the owner's models file untouched.
    const owners = JSON.stringify({ providers: { mine: { baseUrl: 'x' } } });
    fs.writeFileSync(path.join(dir, 'models.json'), owners);
    const r = runtime([gateway, box, cloud, anthropicOnly]);
    const gw = await r.gateway.address();
    const file = await writePiProvidersFile(
      fs.mkdtempSync(path.join(os.tmpdir(), 'sink-data-')),
      r,
    );
    assert.equal(fs.readFileSync(path.join(dir, 'models.json'), 'utf8'), owners);
    const text = fs.readFileSync(file, 'utf8');
    const doc = JSON.parse(text) as { providers: Record<string, Record<string, unknown>> };
    assert.deepEqual(Object.keys(doc.providers).sort(), ['sink-box-1', 'sink-cloud-2', 'sink-gw']);
    assert.deepEqual(doc.providers['sink-box-1'], {
      baseUrl: `${gw}/gw/p/box-1/openai`,
      api: 'openai-completions',
      apiKey: '$SINK_PROVIDER_KEY_BOX_1',
      compat: { supportsStore: false },
      models: [
        { id: 'org/qwen-32b', name: 'org/qwen-32b', contextWindow: 32768 },
        { id: 'llama', name: 'llama' },
      ],
    });
    assert.equal(doc.providers['sink-cloud-2'].baseUrl, `${gw}/gw/p/cloud-2/openai`);
    assert.deepEqual((doc.providers['sink-cloud-2'].models as unknown[])[0], {
      id: 'gpt-x',
      name: 'gpt-x',
      contextWindow: 200000,
      maxTokens: 8000,
    });
    // The LiteLLM provider is one of them like any other (step 10b).
    assert.equal(doc.providers['sink-gw'].apiKey, '$SINK_PROVIDER_KEY_GW');
    assert.ok(!text.includes('secret-key'), 'no key in the file agents can read');
    assert.ok(!text.includes('10.0.0.5'), "no provider's own address: Pi goes through the gateway");
  });

  it("hands Pi its pass in each provider's key variable, never a provider's key", () => {
    const keys = passKeys(
      [gateway, box, cloud, anthropicOnly, { ...box, id: 'nokey', key: null }],
      PI_FORMATS,
      'sink-pass-x',
    );
    // Every provider of Pi's formats, also one without a key: the gateway wants the pass for each.
    assert.deepEqual(keys, {
      SINK_PROVIDER_KEY_GW: 'sink-pass-x',
      SINK_PROVIDER_KEY_BOX_1: 'sink-pass-x',
      SINK_PROVIDER_KEY_CLOUD_2: 'sink-pass-x',
      SINK_PROVIDER_KEY_NOKEY: 'sink-pass-x',
    });
    const env = buildPiChildEnv({
      piAgentDir: '/tmp/pi',
      providerKeys: keys,
      sourceEnv: {},
    });
    assert.ok(!JSON.stringify(env).includes('secret-key'));
    assert.equal(env.LITELLM_API_KEY, undefined);
    assert.equal(piProviderKeyEnv(gateway), 'SINK_PROVIDER_KEY_GW');
  });

  it('offers each provider as its own group in the picker, by Pi’s own provider/model names', () => {
    const pi = { getLiteLLM: () => runtime([gateway, box, cloud]), cachedModels: [] };
    const models = createPiModels(pi as unknown as PiRuntime);
    const options = models.mergeModels(runtime([gateway, box, cloud]));
    const pick = (id: string) => options.find((o) => o.id === id);
    assert.equal(pick('mac-oai/qwen'), undefined, 'no plain LiteLLM names any more (step 10b)');
    assert.equal(pick('sink-gw/mac-oai/qwen')?.group, 'LiteLLM · Your own server');
    assert.deepEqual(
      {
        group: pick('sink-box-1/org/qwen-32b')?.group,
        label: pick('sink-box-1/org/qwen-32b')?.label,
      },
      { group: 'Home box · Your own server', label: 'org/qwen-32b' },
    );
    assert.equal(pick('sink-cloud-2/gpt-x')?.description, 'Router is offline');
    assert.equal(pick('sink-box-1/llama')?.description, undefined);
    // A model name with slashes keeps them; the provider is the part before the first slash.
    assert.deepEqual(models.resolveProviderAndModelId('sink-box-1/org/qwen-32b'), {
      provider: 'sink-box-1',
      modelId: 'org/qwen-32b',
    });
    // A plain name was LiteLLM's own before step 10b: chosen again, never sent anywhere.
    assert.throws(() => models.resolveProviderAndModelId('mac-oai/qwen'), /Choose another model/);
    assert.equal(models.getModelContextWindow('sink-box-1/org/qwen-32b'), 32768);
  });

  it('builds the harness providers from the latest checks and tells the harnesses once per change', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-harness-providers-'));
    const saved: Provider[] = [
      {
        id: 'box-1',
        name: 'Home box',
        type: 'own',
        formats: ['openai', 'anthropic'],
        address: 'http://10.0.0.5:8000',
        localModels: true,
      },
      {
        id: 'stats',
        name: 'Stats only',
        type: 'own',
        formats: [],
        address: 'http://10.0.0.6',
        localModels: true,
      },
    ];
    let listed = ['a', 'b'];
    const check: typeof checkProviderListed = async (provider) => ({
      check: {
        providerId: provider.id,
        status: 'online',
        answers: [],
        models: listed.map((id) => ({ id, format: 'openai' as const })),
        checkedAt: new Date().toISOString(),
      } satisfies ProviderCheck,
      listed: byFormat(listed.map((id) => ({ id, format: 'openai' as const }))),
    });
    const service = new ProviderModels({
      dataDir: dir,
      providers: () => saved,
      keyFor: (p) => (p.id === 'box-1' ? 'k' : null),
      check,
    });
    let told = 0;
    service.onHarnessChange(() => (told += 1));
    await service.check(saved[0]);
    assert.equal(told, 1);
    await service.check(saved[0]);
    assert.equal(told, 1, 'the same list again tells nobody');
    listed = ['a', 'b', 'c'];
    await service.check(saved[0]);
    assert.equal(told, 2);
    const [only, ...rest] = service.harnessProviders();
    assert.equal(rest.length, 0, 'a provider with no harness format is left out');
    assert.equal(only.key, 'k');
    assert.deepEqual(
      only.models.openai?.map((m) => m.name),
      ['a', 'b', 'c'],
    );
    assert.deepEqual(only.models.anthropic, []);
  });
});
