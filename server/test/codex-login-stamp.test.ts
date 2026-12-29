// GPT's third M3 re-check, High: a Codex program that was still starting when the login changed was put in the pool
// afterwards and served work on the new login. Starting and running programs now pass the same login check.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createCodexCapabilities } from '../src/connectors/codex/capabilities.js';
import { createCodexConnectorObject } from '../src/connectors/codex/connector.js';
import { createCodexNotifications } from '../src/connectors/codex/notifications.js';
import { createCodexProbes } from '../src/connectors/codex/probes.js';
import { createCodexProcesses } from '../src/connectors/codex/processes.js';
import { createCodexState, type CodexRuntime } from '../src/connectors/codex/runtime.js';
import { createCodexServerRequests } from '../src/connectors/codex/server-requests.js';
import { withEnv, writeFakeCodex } from './fake-harnesses.js';
import { createTestWorkspace, defaultLiteLLMRuntime, testProvider } from './test-helpers.js';

const RUNTIME = defaultLiteLLMRuntime({ providers: [testProvider()] });

describe('Codex: a program never serves a login it did not start on', () => {
  it("GPT's case: the login changes while Codex starts; the next work gets a program on the new login", async () => {
    const ws = createTestWorkspace();
    try {
      const fake = writeFakeCodex(ws, { initializeDelayMs: 500 });
      await withEnv({ CODEX_BIN: fake.bin }, async () => {
        const codex = createCodexState({
          dataDir: ws.dataDir,
          harnessesDir: ws.harnessesDir,
          litellm: () => RUNTIME,
        }) as CodexRuntime;
        Object.assign(codex, createCodexCapabilities(codex));
        Object.assign(codex, createCodexNotifications(codex));
        Object.assign(codex, createCodexServerRequests(codex));
        Object.assign(codex, createCodexProcesses(codex));
        Object.assign(codex, createCodexProbes(codex));
        const connector = createCodexConnectorObject(codex);
        try {
          const project = await ws.store.createNewProject('p');
          const starting = codex.getOrSpawnProcess(project.path, RUNTIME, ws.dataDir);
          // Once Codex was asked to start, the owner logs in again.
          const end = Date.now() + 5000;
          while (!fake.sent().some((m) => m.method === 'initialize')) {
            if (Date.now() > end) throw new Error('Codex never started');
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
          connector.retireProcesses!('login', 7);
          const first = await starting;
          assert.equal(first.signIn, codex.signIn, 'the work got a program on the new login');
          assert.equal(codex.signIn, 7, "the sign-in's own login number");
          const next = await codex.getOrSpawnProcess(project.path, RUNTIME, ws.dataDir);
          assert.equal(next, first);
          assert.equal(
            fake.sent().filter((m) => m.method === 'initialize').length,
            2,
            'the program on the old login was set aside and another started',
          );
          // A running program on an older login is not reused either.
          connector.retireProcesses!('login', 8);
          const third = await codex.getOrSpawnProcess(project.path, RUNTIME, ws.dataDir);
          assert.notEqual(third, first);
          assert.equal(third.signIn, codex.signIn);
        } finally {
          await connector.closeAllProcesses();
        }
      });
    } finally {
      ws.cleanup();
    }
  });
});
