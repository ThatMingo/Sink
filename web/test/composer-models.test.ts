import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type HarnessModelOption, modelEffortLevels, sentEffort, shownEffort } from '@sink/shared';
import { composerModels, findModels, groupModels } from '../src/lib/composer-models';

// Going public, step 7b (PROVIDERS.md "Harnesses and providers"): a harness that uses one provider per chat says,
// before a model of another provider is chosen, that the chat continues under that provider.

const reported: HarnessModelOption[] = [
  { id: 'sink-lite/qwen', label: 'qwen', group: 'LiteLLM · Your own server' },
  { id: 'sink-a/org/m1', label: 'org/m1', group: 'Box A · Your own server' },
  {
    id: 'sink-a/m2',
    label: 'm2',
    group: 'Box A · Your own server',
    description: 'Box A is offline',
  },
  { id: 'sink-b/m3', label: 'm3', group: 'Router · Cloud' },
];
const note = (models: HarnessModelOption[], id: string) =>
  models.find((m) => m.id === id)?.description;

describe('step 7b: models of another provider in a chat', () => {
  it('Codex (one provider per chat): other providers say the chat continues under them', () => {
    const models = composerModels('codex', reported, 'sink-a/org/m1');
    assert.equal(note(models, 'sink-a/org/m1'), undefined);
    assert.equal(note(models, 'sink-a/m2'), 'Box A is offline');
    assert.equal(note(models, 'sink-b/m3'), 'Continues this chat under Router');
    assert.equal(note(models, 'sink-lite/qwen'), 'Continues this chat under LiteLLM');
  });

  it('says nothing before the chat starts, or for Pi (many providers per chat)', () => {
    assert.equal(note(composerModels('codex', reported, null), 'sink-b/m3'), undefined);
    assert.equal(note(composerModels('pi', reported, 'sink-a/org/m1'), 'sink-b/m3'), undefined);
  });

  it('groups the list by provider, in order', () => {
    assert.deepEqual(
      groupModels(reported).map((g) => [g.label, g.items.length]),
      [
        ['LiteLLM · Your own server', 1],
        ['Box A · Your own server', 2],
        ['Router · Cloud', 1],
      ],
    );
  });
});

// Local-model recovery, plan PR 1, item #19: the level the effort picker shows is the level the turn sends, never one
// saved for another model that this model doesn't offer.
describe('the effort level shown is the level sent', () => {
  const levels = [{ id: 'low' }, { id: 'medium' }, { id: 'high' }];

  it("keeps the chat's level when this model offers it", () => {
    assert.equal(shownEffort(levels, ['low', 'medium']), 'low');
    assert.equal(shownEffort(levels, ['high', 'medium']), 'high');
  });

  it("falls back to this model's default for a level it doesn't offer", () => {
    assert.equal(shownEffort(levels, ['max', 'medium']), 'medium');
    assert.equal(shownEffort(levels, [null, undefined, 'medium']), 'medium');
  });

  it("takes the model's first level when nothing fits, and nothing when it has no levels", () => {
    assert.equal(shownEffort(levels, ['max', 'xhigh']), 'low');
    assert.equal(shownEffort([], ['low', 'medium']), '');
  });
});

// GPT review of the recovery, 1, and its re-check, A: a level is sent as shown, and a saved level that can't be shown is
// sent as it is, never cleared.
describe('the level sent', () => {
  const levels = [{ id: 'low' }, { id: 'medium' }];
  const pending = { supportsEffort: false, effortLevels: [] };
  const sent = (model: Parameters<typeof modelEffortLevels>[0], saved: string | null) => {
    const offered = modelEffortLevels(model, levels, saved);
    return sentEffort(offered, shownEffort(offered, [saved, 'medium']), saved);
  };

  it('is the level shown when the model has levels', () => {
    assert.equal(sent({ supportsEffort: true, effortLevels: levels }, 'low'), 'low');
    assert.equal(sent({ supportsEffort: true, effortLevels: levels }, 'high'), 'medium');
  });

  it("is the chat's saved level while the model's levels are not reported yet", () => {
    assert.equal(sent(pending, 'low'), 'low');
    assert.equal(sent(pending, null), undefined);
  });

  it("is the chat's saved level while the model is not listed yet, also one the harness's own list lacks", () => {
    assert.equal(sent(null, 'low'), 'low');
    assert.equal(sent(null, 'max'), 'max');
    assert.deepEqual(modelEffortLevels(null, levels, 'max'), [], 'and no other level shows');
    assert.deepEqual(modelEffortLevels(null, levels, null), levels);
    assert.equal(sentEffort([], '', 'high'), 'high', 'nothing known of the harness yet');
  });
});

describe('the search in the model list', () => {
  const ids = (query: string) => findModels(reported, query).map((m) => m.id);

  it("finds every typed word, in the name or the provider's, in any order", () => {
    assert.deepEqual(ids('M1 box'), ['sink-a/org/m1']);
    assert.deepEqual(ids('router'), ['sink-b/m3']);
    assert.deepEqual(ids('box a'), ['sink-a/org/m1', 'sink-a/m2']);
    assert.deepEqual(ids('nothing'), []);
    assert.equal(ids('  ').length, reported.length);
  });
});
