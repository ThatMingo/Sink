import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createClaudeConnector } from '../src/connectors/claude.js';
import { createCodexConnector } from '../src/connectors/codex.js';
import { createPiConnector } from '../src/connectors/pi.js';
import { buildDshOverlay } from '../src/connectors/dsh.js';
import { checkProvider, type ProviderFetch } from '../src/provider-checks.js';
import { writePiProvidersFile } from '../src/connectors/pi-models-config.js';
import type { HarnessProvider } from '../src/connectors/types.js';
import {
  fakeClaudeSdkEntry,
  withEnv,
  writeFakeClaudeSdk,
  writeFakeCodex,
  writeFakePi,
} from './fake-harnesses.js';
import { createTestWorkspace, defaultLiteLLMRuntime } from './test-helpers.js';

// The owner's real-account test on a Mac (2026-12-14, /mnt/project-files/public-plan/mac-test/REPORT.md). Each test
// failed on master dfbe546 before its fix.

const google: HarnessProvider = {
  id: 'google',
  name: 'Google',
  type: 'cloud',
  address: 'https://generativelanguage.googleapis.com/v1beta/openai',
  key: 'google-key',
  localModels: false,
  offline: false,
  answered: true,
  responsesApi: null,
  models: { openai: [{ name: 'models/gemini-x' }] },
};

describe('Mac test: the "store" field (Google refused it)', () => {
  // pi-ai sends `store: false` unless the provider's name or address is on its own list of hosts that refuse it, and
  // Google's address is not on that list. `store: false` is OpenAI's default, so leaving it out changes nothing for a
  // server that knows the field, and a server that doesn't know it (Google) no longer refuses the chat.
  it('tells Pi never to send it, for every provider Sink writes', async () => {
    const runtime = defaultLiteLLMRuntime({ providers: [google] });
    const doc = JSON.parse(
      fs.readFileSync(
        await writePiProvidersFile(fs.mkdtempSync(path.join(os.tmpdir(), 'sink-data-')), runtime),
        'utf8',
      ),
    ) as {
      providers: Record<string, { compat?: Record<string, unknown> }>;
    };
    assert.deepEqual(doc.providers['sink-google'].compat, { supportsStore: false });
  });

  it('tells dsh the same (it uses the same pi-ai)', () => {
    const overlay = buildDshOverlay(
      defaultLiteLLMRuntime({ providers: [google] }),
      'http://127.0.0.1:1',
    );
    const [entry] = JSON.parse(overlay ?? '[]') as Array<{
      config: { providers: Record<string, { compat?: Record<string, unknown> }> };
    }>;
    assert.deepEqual(entry.config.providers['sink-google'].compat, { supportsStore: false });
  });
});

