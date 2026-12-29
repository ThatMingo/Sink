import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { HarnessModelOption } from '@sink/shared';
import { chosenModel } from '../src/components/settings/model-entries';
import { modelWords } from '../src/lib/model-names';

// After an update the owner's role mappings showed "sink-9d6a48a6-…/qwen · not offered now" (2026-12-25): a model is
// always named by its own name and its provider's, never by Sink's internal one.

const providers = [{ id: '9d6a48a6-f066', name: 'PC Strata' }];
const id = 'sink-9d6a48a6-f066/org/qwen3.8';
const offered = [
  { id, label: 'org/qwen3.8', group: 'PC Strata · Own server' },
] as HarnessModelOption[];

describe('a model in words', () => {
  it('names the model and its provider, whether it is offered or not', () => {
    assert.equal(modelWords(id, providers), 'org/qwen3.8 · PC Strata');
    assert.equal(modelWords('sink-signin/opus', providers), 'opus · own sign-in');
    assert.equal(modelWords('sink-gone/qwen', providers), 'qwen');
    assert.equal(modelWords('old/plain-name', providers), 'old/plain-name');
  });

  it("the chosen model of a picker: its name first, and apart from it why it can't be used", () => {
    const chosen = (models: HarnessModelOption[], model: string) =>
      chosenModel(models, model, 'None', providers);
    assert.deepEqual(chosen(offered, ''), { label: 'None' });
    assert.deepEqual(chosen(offered, id), { label: 'org/qwen3.8 · PC Strata · Own server' });
    assert.deepEqual(chosen([], id), {
      label: 'org/qwen3.8 · PC Strata',
      note: 'not offered now',
    });
    assert.deepEqual(chosen([], 'sink-signin/opus'), {
      label: 'opus · own sign-in',
      note: 'not offered now',
    });
    assert.deepEqual(chosen([], 'sink-gone/qwen'), { label: 'qwen', note: 'provider removed' });
  });
});
