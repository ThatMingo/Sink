import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { HarnessProvider } from '../src/connectors/types.js';
import { generateCommitMessageViaLiteLLM } from '../src/git-panel.js';
import { createTestWorkspace } from './test-helpers.js';

// Going public, step 7e (GIT.md "Actions", PROVIDERS.md "Harnesses and providers"): Write message in the Git Panel
// can use a model of an OpenAI-compatible provider in Settings → Providers, asked directly with its own key.

async function standIn(): Promise<{
  url: string;
  asked: Array<{ url: string; auth: string | null; model: string }>;
  close: () => Promise<void>;
}> {
  const asked: Array<{ url: string; auth: string | null; model: string }> = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const j = JSON.parse(body || '{}') as { model?: string };
      asked.push({
        url: req.url ?? '',
        auth: req.headers.authorization ?? null,
        model: j.model ?? '',
      });
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: '```\nAdd the readme\n```' } }] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    asked,
    close: () => new Promise((r) => server.close(() => r())),
  };
}

function provider(over: Partial<HarnessProvider>): HarnessProvider {
  return {
    id: 'box-1',
    name: 'Home box',
    type: 'own',
    address: '',
    key: 'box-key',
    localModels: true,
    offline: false,
    answered: true,
    responsesApi: null,
    models: { openai: [{ name: 'org/qwen', contextWindow: 32768 }] },
    ...over,
  };
}

describe('step 7e: Write message with a provider', () => {
  it("asks the provider's model with its key, and says when it can't", async () => {
    const server = await standIn();
    const ws = createTestWorkspace();
    try {
      const repo = path.join(ws.rootDir, 'repo');
      fs.mkdirSync(repo);
      const git = (...args: string[]) => execFileSync('git', args, { cwd: repo });
      git('init', '-q');
      fs.writeFileSync(path.join(repo, 'README.md'), 'hello\n');
      git('add', 'README.md');

      let providers = [provider({ address: server.url })];
      ws.litellm.useHarnessProviders(() => providers);
      const message = await generateCommitMessageViaLiteLLM(
        repo,
        'sink-box-1/org/qwen',
        ws.litellm,
      );
      assert.equal(message, 'Add the readme');
      assert.deepEqual(server.asked, [
        { url: '/v1/chat/completions', auth: 'Bearer box-key', model: 'org/qwen' },
      ]);

      providers = [provider({ address: server.url, offline: true })];
      await assert.rejects(
        generateCommitMessageViaLiteLLM(repo, 'sink-box-1/org/qwen', ws.litellm),
        /Home box is offline/,
      );
      providers = [];
      await assert.rejects(
        generateCommitMessageViaLiteLLM(repo, 'sink-box-1/org/qwen', ws.litellm),
        /no longer in Settings → Providers/,
      );
      // A small context: the staged changes are too large for it, and nothing is asked.
      providers = [
        provider({
          address: server.url,
          models: { openai: [{ name: 'tiny', contextWindow: 10 }] },
        }),
      ];
      fs.writeFileSync(path.join(repo, 'big.txt'), 'x'.repeat(20_000));
      git('add', 'big.txt');
      await assert.rejects(
        generateCommitMessageViaLiteLLM(repo, 'sink-box-1/tiny', ws.litellm),
        /too large/,
      );
      assert.equal(server.asked.length, 1);
    } finally {
      await server.close();
      ws.cleanup();
    }
  });
});
