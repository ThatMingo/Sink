import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildDshOverlay, dshAbilities } from '../src/connectors/dsh.js';
import type { HarnessProvider } from '../src/connectors/types.js';
import { defaultLiteLLMRuntime } from './test-helpers.js';

// Local-model recovery, plan PR 5 (docs/WORK/local-models/RECOVERY-PLAN.md): what the user said in Settings → Models
// reaches dsh in its own model fields for pi-ai providers (dsh's providers guide: `input` and `reasoningEfforts`, each
// offered level with the value sent). A model nobody set stays as before. Item #25. Each test failed on master before
// this change.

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

describe('dsh gets what a model can do in its own fields', () => {
  it('a model nobody set says nothing', () => {
    assert.deepEqual(dshAbilities({}, 'openai-completions'), {});
  });

  it('ticked levels, each sent under its own name, Off sent as none', () => {
    assert.deepEqual(
      dshAbilities({ thinks: true, thinkingLevels: ['off', 'low', 'max'] }, 'openai-completions'),
      { reasoningEfforts: { off: 'none', low: 'low', max: 'max' } },
    );
  });

  it("Thinks with none ticked: dsh's own Low to High; Thinks No: false; only Off: no levels", () => {
    assert.deepEqual(dshAbilities({ thinks: true }, 'openai-completions'), {
      reasoningEfforts: { low: 'low', medium: 'medium', high: 'high' },
    });
    assert.deepEqual(dshAbilities({ thinks: false }, 'openai-completions'), {
      reasoningEfforts: false,
    });
    assert.deepEqual(
      dshAbilities({ thinks: true, thinkingLevels: ['off'] }, 'openai-completions'),
      {},
    );
  });

  it("Google's protocol takes no Off and no Max", () => {
    assert.deepEqual(
      dshAbilities(
        { thinks: true, thinkingLevels: ['off', 'high', 'max'] },
        'google-generative-ai',
      ),
      { reasoningEfforts: { high: 'high' } },
    );
  });

  it('Sees images Yes and No set the input types', () => {
    assert.deepEqual(dshAbilities({ seesImages: true }, 'openai-completions'), {
      input: ['text', 'image'],
    });
    assert.deepEqual(dshAbilities({ seesImages: false }, 'openai-completions'), {
      input: ['text'],
    });
  });

  it("dsh's overlay carries them per model", () => {
    const overlay = buildDshOverlay(
      defaultLiteLLMRuntime({
        providers: [
          box([
            { name: 'qwen', thinks: true, thinkingLevels: ['low', 'high'], seesImages: true },
            { name: 'plain' },
          ]),
        ],
      }),
      'http://127.0.0.1:1',
    );
    const [{ config }] = JSON.parse(overlay!) as Array<{
      config: { providers: Record<string, { models: Array<Record<string, unknown>> }> };
    }>;
    const [qwen, plain] = config.providers['sink-box-1'].models;
    assert.deepEqual(qwen, {
      id: 'qwen',
      reasoningEfforts: { low: 'low', high: 'high' },
      input: ['text', 'image'],
    });
    assert.deepEqual(plain, { id: 'plain' });
  });
});
