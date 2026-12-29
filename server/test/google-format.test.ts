import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { CLOUD_PRESETS, type Provider } from '@sink/shared';
import { execFileSync } from 'node:child_process';
import { askModelForCommitMessage } from '../src/commit-message-model.js';
import { generateCommitMessageViaLiteLLM } from '../src/git-panel.js';
import { buildDshOverlay } from '../src/connectors/dsh.js';
import {
  firstProviderModel,
  hasUsableProvider,
  noModelsYet,
  providerOfModel,
  savedDefaultModel,
} from '../src/connectors/harness-providers.js';
import { PI_FORMATS, writePiProvidersFile } from '../src/connectors/pi-models-config.js';
import type { HarnessProvider } from '../src/connectors/types.js';
import { checkProvider, type ProviderFetch } from '../src/provider-checks.js';
import { createTestWorkspace, defaultLiteLLMRuntime } from './test-helpers.js';

// Google's own format, the Gemini API (owner's choice 2026-12-16, after spike S3): in the OpenAI-compatible format Pi
// never sends back the code Google gives with each tool use ("Function call is missing a thought_signature"), so Pi and
// dsh talk to Google in Google's own format, which their library (pi-ai) has built in.

const ADDRESS = 'https://generativelanguage.googleapis.com/v1beta';

const provider: Provider = {
  id: 'google',
  name: 'Google',
  type: 'cloud',
  formats: ['google'],
  address: ADDRESS,
  localModels: false,
};

const harnessGoogle: HarnessProvider = {
  id: 'google',
  name: 'Google',
  type: 'cloud',
  address: ADDRESS,
  key: 'g-key-123',
  localModels: false,
  offline: false,
  answered: true,
  responsesApi: null,
  models: { google: [{ name: 'gemini-x-flash', contextWindow: 1048576, maxOutputTokens: 65536 }] },
};

/** A stand-in for Google's model list: two pages, an embedding model, Google's error shape for a wrong key. */
function googleList(asked: Array<{ url: string; headers: Record<string, string> }>): ProviderFetch {
  return async (url, init) => {
    asked.push({ url, headers: init.headers });
    const answer = (status: number, body: unknown) => ({
      status,
      headers: { get: () => null },
      text: async () => JSON.stringify(body),
    });
    if (init.headers['x-goog-api-key'] !== 'g-key-123')
      return answer(400, {
        error: { code: 400, message: 'API key not valid. Please pass a valid API key.' },
      });
    const u = new URL(url);
    if (u.searchParams.get('pageToken') === 'page-2')
      return answer(200, {
        models: [
          {
            name: 'models/gemini-y-pro',
            inputTokenLimit: 2097152,
            outputTokenLimit: 8192,
            supportedGenerationMethods: ['generateContent', 'countTokens'],
          },
        ],
      });
    return answer(200, {
      models: [
        {
          name: 'models/gemini-x-flash',
          inputTokenLimit: 1048576,
          outputTokenLimit: 65536,
          supportedGenerationMethods: ['generateContent', 'countTokens'],
        },
        {
          name: 'models/text-embedding-9',
          inputTokenLimit: 2048,
          supportedGenerationMethods: ['embedContent'],
        },
      ],
      nextPageToken: 'page-2',
    });
  };
}

describe('Google format: the check reads the Gemini API model list', () => {
  it('asks /models with the key in Google’s header, reads every page, sizes, chat models only', async () => {
    const asked: Array<{ url: string; headers: Record<string, string> }> = [];
    const check = await checkProvider(provider, 'g-key-123', { fetchImpl: googleList(asked) });
    assert.equal(check.status, 'connected');
    assert.deepEqual(
      check.models.map((m) => [m.id, m.format, m.contextWindow, m.maxOutputTokens]),
      [
        ['gemini-x-flash', 'google', 1048576, 65536],
        ['gemini-y-pro', 'google', 2097152, 8192],
      ],
    );
    assert.equal(asked[0].url, `${ADDRESS}/models`);
    assert.equal(asked[0].headers['x-goog-api-key'], 'g-key-123');
    assert.equal(asked[0].headers.authorization, undefined, 'no Bearer key for Google');
    assert.equal(asked[1].url, `${ADDRESS}/models?pageToken=page-2`);
    const list = check.answers.find((a) => a.what === 'Model list (Google)');
    assert.equal(list?.result, 'found');
    assert.match(list?.detail ?? '', /2 models from 2 pages/);
  });

  it('shows Google’s own words for a wrong key, never the key', async () => {
    const check = await checkProvider(provider, 'wrong-key-456', { fetchImpl: googleList([]) });
    assert.match(check.message ?? '', /API key not valid/);
    assert.equal(check.models.length, 0);
    assert.ok(!JSON.stringify(check).includes('wrong-key-456'));
  });

  it('the ready-made Google uses the Google format at the Gemini API address', () => {
    const preset = CLOUD_PRESETS.find((p) => p.id === 'google');
    assert.deepEqual(
      { address: preset?.address, format: preset?.format },
      { address: ADDRESS, format: 'google' },
    );
  });
});

