// Bypass Permissions picked while Claude Code runs (found 2026-12-27). Claude Code refuses that switch unless it was
// started ready for it; the real one is tried in server/real-agents/agents.test.ts.
import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import { createClaudeConnector } from '../src/connectors/claude.js';
import { fakeClaudeSdkEntry, turnContext, writeFakeClaudeSdk } from './fake-harnesses.js';
import { createTestWorkspace, defaultLiteLLMRuntime, testProvider } from './test-helpers.js';

const bypass = { permissionMode: 'bypassPermissions' };
const ask = { permissionMode: 'default' };

async function withClaude(
  uid: number,
  run: (t: {
    claude: ReturnType<typeof createClaudeConnector>;
    send: (permissionModes: Record<string, string>) => Promise<void>;
    modes: () => unknown[];
    started: () => number;
  }) => Promise<void>,
): Promise<void> {
  const ws = createTestWorkspace();
  const fake = writeFakeClaudeSdk(ws);
  const litellm = defaultLiteLLMRuntime({ providers: [testProvider()] });
  const claude = createClaudeConnector({
    dataDir: ws.dataDir,
    harnessesDir: ws.harnessesDir,
    litellm: () => litellm,
    sdkEntryForTests: fakeClaudeSdkEntry(ws),
  } as Parameters<typeof createClaudeConnector>[0]);
  try {
    const project = await ws.store.createNewProject('bypass');
    mock.method(process, 'getuid', () => uid);
    await run({
      claude,
      send: (permissionModes) =>
        claude.sendTurn(
          turnContext(ws, project, { model: 'sink-box-1/qwen', litellm, permissionModes }),
        ),
      modes: () => fake.sent.map((s) => (s as { permissionMode?: string }).permissionMode),
      started: () => fake.started,
    });
  } finally {
    mock.restoreAll();
    await claude.closeAllProcesses();
    ws.cleanup();
  }
}

describe('Bypass Permissions while Claude Code runs', () => {
  afterEach(() => mock.restoreAll());

  it('can be picked and left again; the chat starts in its own mode', () =>
    withClaude(1000, async ({ claude, send, modes, started }) => {
      await send(ask);
      const programs = started();
      await claude.setPermissionModes!('sess', bypass);
      await send(bypass);
      await claude.setPermissionModes!('sess', ask);
      await send(ask);
      assert.deepEqual(modes(), ['default', 'bypassPermissions', 'default']);
      assert.equal(started(), programs, 'the same Claude Code goes on');
    }));

  it('as root Claude Code would not start ready for it, so only a chat in Bypass is', () =>
    withClaude(0, async ({ claude, send, modes }) => {
      await send(ask);
      await assert.rejects(claude.setPermissionModes!('sess', bypass), /not launched/);
      await send(ask);
      assert.deepEqual(modes(), ['default', 'default']);
    }));
});
