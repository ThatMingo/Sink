import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { claudeModelRoute } from '../src/connectors/claude/models.js';
import { codexModelRoute } from '../src/connectors/codex/connector.js';
import { providerName } from '../src/connectors/harness-providers.js';
import type { HarnessProvider } from '../src/connectors/types.js';
import { createTestWorkspace } from './test-helpers.js';

// Going public, step 10b: the harnesses reach LiteLLM as one of Settings → Providers, never by its own road.

const gateway: HarnessProvider = {
  id: 'gw',
  name: 'LiteLLM',
  type: 'own',
  address: 'http://litellm:4000',
  key: 'litellm-key',
  localModels: true,
  offline: false,
  answered: true,
  responsesApi: null,
  models: { openai: [{ name: 'mac-oai/qwen' }], anthropic: [{ name: 'mac/qwen' }] },
};

describe('step 10b: LiteLLM is one of the providers', () => {
  it('gives the harnesses LiteLLM only as a provider, named like every provider', () => {
    const ws = createTestWorkspace();
    try {
      ws.litellm.useHarnessProviders(() => [gateway]);
      const runtime = ws.litellm.getRuntimeConfig();
      // Nothing of LiteLLM's own road (step 10c): only the providers (and Claude Code's one role list, M3).
      assert.deepEqual(Object.keys(runtime).sort(), [
        'claudeRoles',
        'defaultCodexModel',
        'defaultPiModel',
        'gateway',
        'providers',
        'signIns',
      ]);
      assert.equal(providerName(gateway), 'sink-gw');
      assert.deepEqual(codexModelRoute(runtime, 'sink-gw/mac-oai/qwen'), {
        provider: 'sink-gw',
        model: 'mac-oai/qwen',
      });
      assert.equal(claudeModelRoute('sink-gw/mac/qwen', runtime)?.model, 'mac/qwen');
    } finally {
      ws.cleanup();
    }
  });

  it("a chat's plain model name from before is chosen again, never sent anywhere", () => {
    const ws = createTestWorkspace();
    try {
      ws.litellm.useHarnessProviders(() => [gateway]);
      const runtime = ws.litellm.getRuntimeConfig();
      assert.throws(() => codexModelRoute(runtime, 'mac-oai/qwen'), /Choose another model/);
      assert.throws(() => claudeModelRoute('mac/qwen', runtime), /Choose another model/);
      // No model at all says that none is chosen, or that there are none yet (the chat's default comes before this, from the providers).
      assert.throws(() => codexModelRoute(runtime, null), /No model is chosen/);
      assert.throws(() => claudeModelRoute(null, runtime), /No model is chosen/);
      const none = { ...runtime, providers: [] };
      assert.throws(() => codexModelRoute(none, null), /has no models to run on yet/);
      assert.throws(() => claudeModelRoute(null, none), /has no models to run on yet/);
    } finally {
      ws.cleanup();
    }
  });
});