describe('Mac test: after a Claude Code logout the card spoke of LiteLLM, which was never set up', () => {
  // No LiteLLM address, no working provider and no own sign-in: each harness's check asked LiteLLM, and said
  // "Gateway unreachable" / "LiteLLM base URL is not configured". Now every harness says what it can run on.
  const nothing = { providers: [] };

  it('Claude Code', async () => {
    const ws = createTestWorkspace();
    try {
      const bin = path.join(ws.harnessesDir, 'node_modules', '.bin');
      fs.mkdirSync(bin, { recursive: true });
      fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\necho "2.1.0 (Claude Code)"\n', {
        mode: 0o755,
      });
      writeFakeClaudeSdk(ws);
      const claude = createClaudeConnector({
        dataDir: ws.dataDir,
        harnessesDir: ws.harnessesDir,
        litellm: () => defaultLiteLLMRuntime(nothing),
        sdkEntryForTests: fakeClaudeSdkEntry(ws),
      } as Parameters<typeof createClaudeConnector>[0]);
      const card = await claude.checkHealth(defaultLiteLLMRuntime(nothing));
      assert.equal(card.connectionState, 'disconnected');
      assert.equal(card.statusLabel, 'No models yet');
      assert.equal(
        card.disconnectReason,
        'Claude Code has no models to run on yet. Add a provider with Anthropic-format models in Settings → Providers, or sign in with its own account.',
      );
    } finally {
      ws.cleanup();
    }
  });

  it('Codex', async () => {
    const ws = createTestWorkspace();
    try {
      const { bin } = writeFakeCodex(ws);
      await withEnv({ CODEX_BIN: bin }, async () => {
        const codex = createCodexConnector({
          dataDir: ws.dataDir,
          harnessesDir: ws.harnessesDir,
          litellm: () => defaultLiteLLMRuntime(nothing),
        });
        const card = await codex.checkHealth(defaultLiteLLMRuntime(nothing));
        assert.equal(card.statusLabel, 'No models yet');
        assert.equal(
          card.disconnectReason,
          'Codex has no models to run on yet. Add a provider with OpenAI-format models in Settings → Providers, or sign in with its own account.',
        );
      });
    } finally {
      ws.cleanup();
    }
  });

  it('Pi (no sign-in of its own)', async () => {
    const ws = createTestWorkspace();
    try {
      const fake = writeFakePi(ws);
      await withEnv({ SINK_PI_BIN: fake.bin }, async () => {
        const pi = createPiConnector({
          dataDir: ws.dataDir,
          harnessesDir: ws.harnessesDir,
          litellm: () => defaultLiteLLMRuntime(nothing),
        });
        const card = await pi.checkHealth(defaultLiteLLMRuntime(nothing));
        assert.equal(card.statusLabel, 'No models yet');
        assert.equal(
          card.disconnectReason,
          'Pi has no models to run on yet. Add a provider with OpenAI or Google-format models in Settings → Providers.',
        );
        await pi.closeAllProcesses();
      });
    } finally {
      ws.cleanup();
    }
  });
});

describe('Mac test: a wrong NVIDIA key showed Connected (the server lists its models without a key)', () => {
  // Owner's choice (2026-12-14): say plainly that the list doesn't test the key, and that the key is checked when a
  // chat starts. Same rule for every server; no chat request, no tokens.
  const cloud = {
    id: 'nv',
    name: 'NVIDIA',
    type: 'cloud' as const,
    address: 'https://models.example.test/v1',
    formats: ['openai' as const],
    localModels: false,
  };
  const serve = (open: boolean): ProviderFetch =>
    (async (url: string, init: { headers: Record<string, string> }) => {
      const withKey = Boolean(init.headers.authorization);
      if (!url.endsWith('/models')) return new Response('{}', { status: 404 });
      if (!withKey && !open) return new Response('{"error":"no key"}', { status: 401 });
      return new Response(JSON.stringify({ data: [{ id: 'glm' }] }), {
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as ProviderFetch;

  it('says the key is checked when a chat starts, when the list needs no key', async () => {
    const check = await checkProvider(cloud as never, 'wrong-key', { fetchImpl: serve(true) });
    assert.equal(check.status, 'connected');
    assert.equal(
      check.message,
      'This server lists its models without a key, so the list says nothing about the key. It is checked when a chat starts.',
    );
    assert.ok(check.answers.some((a) => a.what === 'Key' && a.result === 'not_reported'));
  });

  it('says nothing more when the list needs the key (the key was tested)', async () => {
    const check = await checkProvider(cloud as never, 'good-key', { fetchImpl: serve(false) });
    assert.equal(check.status, 'connected');
    assert.equal(check.message, undefined);
    assert.ok(!check.answers.some((a) => a.what === 'Key'));
  });

  it('asks nothing without a key when there is no key', async () => {
    const asked: boolean[] = [];
    const fetchImpl = (async (url: string, init: { headers: Record<string, string> }) => {
      asked.push(Boolean(init.headers.authorization));
      return serve(true)(url, init as never);
    }) as unknown as ProviderFetch;
    const check = await checkProvider(cloud as never, null, { fetchImpl });
    assert.equal(check.message, undefined);
    assert.equal(asked.filter((a) => !a).length, 2, 'the list and the Responses API, once each');
  });
});
