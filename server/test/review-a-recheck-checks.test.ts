import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import type { Provider, ProviderCheck } from '@sink/shared';
import { checkProvider } from '../src/provider-checks.js';

// GPT's re-check of review A (2026-12-10), findings 13 to 16: limits over a whole check, a list that may be
// incomplete says so for every reason, the main list's first reply decides the status and its words show, and Found
// needs a real answer.

type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => void;

async function standIn(handler: Handler) {
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => handler(req, res));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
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

const provider = (address: string, over: Partial<Provider> = {}): Provider => ({
  id: 'p1',
  name: 'Box',
  type: 'own',
  formats: ['openai'],
  address,
  localModels: true,
  ...over,
});

const answer = (check: ProviderCheck, what: string) => check.answers.find((a) => a.what === what);
const LIST = 'Model list (OpenAI-compatible)';

describe('review A re-check: limits over the whole check (finding 13)', () => {
  it('keeps no more models than the check allows, and says so', async () => {
    const box = await standIn((req, res) =>
      req.url === '/v1/models'
        ? json(res, 200, { data: ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id })) })
        : json(res, 404, {}),
    );
    try {
      const check = await checkProvider(provider(box.url), null, { maxModels: 3 });
      assert.deepEqual(
        check.models.map((m) => m.id),
        ['a', 'b', 'c'],
      );
      assert.match(answer(check, LIST)?.detail ?? '', /may be incomplete.*keeps no more/);
    } finally {
      await box.close();
    }
  });

  it('stops reading when the whole check has read its limit, across pages', async () => {
    const big = 'x'.repeat(4000);
    const box = await standIn((req, res) => {
      if (req.url === '/v1/models')
        return json(res, 200, { data: [{ id: 'a', note: big }], has_more: true, last_id: 'a' });
      if (req.url?.startsWith('/v1/models?'))
        return json(res, 200, { data: [{ id: 'b', note: big }], has_more: false });
      json(res, 404, {});
    });
    try {
      const check = await checkProvider(provider(box.url, { type: 'own' }), null, {
        maxTotalBytes: 6000,
      });
      const list = answer(check, LIST);
      assert.equal(list?.result, 'found');
      assert.match(list?.detail ?? '', /in all; Sink stopped reading/);
    } finally {
      await box.close();
    }
  });

  it('says the answer started but did not finish when its body stalls', async () => {
    const box = await standIn((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.write('{"data":[');
        return; // never ends
      }
      json(res, 404, {});
    });
    try {
      const check = await checkProvider(provider(box.url), null, { timeoutMs: 300 });
      const list = answer(check, LIST);
      assert.equal(list?.result, 'no_answer');
      assert.match(list?.detail ?? '', /started but didn't finish/);
    } finally {
      await box.close();
    }
  });
});

describe('review A re-check: a list that may be incomplete (finding 14)', () => {
  it('a later page that is not a list keeps the models and says which page', async () => {
    const box = await standIn((req, res) => {
      if (req.url === '/v1/models')
        return json(res, 200, { data: [{ id: 'a' }], has_more: true, last_id: 'a' });
      if (req.url?.startsWith('/v1/models?')) return json(res, 200, { hello: 'world' });
      json(res, 404, {});
    });
    try {
      const check = await checkProvider(provider(box.url), null);
      const list = answer(check, LIST);
      assert.equal(list?.result, 'found');
      assert.match(list?.detail ?? '', /Read 1 models from 2 pages.*after_id=a.*not a model list/);
      assert.deepEqual(
        check.models.map((m) => m.id),
        ['a'],
      );
    } finally {
      await box.close();
    }
  });

  it('another paging style that points to more says the list may be incomplete', async () => {
    const box = await standIn((req, res) =>
      req.url === '/v1/models'
        ? json(res, 200, { data: [{ id: 'a' }], next_cursor: 'abc' })
        : json(res, 404, {}),
    );
    try {
      const check = await checkProvider(provider(box.url), null);
      assert.match(answer(check, LIST)?.detail ?? '', /may be incomplete.*"next_cursor"/);
    } finally {
      await box.close();
    }
  });
});

describe('review A re-check: the headline matches the check (finding 15)', () => {
  it('an own server whose Anthropic list refuses the key shows Key refused with that list’s words', async () => {
    const box = await standIn((req, res) => {
      if (req.url === '/v1/models' && req.headers['x-api-key'])
        return json(res, 401, { error: { message: 'anthropic key wrong' } });
      if (req.url === '/v1/models') return json(res, 200, { data: [{ id: 'm1' }] });
      json(res, 404, {});
    });
    try {
      const check = await checkProvider(
        provider(box.url, { formats: ['openai', 'anthropic'] }),
        'sk-own-0123456789',
      );
      assert.equal(check.status, 'key_refused');
      assert.equal(check.message, 'anthropic key wrong');
    } finally {
      await box.close();
    }
  });

  it('a cloud list whose later page is refused stays Connected', async () => {
    const box = await standIn((req, res) => {
      if (req.url === '/v1/models')
        return json(res, 200, { data: [{ id: 'a' }], has_more: true, last_id: 'a' });
      if (req.url?.startsWith('/v1/models?')) return json(res, 401, { error: 'later refused' });
      json(res, 404, {});
    });
    try {
      const check = await checkProvider(
        provider(`${box.url}/v1`, { type: 'cloud' }),
        'sk-cloud-0123456789',
      );
      assert.equal(check.status, 'connected');
      assert.match(answer(check, LIST)?.detail ?? '', /later refused/);
    } finally {
      await box.close();
    }
  });

  it('a cloud list answering 400 says the answer does not tell whether the key works', async () => {
    const box = await standIn((req, res) =>
      req.url === '/v1/models'
        ? json(res, 400, { error: { message: 'API key not valid. Please pass a valid API key.' } })
        : json(res, 404, {}),
    );
    try {
      const check = await checkProvider(
        provider(`${box.url}/v1`, { type: 'cloud' }),
        'sk-cloud-0123456789',
      );
      assert.equal(check.status, 'connected');
      assert.match(check.message ?? '', /API key not valid.*doesn't say whether the key works/);
    } finally {
      await box.close();
    }
  });
});

describe('review A re-check: Found needs a real answer (finding 16)', () => {
  it('an empty JSON 400 is not a Responses API, live numbers saying error are not numbers', async () => {
    const box = await standIn((req, res) => {
      if (req.url === '/v1/models') return json(res, 200, { data: [{ id: 'm1' }] });
      if (req.url === '/v1/responses') return json(res, 400, {});
      if (req.url === '/metrics') return json(res, 200, { error: 'metrics are off' });
      json(res, 404, {});
    });
    try {
      const check = await checkProvider(provider(box.url, { stats: {} }), null);
      assert.equal(answer(check, 'Responses API (Codex)')?.result, 'not_reported');
      const numbers = answer(check, 'Live numbers');
      assert.equal(numbers?.result, 'error');
      assert.match(numbers?.detail ?? '', /metrics are off/);
    } finally {
      await box.close();
    }
  });

  it("a server without formats shows a 400's words, line breaks kept", async () => {
    const box = await standIn((_req, res) => json(res, 400, { error: 'first line\nsecond line' }));
    try {
      const check = await checkProvider(provider(box.url, { formats: [] }), null);
      assert.equal(answer(check, 'Server')?.result, 'found');
      assert.equal(answer(check, 'Server')?.detail, 'Answered 400: first line\nsecond line');
    } finally {
      await box.close();
    }
  });
});
