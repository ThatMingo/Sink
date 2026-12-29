// The model a new chat and a helper chat start with when nobody chose one (owner's first real test of "any agent asks
// any agent", 2026-12-23): Codex was signed in with ChatGPT, but its helper chat started on the first model of the
// owner's own server, one that couldn't even load. The harness's own sign-in goes first.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { newChatModel } from '@sink/shared';
import { createClaudeModels } from '../src/connectors/claude/models.js';
import type { ClaudeRuntime } from '../src/connectors/claude/runtime.js';
import { createCodexCapabilities } from '../src/connectors/codex/capabilities.js';
import type { CodexRuntime } from '../src/connectors/codex/runtime.js';
import type { LiteLLMRuntimeConfig } from '../src/connectors/types.js';
import { FAKE_CLAUDE_OWN_MODELS, FAKE_CODEX_OWN_MODELS } from './fake-sign-in.js';
import {
  createTestWorkspace,
  defaultLiteLLMRuntime,
  testProvider,
  useTestProviders,
} from './test-helpers.js';

const runtime = (extra: Partial<LiteLLMRuntimeConfig> = {}) =>
  defaultLiteLLMRuntime({ providers: [testProvider()], ...extra });

/** Codex's own models in the order of its list, which is not the order of its priorities (seen in Codex 0.180.0). */
const codex = createCodexCapabilities({
  cachedSkills: [],
  nativeModels: [
    { ...FAKE_CODEX_OWN_MODELS[0], slug: 'gpt-old', priority: 9 },
    { ...FAKE_CODEX_OWN_MODELS[0], slug: 'gpt-best', priority: 1 },
    { ...FAKE_CODEX_OWN_MODELS[1], priority: 0 },
    { ...FAKE_CODEX_OWN_MODELS[0], slug: 'gpt-small', priority: 3 },
  ],
} as unknown as CodexRuntime);

const claude = createClaudeModels({
  signInModels: FAKE_CLAUDE_OWN_MODELS,
  cachedSlashCommands: [],
  capabilitiesUpdatedAt: null,
  providerModelEfforts: new Map(),
  effortAsks: new Map(),
} as unknown as ClaudeRuntime);

/** The providers as Settings has them; no chat yet. */
const from = (config: LiteLLMRuntimeConfig) => ({ providers: config.providers ?? [], chats: [] });

/** What the Composer and a helper chat take, and what a turn without a model runs on: always the same. */
function codexStart(config: LiteLLMRuntimeConfig): string | null {
  const caps = codex.buildCapabilitiesSnapshot(config);
  const start = newChatModel(
    'codex',
    caps.models,
    caps.defaultModel,
    {
      defaultCodexModel: config.defaultCodexModel,
    },
    from(config),
  );
  assert.equal(codex.resolveDefaultCodexModel(config), start || null);
  return start || null;
}

function claudeStart(config: LiteLLMRuntimeConfig): string | null {
  const caps = claude.buildCapabilitiesCache(config);
  const start = newChatModel('claude', caps.models, caps.defaultModel, {}, from(config));
  assert.equal(claude.resolveDefaultClaudeModel(config), start || null);
  return start || null;
}

describe('the model a chat starts with when none was chosen', () => {
  it("Codex: its own sign-in's best model before a provider's first", () => {
    assert.equal(codexStart(runtime({ signIns: ['codex'] })), 'sink-signin/gpt-best');
    assert.deepEqual(
      codex
        .buildCapabilitiesSnapshot(runtime({ signIns: ['codex'] }))
        .models.map((m) => m.id)
        .slice(1),
      ['sink-signin/gpt-best', 'sink-signin/gpt-small', 'sink-signin/gpt-old'],
      "listed as Codex's own picker does",
    );
  });

  it("Claude Code: its own sign-in's default before a provider's first", () => {
    assert.equal(claudeStart(runtime({ signIns: ['claude'] })), 'sink-signin/default');
  });

  it("without a sign-in in use, a provider's first model, as before", () => {
    assert.equal(codexStart(runtime()), 'sink-box-1/qwen');
    assert.equal(claudeStart(runtime()), 'sink-box-1/qwen');
    assert.equal(codexStart(runtime({ signIns: ['claude'] })), 'sink-box-1/qwen');
    assert.equal(claudeStart(runtime({ signIns: ['codex'] })), 'sink-box-1/qwen');
    assert.equal(codexStart(defaultLiteLLMRuntime()), null);
    assert.equal(claudeStart(defaultLiteLLMRuntime()), null);
  });

  it('a cloud provider with several models: none, the owner chooses (owner, 2026-12-27)', () => {
    const one = testProvider();
    const list = (one.models.openai ?? []).slice(0, 1);
    const cloud = (more: { name: string }[]) =>
      runtime({
        providers: [
          {
            ...one,
            type: 'cloud',
            models: { openai: [...list, ...more], anthropic: [...list, ...more] },
          },
        ],
      });
    assert.equal(codexStart(cloud([{ name: 'dear' }])), null);
    assert.equal(claudeStart(cloud([{ name: 'dear' }])), null);
    assert.equal(codexStart(cloud([])), 'sink-box-1/qwen', 'its only one is no chance pick');
  });

  it("the default Codex model saved in Settings goes first, a provider's or the sign-in's", () => {
    const on = (defaultCodexModel: string) => runtime({ signIns: ['codex'], defaultCodexModel });
    assert.equal(codexStart(on('sink-box-1/qwen')), 'sink-box-1/qwen');
    assert.equal(codexStart(on('sink-signin/gpt-small')), 'sink-signin/gpt-small');
    assert.equal(codexStart(on('sink-signin/gone')), 'sink-signin/gpt-best');
    assert.equal(
      codexStart(runtime({ defaultCodexModel: 'sink-signin/gpt-small' })),
      'sink-box-1/qwen',
      'not while the sign-in is off',
    );
  });

  it('a saved sign-in default reaches Codex, only while its sign-in is in use', () => {
    const ws = createTestWorkspace();
    try {
      useTestProviders(ws);
      ws.store.updateSettings({ litellm: { defaultCodexModel: 'sink-signin/gpt-small' } });
      assert.equal(ws.litellm.getRuntimeConfig().defaultCodexModel, undefined);
      ws.litellm.useSignIns(() => ['codex']);
      assert.equal(ws.litellm.getRuntimeConfig().defaultCodexModel, 'sink-signin/gpt-small');
    } finally {
      ws.cleanup();
    }
  });
});
