import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import type { Provider, ProviderCheck } from '@sink/shared';
import { createSinkServer } from '../src/app.js';
import { LiteLLMManager } from '../src/litellm.js';
import { checkProvider } from '../src/provider-checks.js';
import { createMockConnector, createTestWorkspace } from './test-helpers.js';

// GPT's review A (2026-12-10), findings 13 to 16 and 18: a provider check has limits, says when a list may be
// incomplete, lets the model list decide the status, and reports Found only for a real answer. Refusals of bad values
// say why.

type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => void;

async function standIn(handler: Handler) {
  let asked = 0;
  const server = http.createServer((req, res) => {
    asked += 1;
    req.resume();
    req.on('end', () => handler(req, res));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    asked: () => asked,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

const json = (res: http.ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

const own = (address: string, over: Partial<Provider> = {}): Provider => ({
  id: 'p1',
  name: 'Box',
  type: 'own',
  formats: ['openai'],
  address,
  localModels: true,
  ...over,
});

const answer = (check: ProviderCheck, what: string) => check.answers.find((a) => a.what === what);

describe('review A: checks with limits (finding 13)', () => {
  it('stops reading an answer bigger than the limit', async () => {
    const box = await standIn((req, res) =>
      req.url === '/v1/models'
        ? json(res, 200, { data: [{ id: 'x'.repeat(5000) }] })
        : json(res, 404, {}),
    );
    try {
      const check = await checkProvider(own(box.url), null, { maxBytes: 1000 });
      const list = answer(check, 'Model list (OpenAI-compatible)');
      assert.equal(list?.result, 'error');
      assert.match(list?.detail ?? '', /larger than/);
    } finally {
      await box.close();
    }
  });

  it('stops the whole check after its time limit, however many pages are left', async () => {
    let page = 0;
    const box = await standIn((req, res) => {
      if (!req.url?.startsWith('/v1/models')) return json(res, 404, {});
      page += 1;
      setTimeout(
        () => json(res, 200, { data: [{ id: `m${page}` }], has_more: true, last_id: `m${page}` }),
        150,
      );
    });
    try {
      const started = Date.now();
      const check = await checkProvider(own(box.url), null, { totalMs: 500 });
      assert.ok(Date.now() - started < 2000, 'the check ended near its limit');
      const list = answer(check, 'Model list (OpenAI-compatible)');
      assert.match(list?.detail ?? '', /took more than 1 seconds in all|seconds in all/);
      assert.match(list?.detail ?? '', /may be incomplete/);
    } finally {
      await box.close();
    }
  });

  it('shares one check between two asks for the same provider', async () => {
    let listAsks = 0;
    const box = await standIn((req, res) => {
      if (req.url === '/v1/models') {
        listAsks += 1;
        setTimeout(() => json(res, 200, { data: [{ id: 'm1' }] }), 300);
      } else json(res, 404, {});
    });
    const ws = createTestWorkspace();
    const sink = createSinkServer({
      config: ws.config,
      store: ws.store,
      litellm: new LiteLLMManager(ws.config, ws.store),
      connectors: {
        claude: createMockConnector('claude'),
        codex: createMockConnector('codex'),
        pi: createMockConnector('pi'),
      },
    });
    await new Promise<void>((r) => sink.server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(sink.server.address() as AddressInfo).port}`;
    try {
      const login = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'test-pass-secret-123' }),
      });
      const headers = {
        Cookie: login.headers.get('set-cookie')!.split(';')[0]!,
        Origin: base,
        'Content-Type': 'application/json',
      };
      const made = ws.store.providers.add({
        name: 'Box',
        type: 'own',
        formats: ['openai'],
        address: box.url,
      });
      const ask = () => fetch(`${base}/api/providers/${made.id}/check`, { headers });
      const [a, b] = await Promise.all([ask(), ask()]);
      assert.equal(a.status, 200);
      assert.equal(b.status, 200);
      assert.equal(listAsks, 1, 'one check, shared');
      await ask();
      assert.equal(listAsks, 2, 'a later ask checks again');
    } finally {
      await new Promise<void>((r) => sink.server.close(() => r()));
      await box.close();
      ws.cleanup();
    }
  });
});

describe('review A: a list that may be incomplete says so (finding 14)', () => {
  it('says so when the next page is the same as before, and names the page that failed', async () => {
    const box = await standIn((req, res) => {
      if (req.url === '/v1/models')
        return json(res, 200, { data: [{ id: 'a' }], has_more: true, last_id: 'a' });
      if (req.url?.startsWith('/v1/models?'))
        return json(res, 200, { data: [{ id: 'b' }], has_more: true, last_id: 'a' });
      json(res, 404, {});
    });
    const broken = await standIn((req, res) => {
      if (req.url === '/v1/models')
        return json(res, 200, { data: [{ id: 'a' }], has_more: true, last_id: 'a' });
      if (req.url?.startsWith('/v1/models?')) return json(res, 500, { error: 'page broke' });
      json(res, 404, {});
    });
    try {
      const repeated = answer(
        await checkProvider(own(box.url), null),
        'Model list (OpenAI-compatible)',
      );
      assert.equal(repeated?.result, 'found');
      assert.match(repeated?.detail ?? '', /may be incomplete.*same next page/);

      const failed = answer(
        await checkProvider(own(broken.url), null),
        'Model list (OpenAI-compatible)',
      );
      // The models read stay Found; the words name the page that failed (re-check, finding 14).
      assert.equal(failed?.result, 'found');
      assert.match(failed?.detail ?? '', /after_id=a/, 'the page that failed, not the first');
      assert.match(failed?.detail ?? '', /may be incomplete.*page broke/);
    } finally {
      await box.close();
      await broken.close();
    }
  });
});

describe('review A: the status and Found are honest (findings 15, 16)', () => {
  it('a refused side question does not make a cloud key "not valid"', async () => {
    const cloud = await standIn((req, res) =>
      req.url === '/v1/models'
        ? json(res, 200, { data: [{ id: 'm1' }] })
        : json(res, 403, { error: { message: 'Responses not on this key' } }),
    );
    try {
      // A cloud provider over http only in this test (the check doesn't decide the address rules).
      const check = await checkProvider(own(`${cloud.url}/v1`, { type: 'cloud' }), 'sk-x');
      assert.equal(check.status, 'connected');
      assert.match(check.message ?? '', /Responses not on this key/);
    } finally {
      await cloud.close();
    }
  });

  it('the model list words show next to the status first', async () => {
    const box = await standIn((req, res) =>
      req.url === '/v1/models'
        ? json(res, 401, { error: 'list refused' })
        : json(res, 500, { error: 'responses broke' }),
    );
    try {
      const check = await checkProvider(own(box.url), 'k-0123456789abc');
      assert.equal(check.message, 'list refused');
    } finally {
      await box.close();
    }
  });

  it('Found needs a real answer: no redirect, server error, empty numbers or a proxy page', async () => {
    const box = await standIn((req, res) => {
      if (req.url === '/') return res.writeHead(302, { location: '/elsewhere' }).end();
      if (req.url === '/metrics') return json(res, 200, {});
      if (req.url === '/v1/responses') {
        res.writeHead(400, { 'content-type': 'text/html' });
        return res.end('<html>Bad request</html>');
      }
      if (req.url === '/v1/models') return json(res, 200, { data: [{ id: 'm1' }] });
      json(res, 404, {});
    });
    const down = await standIn((_req, res) => json(res, 503, { error: 'busy' }));
    try {
      const statsOnly = await checkProvider(own(box.url, { formats: [], stats: {} }), null);
      assert.equal(answer(statsOnly, 'Server')?.result, 'redirected');
      assert.equal(answer(statsOnly, 'Live numbers')?.result, 'not_reported');

      const withFormat = await checkProvider(own(box.url), null);
      // Not Found: a proxy's page doesn't say whether the Responses API is there (re-check, finding 16).
      assert.equal(answer(withFormat, 'Responses API (Codex)')?.result, 'not_reported');
      assert.match(answer(withFormat, 'Responses API (Codex)')?.detail ?? '', /doesn't say/);

      const busy = await checkProvider(own(down.url, { formats: [] }), null);
      assert.equal(answer(busy, 'Server')?.result, 'error');
      assert.match(answer(busy, 'Server')?.detail ?? '', /503: busy/);
    } finally {
      await box.close();
      await down.close();
    }
  });
});

describe('review A: bad values are refused with the reason (finding 18)', () => {
  it('a key with a line break, a numbers address that is no text, a too-long model name', () => {
    const ws = createTestWorkspace();
    try {
      const store = ws.store.providers;
      const base = {
        name: 'Box',
        type: 'own' as const,
        formats: ['openai' as const],
        address: 'http://box.lan:8000',
      };
      assert.throws(() => store.add({ ...base, key: 'abc\ndef' }), /line break/);
      assert.throws(
        () =>
          store.add({
            ...base,
            stats: { numbersAddress: 42 as unknown as string },
          }),
        /Not a valid setting: numbersAddress/,
      );
      assert.throws(
        () => store.add({ ...base, manualModels: ['x'.repeat(201)] }),
        /at most 200 characters/,
      );
      assert.equal(store.add({ ...base, manualModels: ['ok'] }).manualModels?.[0], 'ok');
    } finally {
      ws.cleanup();
    }
  });
});
