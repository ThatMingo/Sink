import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createClaudeConnector } from '../src/connectors/claude.js';
import { createCodexConnector } from '../src/connectors/codex.js';
import { createPiConnector } from '../src/connectors/pi.js';
import type { HarnessConnector, HarnessProvider } from '../src/connectors/types.js';
import {
  fakeClaudeSdkEntry,
  withEnv,
  writeFakeClaudeSdk,
  writeFakeCodex,
  writeFakePi,
} from './fake-harnesses.js';
import {
  createTestWorkspace,
  defaultLiteLLMRuntime,
  testProvider,
  type TestWorkspace,
} from './test-helpers.js';

// The live test of the local-model recovery on the owner's Mac, test 8: with the only server away, Pi said "No models
// yet" and its model picker was off, though Sink still had the server's last list. PROVIDERS.md "Models": a provider
// that isn't reachable keeps its last list, shown as offline. Codex and Claude Code only passed because their own
// sign-ins were on; here every harness has the one provider and nothing else.

const HARNESSES: Record<string, (ws: TestWorkspace) => HarnessConnector> = {
  Pi: (ws) => createPiConnector(optionsFor(ws)),
  Codex: (ws) => createCodexConnector(optionsFor(ws)),
  'Claude Code': (ws) =>
    createClaudeConnector({
      ...optionsFor(ws),
      sdkEntryForTests: fakeClaudeSdkEntry(ws),
    } as Parameters<typeof createClaudeConnector>[0]),
};

const optionsFor = (ws: TestWorkspace) => ({
  dataDir: ws.dataDir,
  harnessesDir: ws.harnessesDir,
  litellm: () => defaultLiteLLMRuntime(),
});

/** What the harness's card and picker say with this one provider and no sign-in of its own. */
async function withOnly(name: string, provider: Partial<HarnessProvider>) {
  const ws = createTestWorkspace();
  try {
    const bin = path.join(ws.harnessesDir, 'node_modules', '.bin');
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\necho "2.1.0 (Claude Code)"\n', {
      mode: 0o755,
    });
    writeFakeClaudeSdk(ws);
    const env = { SINK_PI_BIN: writeFakePi(ws).bin, CODEX_BIN: writeFakeCodex(ws).bin };
    return await withEnv(env, async () => {
      const harness = HARNESSES[name](ws);
      const runtime = defaultLiteLLMRuntime({ providers: [testProvider(provider)] });
      const card = await harness.checkHealth(runtime);
      const caps = await harness.getCapabilities(runtime);
      await harness.closeAllProcesses?.();
      return {
        state: card.connectionState,
        models: caps.models.map((m) => [m.label, m.description]),
      };
    });
  } finally {
    ws.cleanup();
  }
}

describe('a harness whose only server is away', () => {
  for (const name of Object.keys(HARNESSES)) {
    it(`${name} stays usable, with the last list shown as offline`, async () => {
      const r = await withOnly(name, { offline: true, answered: false });
      assert.deepEqual(r.models, [['qwen', 'Home box is offline']]);
      assert.equal(r.state, 'connected');
    });

    it(`${name} has nothing to run on when that server never listed a model, or refused the key`, async () => {
      const none = { openai: [], anthropic: [] };
      const away = await withOnly(name, { offline: true, answered: false, models: none });
      assert.equal(away.state, 'disconnected');
      const refused = await withOnly(name, { offline: false, answered: false });
      assert.equal(refused.state, 'disconnected');
    });
  }
});
