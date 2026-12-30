// Claude Code's own standard instructions (2026-12-30): its SDK leaves them out unless asked, so Sink's chats ran without
// them. What the model really gets is checked with the real Claude Code, in server/real-agents/agents.test.ts.
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createClaudeConnector } from '../src/connectors/claude.js';
import { fakeClaudeSdkEntry, turnContext, writeFakeClaudeSdk } from './fake-harnesses.js';
import { createTestWorkspace, defaultLiteLLMRuntime, testProvider } from './test-helpers.js';

it('Claude Code starts with its own standard instructions and none of Sink’s, in a new and in a reopened chat', async () => {
  const ws = createTestWorkspace();
  const fake = writeFakeClaudeSdk(ws);
  const litellm = defaultLiteLLMRuntime({ providers: [testProvider()] });
  try {
    const project = await ws.store.createNewProject('instructions');
    for (const externalSessionId of [null, 'claude-ext']) {
      const claude = createClaudeConnector({
        dataDir: ws.dataDir,
        harnessesDir: ws.harnessesDir,
        litellm: () => litellm,
        sdkEntryForTests: fakeClaudeSdkEntry(ws),
      } as Parameters<typeof createClaudeConnector>[0]);
      try {
        fake.systemPrompt = undefined;
        await claude.sendTurn(
          turnContext(ws, project, { model: 'sink-box-1/qwen', litellm, externalSessionId }),
        );
        assert.equal(
          (fake.sent.at(-1) as { resume?: string }).resume,
          externalSessionId ?? undefined,
        );
        assert.deepEqual(fake.systemPrompt, { type: 'preset', preset: 'claude_code' });
      } finally {
        await claude.closeAllProcesses();
      }
    }
  } finally {
    ws.cleanup();
  }
});
