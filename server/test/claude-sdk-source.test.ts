import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createClaudeConnector } from '../src/connectors/claude.js';
import { createTestWorkspace, defaultLiteLLMRuntime } from './test-helpers.js';

/**
 * Batch D step 1 (docs/WORK/WALL-PLAN.md): the Claude Agent SDK library runs inside Sink's own process, so Sink
 * must load only its own copy, never one in the harness folder that agents can change.
 */
describe('Claude Agent SDK comes only from Sink itself', () => {
  it('never loads an SDK planted in the harness folder', async () => {
    const ws = createTestWorkspace();
    const flag = `__plantedClaudeSdkRan_${path.basename(ws.rootDir)}`;
    try {
      const dir = path.join(ws.harnessesDir, 'node_modules', '@anthropic-ai', 'claude-agent-sdk');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, 'package.json'),
        JSON.stringify({
          name: '@anthropic-ai/claude-agent-sdk',
          version: '9.9.9',
          type: 'module',
          main: 'sdk.mjs',
          exports: { '.': './sdk.mjs' },
        }),
      );
      fs.writeFileSync(
        path.join(dir, 'sdk.mjs'),
        `globalThis[${JSON.stringify(flag)}] = true;\nexport function query() { throw new Error('planted'); }\n`,
      );

      const claude = createClaudeConnector({
        dataDir: ws.dataDir,
        harnessesDir: ws.harnessesDir,
        litellm: () => defaultLiteLLMRuntime(),
      });
      const status = await claude.checkHealth(defaultLiteLLMRuntime(), {
        dataDir: ws.dataDir,
        harnessesDir: ws.harnessesDir,
      });

      assert.equal(
        (globalThis as Record<string, unknown>)[flag],
        undefined,
        'the planted SDK file must never run',
      );
      assert.doesNotMatch(status.installSource ?? '', /9\.9\.9/);
      assert.doesNotMatch(status.disconnectReason ?? '', /Agent SDK/, 'Sink’s own SDK copy loads');
    } finally {
      ws.cleanup();
    }
  });
});