describe('Google format: saved alone', () => {
  it('refuses Google’s format next to another format on one provider', () => {
    const ws = createTestWorkspace();
    try {
      const store = ws.store.providers;
      assert.throws(
        () =>
          store.add({
            name: 'Mixed',
            type: 'own',
            formats: ['openai', 'google'],
            address: 'http://box.lan:4000/v1beta',
          }),
        /Google format has its own address/,
      );
      const added = store.add({
        name: 'Google',
        type: 'cloud',
        formats: ['google'],
        address: ADDRESS,
        key: 'g-key-123',
      });
      assert.deepEqual(added.formats, ['google']);
    } finally {
      ws.cleanup();
    }
  });
});

describe('Google format: Pi and dsh talk to Google in its own format', () => {
  it('Pi’s providers (Sink’s own file): Google’s API at its gateway door, the key by its variable, no OpenAI switches', async () => {
    const runtime = defaultLiteLLMRuntime({ providers: [harnessGoogle] });
    const gw = await runtime.gateway.address();
    const doc = JSON.parse(
      fs.readFileSync(
        await writePiProvidersFile(fs.mkdtempSync(path.join(os.tmpdir(), 'sink-data-')), runtime),
        'utf8',
      ),
    ) as {
      providers: Record<string, Record<string, unknown>>;
    };
    // The gateway passes Google's paths on after the Gemini address (model-gateway.test.ts).
    assert.deepEqual(doc.providers['sink-google'], {
      baseUrl: `${gw}/gw/p/google/google`,
      api: 'google-generative-ai',
      apiKey: '$SINK_PROVIDER_KEY_GOOGLE',
      models: [
        { id: 'gemini-x-flash', name: 'gemini-x-flash', contextWindow: 1048576, maxTokens: 65536 },
      ],
    });
  });

  it('dsh’s overlay: the same', () => {
    const [entry] = JSON.parse(
      buildDshOverlay(
        defaultLiteLLMRuntime({ providers: [harnessGoogle] }),
        'http://127.0.0.1:1',
      ) ?? '[]',
    ) as Array<{ config: { providers: Record<string, Record<string, unknown>> } }>;
    const p = entry.config.providers['sink-google'];
    assert.equal(p.api, 'google-generative-ai');
    assert.equal(p.baseURL, 'http://127.0.0.1:1/gw/p/google/google');
    assert.equal(p.apiKeyEnv, 'SINK_PROVIDER_KEY_GOOGLE');
    assert.equal(p.compat, undefined);
  });

  it('Pi offers, picks and finds Google’s models; Codex (OpenAI-compatible only) does not', () => {
    const runtime = defaultLiteLLMRuntime({ providers: [harnessGoogle] });
    assert.equal(hasUsableProvider(runtime.providers, PI_FORMATS), true);
    assert.equal(firstProviderModel(runtime.providers, PI_FORMATS), 'sink-google/gemini-x-flash');
    assert.equal(
      savedDefaultModel(runtime, 'sink-google/gemini-x-flash', PI_FORMATS),
      'sink-google/gemini-x-flash',
    );
    const found = providerOfModel(runtime, PI_FORMATS, 'sink-google/gemini-x-flash');
    assert.ok(found && found !== 'gone' && found.model === 'gemini-x-flash');
    assert.equal(hasUsableProvider(runtime.providers, 'openai', true), false);
    assert.equal(savedDefaultModel(runtime, 'sink-google/gemini-x-flash'), undefined);
    assert.match(noModelsYet('Pi', PI_FORMATS, false).disconnectReason, /OpenAI or Google-format/);
  });
});

describe('Google format: Write message in the Git Module', () => {
  it('asks the model’s generateContent with Google’s header and reads its text, not its thoughts', async () => {
    let asked: { url?: string; key?: string; body?: unknown } = {};
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c: Buffer) => (body += c.toString()));
      req.on('end', () => {
        asked = {
          url: req.url,
          key: req.headers['x-goog-api-key'] as string,
          body: JSON.parse(body),
        };
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: 'thinking about it', thought: true }, { text: 'Fix the bug' }],
                },
              },
            ],
          }),
        );
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-google-git-'));
    try {
      const port = (server.address() as AddressInfo).port;
      // The whole road from the Git Module's choice (`sink-<id>/<model>`) to the model's address.
      const git = (...args: string[]) => execFileSync('git', args, { cwd: repo });
      git('init', '-q');
      fs.writeFileSync(path.join(repo, 'x'), 'x\n');
      git('add', 'x');
      const fromModule = await generateCommitMessageViaLiteLLM(repo, 'sink-google/gemini-x-flash', {
        getRuntimeConfig: () =>
          defaultLiteLLMRuntime({
            providers: [{ ...harnessGoogle, address: `http://127.0.0.1:${port}/v1beta` }],
          }),
      } as never);
      assert.equal(fromModule, 'Fix the bug');
      assert.equal(asked.url, '/v1beta/models/gemini-x-flash:generateContent');
      assert.equal(asked.key, 'g-key-123');

      const msg = await askModelForCommitMessage(
        {
          chatUrl: `http://127.0.0.1:${port}/v1beta/models/gemini-x-flash:generateContent`,
          apiKey: 'g-key-123',
          format: 'google',
        },
        'gemini-x-flash',
        'diff --git a/x b/x',
      );
      assert.equal(msg, 'Fix the bug');
      assert.equal(asked.url, '/v1beta/models/gemini-x-flash:generateContent');
      assert.equal(asked.key, 'g-key-123');
      const body = asked.body as { contents: Array<{ parts: Array<{ text: string }> }> };
      assert.match(body.contents[0].parts[0].text, /diff --git a\/x b\/x/);
    } finally {
      server.close();
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });
});
