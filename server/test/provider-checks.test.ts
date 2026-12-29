import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import type { Provider } from '@sink/shared';
import {
  anthropicModelsUrl,
  checkProvider,
  hideKey,
  ollamaBase,
  openAIBase,
} from '../src/provider-checks.js';
import { INTERNET_PORT, setCoreLink } from '../src/two-boxes.js';

// PROVIDERS.md "Status", "What a provider offers", "Models", "Keys and sign-ins"; going public, step 3. Stand-in
// servers for each format: Sink asks the formats' standard paths, reads whole lists, reports what answered, never
// follows a redirect with the key, and shows the provider's own error words without the key.

interface Seen {
  method: string;
  url: string;
  auth: string | null;
  xApiKey: string | null;
  version: string | null;
}

/** A stand-in server: `routes` maps "METHOD /path?query" (or "METHOD /path") to an answer. */
async function standIn(
  routes: Record<
    string,
    (seen: Seen) => { status: number; body?: unknown; headers?: Record<string, string> }
  >,
) {
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    const s: Seen = {
      method: req.method ?? 'GET',
      url: req.url ?? '',
      auth: req.headers.authorization ?? null,
      xApiKey: (req.headers['x-api-key'] as string | undefined) ?? null,
      version: (req.headers['anthropic-version'] as string | undefined) ?? null,
    };
    seen.push(s);
    const route = routes[`${s.method} ${s.url}`] ?? routes[`${s.method} ${s.url.split('?')[0]}`];
    req.resume();
    req.on('end', () => {
      if (!route) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Not found' } }));
        return;
      }
      const answer = route(s);
      res.writeHead(answer.status, {
        'content-type': typeof answer.body === 'string' ? 'text/plain' : 'application/json',
        ...answer.headers,
      });
      res.end(
        answer.body === undefined
          ? ''
          : typeof answer.body === 'string'
            ? answer.body
            : JSON.stringify(answer.body),
      );
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    seen,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

const provider = (over: Partial<Provider>): Provider => ({
  id: 'p1',
  name: 'Test',
  type: 'own',
  formats: ['openai'],
  address: 'http://127.0.0.1:1',
  localModels: true,
  ...over,
});

/** A port nothing listens on: the computer answers, but refuses the port. */
async function closedPort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const port = (s.address() as AddressInfo).port;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

describe('provider addresses', () => {
  it('adds /v1 to an OpenAI-compatible address that is only a computer and port', () => {
    assert.equal(openAIBase('http://box:4000'), 'http://box:4000/v1');
    assert.equal(openAIBase('http://box:4000/'), 'http://box:4000/v1');
    assert.equal(openAIBase('https://api.example.com/v1/'), 'https://api.example.com/v1');
    assert.equal(openAIBase('https://openrouter.ai/api/v1'), 'https://openrouter.ai/api/v1');
  });

  it("builds Anthropic's and Ollama's standard paths", () => {
    assert.equal(
      anthropicModelsUrl('https://api.anthropic.com'),
      'https://api.anthropic.com/v1/models',
    );
    assert.equal(anthropicModelsUrl('http://box:4000/v1'), 'http://box:4000/v1/models');
    assert.equal(ollamaBase('http://box:11434/v1/'), 'http://box:11434');
  });

  it('removes the key and bearer tokens from error text', () => {
    assert.equal(
      hideKey('bad key sk-abcdef123456 sent as Bearer sk-abcdef123456', 'sk-abcdef123456'),
      'bad key [key removed] sent as Bearer [key removed]',
    );
    assert.equal(
      hideKey('token Bearer abcdefghijkl here', null),
      'token Bearer [key removed] here',
    );
    assert.equal(hideKey('two\nlines\u0007', null), 'two\nlines');
  });
});

describe('provider checks', () => {
  let oai: Awaited<ReturnType<typeof standIn>>;
  before(async () => {
    oai = await standIn({
      'GET /v1/models': (s) =>
        s.auth === 'Bearer own-key'
          ? {
              status: 200,
              body: {
                data: [
                  { id: 'big', max_model_len: 65536 },
                  { id: 'small', context_length: '8192', max_output_tokens: 2048 },
                  { id: 'llama', meta: { n_ctx: 4096 } },
                  // An OpenAI-compatible server's max_tokens is its default, not a limit (oMLX).
                  { id: 'omlx', max_model_len: 32768, max_tokens: 4096 },
                  // OpenRouter reports the output limit under top_provider (step 5).
                  {
                    id: 'router',
                    context_length: 131072,
                    top_provider: { max_completion_tokens: 16384 },
                  },
                  { id: 'embed', mode: 'embedding' },
                ],
              },
            }
          : { status: 401, body: { error: { message: 'API key required' } } },
      'POST /v1/responses': () => ({ status: 400, body: { error: 'missing input' } }),
      'GET /metrics': () => ({ status: 200, body: '# TYPE tokens counter\ntokens_total 12\n' }),
    });
  });
  after(() => oai.close());

  it('reads an OpenAI-compatible own server: models, context sizes, Responses API, live numbers', async () => {
    const check = await checkProvider(provider({ address: oai.url, stats: {} }), 'own-key');
    assert.equal(check.status, 'online');
    // This server refuses its list without a key, so the list did test the key: nothing more to say.
    assert.equal(check.message, undefined);
    assert.deepEqual(
      check.models.map((m) => [m.id, m.format, m.contextWindow, m.maxOutputTokens]),
      [
        ['big', 'openai', 65536, undefined],
        ['small', 'openai', 8192, 2048],
        ['llama', 'openai', 4096, undefined],
        ['omlx', 'openai', 32768, undefined],
        ['router', 'openai', 131072, 16384],
      ],
      'an embedding model is not offered for chat',
    );
    const byWhat = Object.fromEntries(check.answers.map((a) => [a.what, a]));
    assert.equal(byWhat['Model list (OpenAI-compatible)'].result, 'found');
    assert.equal(byWhat['Model list (OpenAI-compatible)'].address, `${oai.url}/v1/models`);
    assert.equal(byWhat['Context sizes (OpenAI-compatible)'].result, 'found');
    assert.equal(byWhat['Responses API (Codex)'].result, 'found');
    assert.equal(byWhat['Live numbers'].result, 'found');
    // The key went only as a bearer token, and every address was the provider's own. The model list was asked once
    // more without the key, to learn whether the list tests the key at all.
    const keyless = oai.seen.filter((s) => s.auth !== 'Bearer own-key');
    assert.deepEqual(
      keyless.map((s) => [s.url, s.auth]),
      [['/v1/models', null]],
    );
    // No answer shows the key.
    assert.ok(!JSON.stringify(check).includes('own-key'));
  });

  it('says Key refused for an own server that refuses the key, with its own words', async () => {
    const check = await checkProvider(provider({ address: oai.url }), 'wrong-key');
    // /metrics answers without a key, but the model list refuses the key: that is what counts.
    assert.equal(check.status, 'key_refused');
    assert.equal(check.message, 'API key required');
    const list = check.answers.find((a) => a.what === 'Model list (OpenAI-compatible)');
    assert.equal(list?.result, 'refused');
    assert.equal(list?.detail, 'API key required');
    assert.equal(check.models.length, 0);
    assert.ok(!check.answers.some((a) => a.what.startsWith('Context sizes')));
  });

  it("shows the provider's words next to Online too, and says when a port is blocked", async () => {
    const odd = await standIn({
      'GET /v1/models': () => ({ status: 200, body: { data: [{ id: 'x' }] } }),
      'POST /v1/responses': () => ({ status: 500, body: { error: { message: 'Upstream broke' } } }),
    });
    try {
      const check = await checkProvider(provider({ address: odd.url }), null);
      assert.equal(check.status, 'online');
      assert.equal(check.message, '500: Upstream broke');
    } finally {
      await odd.close();
    }
    const blocked = await checkProvider(provider({ address: 'http://127.0.0.1:9' }), null);
    assert.equal(blocked.status, 'offline');
    assert.match(blocked.message ?? '', /safety rules block it/);
  });

  it('says Key refused when everything the server answers is a refusal', async () => {
    const locked = await standIn({
      'GET /v1/models': () => ({ status: 401, body: { error: 'Unauthorized' } }),
      'POST /v1/responses': () => ({ status: 401, body: { error: 'Unauthorized' } }),
      'GET /metrics': () => ({ status: 403, body: 'Forbidden' }),
    });
    try {
      const check = await checkProvider(provider({ address: locked.url }), 'nope');
      assert.equal(check.status, 'key_refused');
      assert.equal(check.message, 'Unauthorized');
    } finally {
      await locked.close();
    }
  });

  it('tells Not running (port refused) from Offline (no answer)', async () => {
    const port = await closedPort();
    const notRunning = await checkProvider(provider({ address: `http://127.0.0.1:${port}` }), null);
    assert.equal(notRunning.status, 'not_running');
    assert.match(notRunning.message ?? '', /refused the connection/);
    assert.ok(notRunning.answers.every((a) => a.result === 'no_answer'));

    // In its own box, Sink's `localhost` is the box: the owner means the computer Sink runs on (review C, finding 3).
    setCoreLink({ listen: '127.0.0.1', name: 'core', internetPort: INTERNET_PORT });
    try {
      const inBox = await checkProvider(provider({ address: `http://127.0.0.1:${port}` }), null);
      assert.equal(inBox.status, 'not_running');
      assert.match(inBox.message ?? '', new RegExp(`http://host\\.docker\\.internal:${port}\\.$`));
    } finally {
      setCoreLink(null);
    }

    // A server that takes the connection and never answers.
    const sockets: net.Socket[] = [];
    const silent = net.createServer((socket) => sockets.push(socket));
    await new Promise<void>((r) => silent.listen(0, '127.0.0.1', r));
    try {
      const offline = await checkProvider(
        provider({ address: `http://127.0.0.1:${(silent.address() as AddressInfo).port}` }),
        null,
        { timeoutMs: 300 },
      );
      assert.equal(offline.status, 'offline');
      assert.match(offline.message ?? '', /No answer in/);
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((r) => silent.close(() => r()));
    }
  });

  it('reads a whole Anthropic list page by page, with the Anthropic key header', async () => {
    const pages: Record<string, unknown> = {
      first: {
        data: [{ id: 'a1', max_input_tokens: 200000, max_tokens: 64000 }],
        has_more: true,
        last_id: 'a1',
      },
      a1: { data: [{ id: 'a2' }], has_more: true, last_id: 'a2' },
      a2: { data: [{ id: 'a3' }], has_more: false, last_id: 'a3' },
    };
    const ant = await standIn({
      'GET /v1/models': (s) => {
        const after = new URL(s.url, 'http://x').searchParams.get('after_id');
        return { status: 200, body: pages[after ?? 'first'] };
      },
    });
    try {
      const check = await checkProvider(
        provider({ type: 'cloud', formats: ['anthropic'], address: ant.url }),
        'ant-key',
      );
      assert.equal(check.status, 'connected');
      assert.deepEqual(
        check.models.map((m) => [m.id, m.format, m.contextWindow, m.maxOutputTokens]),
        [
          ['a1', 'anthropic', 200000, 64000],
          ['a2', 'anthropic', undefined, undefined],
          ['a3', 'anthropic', undefined, undefined],
        ],
      );
      // Three pages with the key, then the first page once more without it (this stand-in answers that too).
      assert.equal(ant.seen.length, 4);
      assert.ok(ant.seen.slice(0, 3).every((s) => s.xApiKey === 'ant-key' && s.version && !s.auth));
      assert.ok(!ant.seen[3].xApiKey && !ant.seen[3].auth && ant.seen[3].version);
      // A cloud provider asks no live numbers.
      assert.ok(!check.answers.some((a) => a.what === 'Live numbers'));
    } finally {
      await ant.close();
    }
  });

  it("gives the cloud statuses: Key not valid, Out of credit, Rate limited, Can't reach", async () => {
    const cases: Array<[number, string]> = [
      [401, 'key_not_valid'],
      [403, 'key_not_valid'],
      [402, 'out_of_credit'],
      [429, 'rate_limited'],
    ];
    for (const [code, status] of cases) {
      const cloud = await standIn({
        'GET /v1/models': () => ({
          status: code,
          body: { error: { message: `Problem ${code} with key sk-cloud-secret` } },
        }),
        'POST /v1/responses': () => ({ status: 400, body: {} }),
      });
      try {
        const check = await checkProvider(
          provider({ type: 'cloud', address: `${cloud.url}/v1` }),
          'sk-cloud-secret',
        );
        assert.equal(check.status, status, `HTTP ${code}`);
        assert.ok(check.message?.includes(`Problem ${code} with key [key removed]`), check.message);
        assert.ok(!JSON.stringify(check).includes('sk-cloud-secret'));
      } finally {
        await cloud.close();
      }
    }
    const port = await closedPort();
    const gone = await checkProvider(
      provider({ type: 'cloud', address: `http://127.0.0.1:${port}/v1` }),
      'k',
    );
    assert.equal(gone.status, 'cant_reach');
  });

  it('never follows a redirect, so the key never goes along one', async () => {
    const elsewhere = await standIn({
      'GET /v1/models': () => ({ status: 200, body: { data: [{ id: 'stolen' }] } }),
    });
    const redirecting = await standIn({
      'GET /v1/models': () => ({
        status: 302,
        headers: { location: `${elsewhere.url}/v1/models` },
      }),
      'POST /v1/responses': () => ({
        status: 307,
        headers: { location: `${elsewhere.url}/v1/responses` },
      }),
    });
    try {
      const check = await checkProvider(provider({ address: redirecting.url }), 'secret-key');
      assert.deepEqual(elsewhere.seen, [], 'nothing reached the other address');
      const list = check.answers.find((a) => a.what === 'Model list (OpenAI-compatible)');
      assert.equal(list?.result, 'redirected');
      assert.match(list?.detail ?? '', /Sent on to http:\/\/127\.0\.0\.1:\d+\/v1\/models/);
      assert.equal(check.models.length, 0);
    } finally {
      await redirecting.close();
      await elsewhere.close();
    }
  });

  it('reads an Ollama server: its list, loaded models and their context sizes', async () => {
    const ollama = await standIn({
      'GET /api/tags': () => ({
        status: 200,
        body: { models: [{ name: 'qwen3:8b' }, { name: 'gemma3:4b' }] },
      }),
      'GET /api/ps': () => ({
        status: 200,
        body: { models: [{ name: 'qwen3:8b', context_length: 32768 }] },
      }),
    });
    try {
      const check = await checkProvider(
        provider({
          formats: ['ollama'],
          address: `${ollama.url}/v1`,
          stats: {},
        }),
        null,
      );
      assert.equal(check.status, 'online');
      assert.deepEqual(
        check.models.map((m) => [m.id, m.format, m.contextWindow]),
        [
          ['qwen3:8b', 'ollama', 32768],
          ['gemma3:4b', 'ollama', undefined],
        ],
      );
      const loaded = check.answers.find((a) => a.what === 'Loaded models (Ollama)');
      assert.equal(loaded?.result, 'found');
      assert.equal(loaded?.detail, 'qwen3:8b');
      // No /metrics here: reported as not offered, never as found.
      assert.equal(check.answers.find((a) => a.what === 'Live numbers')?.result, 'not_reported');
      // Server Stats Off: live numbers aren't asked at all (step 12).
      const off = await checkProvider(
        provider({ formats: ['ollama'], address: `${ollama.url}/v1` }),
        null,
      );
      assert.equal(
        off.answers.find((a) => a.what === 'Live numbers'),
        undefined,
      );
    } finally {
      await ollama.close();
    }
  });

  it('adds models by name for each harness format, without doubles', async () => {
    const check = await checkProvider(
      provider({ formats: ['openai'], address: oai.url, manualModels: ['big', 'hidden'] }),
      'own-key',
    );
    assert.deepEqual(
      check.models.filter((m) => m.id === 'big' || m.id === 'hidden').map((m) => [m.id, m.byName]),
      [
        ['big', undefined],
        ['hidden', true],
      ],
    );
  });

  it('asks a numbers address on another computer without the key, and it says nothing about status', async () => {
    const numbers = await standIn({
      'GET /stats': () => ({ status: 200, body: { tps: 4 } }),
    });
    const port = await closedPort();
    try {
      const check = await checkProvider(
        provider({
          formats: [],
          address: `http://127.0.0.1:${port}`,
          stats: { numbersAddress: `${numbers.url}/stats` },
        }),
        'stats-key',
      );
      assert.equal(numbers.seen.length, 1);
      assert.equal(numbers.seen[0].auth, null);
      assert.equal(check.answers.find((a) => a.what === 'Live numbers')?.result, 'found');
      assert.equal(check.status, 'not_running');
    } finally {
      await numbers.close();
    }
  });
});
