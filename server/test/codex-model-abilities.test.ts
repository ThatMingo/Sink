import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createCodexCapabilities } from '../src/connectors/codex/capabilities.js';
import type { CodexRuntime } from '../src/connectors/codex/runtime.js';
import { buildCodexModelCatalog } from '../src/connectors/codex-rpc.js';
import type { HarnessProvider } from '../src/connectors/types.js';
import { defaultLiteLLMRuntime } from './test-helpers.js';

// Local-model recovery, plan PR 4 (docs/WORK/local-models/RECOVERY-PLAN.md): what the user said in Settings → Models
// reaches Codex in its own model list (`supported_reasoning_levels`, `default_reasoning_level`, `input_modalities`;
// codex-rs protocol, openai_models.rs), and Sink's picker offers the same levels by Codex's names (Off is `none`). A
// model nobody set stays as before. Items #7 (Codex) and #11. Each test failed on master before this change.

const box = (
  models: NonNullable<HarnessProvider['models']['openai']>,
  id = 'box-1',
): HarnessProvider => ({
  id,
  name: `Box ${id}`,
  type: 'own',
  address: 'http://10.0.0.5:8000',
  key: 'k',
  localModels: true,
  offline: false,
  answered: true,
  responsesApi: true,
  models: { openai: models },
});

const entry = (providers: HarnessProvider[], slug: string) =>
  buildCodexModelCatalog(defaultLiteLLMRuntime({ providers }), 'native').catalog.models.find(
    (m) => m.slug === slug,
  )!;

describe('Codex gets what a model can do in its own model list', () => {
  it('a model nobody set is as before: no levels, no modalities (Codex reads that as text and pictures)', () => {
    const e = entry([box([{ name: 'qwen' }])], 'qwen');
    assert.deepEqual(e.supported_reasoning_levels, []);
    assert.equal(e.default_reasoning_level, undefined);
    assert.equal(e.input_modalities, undefined);
  });

  it('ticked levels by Codex names, Off as none, starting at Medium when ticked', () => {
    const e = entry(
      [box([{ name: 'qwen', thinks: true, thinkingLevels: ['off', 'low', 'medium', 'max'] }])],
      'qwen',
    );
    assert.deepEqual(
      e.supported_reasoning_levels.map((l) => l.effort),
      ['none', 'low', 'medium', 'max'],
    );
    assert.equal(e.default_reasoning_level, 'medium');
    assert.equal(e.supported_reasoning_levels[0].description, 'Off');
  });

  it("Thinks without ticks gives Codex's usual Low to High; Thinks No gives none", () => {
    assert.deepEqual(
      entry([box([{ name: 'q', thinks: true }])], 'q').supported_reasoning_levels.map(
        (l) => l.effort,
      ),
      ['low', 'medium', 'high'],
    );
    assert.deepEqual(
      entry([box([{ name: 'q', thinks: false, thinkingLevels: ['low'] }])], 'q')
        .supported_reasoning_levels,
      [],
    );
  });

  it('Sees images Yes and No set the modalities', () => {
    assert.deepEqual(entry([box([{ name: 'q', seesImages: true }])], 'q').input_modalities, [
      'text',
      'image',
    ]);
    assert.deepEqual(entry([box([{ name: 'q', seesImages: false }])], 'q').input_modalities, [
      'text',
    ]);
  });

  it('one entry per name: the first provider that says something is used', () => {
    const e = entry(
      [
        box([{ name: 'q' }], 'a'),
        box([{ name: 'q', thinks: true, thinkingLevels: ['high'] }], 'b'),
        box([{ name: 'q', thinks: true, thinkingLevels: ['low'] }], 'c'),
      ],
      'q',
    );
    assert.deepEqual(
      e.supported_reasoning_levels.map((l) => l.effort),
      ['high'],
    );
  });

  it('the provider of the chosen model wins for its name, also when it is Not set (GPT review of the recovery, 2)', () => {
    const providers = [
      box([{ name: 'q', seesImages: false }], 'a'),
      box(
        [{ name: 'q', seesImages: true, thinks: true, thinkingLevels: ['off', 'low', 'high'] }],
        'b',
      ),
      box([{ name: 'q' }], 'c'),
    ];
    const chosen = (model: string) =>
      buildCodexModelCatalog(
        defaultLiteLLMRuntime({ providers }),
        'native',
        [model],
        [],
        model,
      ).catalog.models.find((m) => m.slug === 'q')!;
    const b = chosen('sink-b/q');
    assert.deepEqual(b.input_modalities, ['text', 'image']);
    assert.deepEqual(
      b.supported_reasoning_levels.map((l) => l.effort),
      ['none', 'low', 'high'],
    );
    const c = chosen('sink-c/q');
    assert.equal(c.input_modalities, undefined);
    assert.deepEqual(c.supported_reasoning_levels, []);
    assert.deepEqual(chosen('sink-a/q').input_modalities, ['text']);
  });

  it("the picker offers the same levels by Codex's names", () => {
    const codex = {
      cachedCodexModels: [],
      cachedSkills: [],
      sandboxStarts: null,
    } as unknown as CodexRuntime;
    const caps = createCodexCapabilities(codex).buildCapabilitiesSnapshot(
      defaultLiteLLMRuntime({
        providers: [
          box([
            { name: 'ticked', thinks: true, thinkingLevels: ['off', 'high'] },
            { name: 'unset' },
          ]),
        ],
      }),
    );
    const of = (name: string) => caps.models.find((m) => m.id === `sink-box-1/${name}`)!;
    assert.deepEqual(
      of('ticked').effortLevels!.map((l) => [l.id, l.label]),
      [
        ['none', 'Off'],
        ['high', 'High'],
      ],
    );
    assert.equal(of('ticked').defaultEffort, 'none');
    assert.equal(of('unset').supportsEffort, false);
  });
});
