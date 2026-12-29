import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Provider, ProviderCheck } from '@sink/shared';
import {
  commitModelProblem,
  providerCommitModels,
  providerProblem,
} from '../src/lib/commit-message-models';

// Going public, step 7e (GIT.md "Actions"): the Git Module's Write message models from Settings → Providers.

const box: Provider = {
  id: 'box-1',
  name: 'Home box',
  type: 'own',
  formats: ['openai', 'anthropic'],
  address: 'http://box:8000',
  localModels: true,
};
const anth: Provider = { ...box, id: 'anth', name: 'Anth', formats: ['anthropic'] };
const gw: Provider = { ...box, id: 'gw', name: 'LiteLLM' };
const check = (providerId: string, status: ProviderCheck['status']): ProviderCheck => ({
  providerId,
  status,
  answers: [],
  checkedAt: '',
  models: [
    { id: 'org/qwen', format: 'openai' },
    { id: 'claude-x', format: 'anthropic' },
  ],
});

describe('step 7e: Write message models', () => {
  it("lists each OpenAI-compatible provider's OpenAI models, LiteLLM's as one of them (step 10b)", () => {
    const models = providerCommitModels(
      [gw, box, anth],
      [check('gw', 'online'), check('box-1', 'online'), check('anth', 'online')],
    );
    assert.deepEqual(
      models.map((m) => m.group),
      [gw.name, 'Home box'],
    );
    assert.ok(models.every((m) => m.id.startsWith('sink-')));
  });

  it('says why Write message is grayed out', () => {
    assert.equal(providerProblem('sink-box-1/org/qwen', [box], [check('box-1', 'online')]), null);
    assert.equal(
      providerProblem('sink-box-1/org/qwen', [box], [check('box-1', 'not_running')]),
      'Home box can’t be reached: Not running.',
    );
    assert.match(providerProblem('sink-gone/x', [box], null)!, /no longer in Settings/);
    // A plain name was LiteLLM's own before step 10b: chosen again from the LiteLLM provider's group.
    assert.match(commitModelProblem('mac-oai/qwen', [box], null)!, /Choose the model again/);
  });
});
