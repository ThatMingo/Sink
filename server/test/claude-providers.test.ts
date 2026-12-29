import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildClaudeSubprocessEnv, createClaudeConnector } from '../src/connectors/claude.js';
import { claudeModelRoute } from '../src/connectors/claude/models.js';
import type { HarnessProvider, LiteLLMRuntimeConfig } from '../src/connectors/types.js';
import { createTestWorkspace, defaultLiteLLMRuntime } from './test-helpers.js';

// Going public, step 8 (PROVIDERS.md "Harnesses and providers"): Claude Code uses each Anthropic-format provider in
// Settings → Providers, one provider per chat, with the Local models setting per provider. Real Claude Code 2.1.341
// was checked through Sink's connector with two stand-in servers: one chat moved from one provider to the other, the
// second got the whole history, each its own key as `x-api-key` and the model's own name. Since M3 the key is added by
// Sink's model gateway (claude-gateway.test.ts).

const own: HarnessProvider = {
  id: 'box-1',
  name: 'Home box',
  type: 'own',
  address: 'http://10.0.0.5:8000/v1',
  key: 'box-key',
  localModels: true,
  offline: false,
  answered: true,
  responsesApi: null,
  models: { anthropic: [{ name: 'qwen', contextWindow: 65536, maxOutputTokens: 8192 }] },
};
const cloud: HarnessProvider = {
  ...own,
  id: 'cloud-2',
  name: 'Anthropic',
  type: 'cloud',
  address: 'https://api.anthropic.com',
  key: 'cloud-key',
  localModels: false,
  offline: true,
  answered: false,
  models: { anthropic: [{ name: 'claude-x' }] },
};
const openaiOnly: HarnessProvider = { ...own, id: 'oai-3', models: { openai: [{ name: 'gpt' }] } };

function runtime(providers: HarnessProvider[]): LiteLLMRuntimeConfig {
  return defaultLiteLLMRuntime({ providers });
}

describe("step 8: Claude Code's providers", () => {
  it('finds the provider of a chat model, or says it is gone', () => {
    const r = runtime([own, cloud]);
    // A plain name from before step 10 is refused; without a model it says that none is chosen, or that there are none yet.
    assert.throws(() => claudeModelRoute('mac/qwen', r), /was chosen before LiteLLM became one/);
    assert.throws(() => claudeModelRoute(null, r), /No model is chosen for this chat/);
    assert.throws(() => claudeModelRoute(null, runtime([])), /has no models to run on yet/);
    const route = claudeModelRoute('sink-box-1/qwen', r) as {
      provider: HarnessProvider;
      model: string;
    };
    assert.equal(route.provider.id, 'box-1');
    assert.equal(route.model, 'qwen');
    assert.throws(
      () => claudeModelRoute('sink-gone/qwen', r),
      /no longer in Settings → Providers\. Choose another model for this chat\./,
    );
  });

  it('gives local-model settings only when Local models is On, and never a key', () => {
    const local = buildClaudeSubprocessEnv({
      sourceEnv: { ANTHROPIC_API_KEY: 'from-sink-env', ANTHROPIC_AUTH_TOKEN: 'x' },
      baseUrl: 'http://127.0.0.1:4100/anthropic',
      localModels: true,
    });
    assert.equal(local.ANTHROPIC_API_KEY, undefined);
    assert.equal(local.ANTHROPIC_AUTH_TOKEN, undefined);
    assert.equal(local.CLAUDE_CODE_DISABLE_1M_CONTEXT, '1');
    assert.equal(local.CLAUDE_CODE_AUTO_MODE_SERVER, '0');
    assert.equal(local.CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS, '1');
    const remote = buildClaudeSubprocessEnv({
      sourceEnv: {},
      baseUrl: 'http://127.0.0.1:4100/anthropic',
      localModels: false,
    });
    for (const name of [
      'CLAUDE_CODE_DISABLE_1M_CONTEXT',
      'CLAUDE_CODE_AUTO_MODE_SERVER',
      'CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS',
    ]) {
      assert.equal(remote[name], undefined, name);
    }
  });

  it("lists each Anthropic-format provider's models as its own group", async () => {
    const ws = createTestWorkspace();
    try {
      const r = runtime([own, cloud, openaiOnly]);
      const connector = createClaudeConnector({
        dataDir: ws.dataDir,
        harnessesDir: ws.harnessesDir,
        litellm: () => r,
      });
      const caps = await connector.getCapabilities!(r);
      const fromProviders = caps.models.filter((m) => m.id.startsWith('sink-'));
      assert.deepEqual(
        fromProviders.map((m) => [m.id, m.label, m.group, m.description ?? null]),
        [
          ['sink-box-1/qwen', 'qwen', 'Home box · Your own server', null],
          ['sink-cloud-2/claude-x', 'claude-x', 'Anthropic · Cloud', 'Anthropic is offline'],
        ],
      );
      assert.equal(fromProviders[0].contextWindow, 65536);
    } finally {
      ws.cleanup();
    }
  });
});
