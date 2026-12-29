import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import type { Provider, ProviderCheck } from '@sink/shared';
import { withoutV1 } from '@sink/shared';
import { classifyResponsesProbeStatus } from '../src/provider-checks.js';
import { checkProvider } from '../src/provider-checks.js';
import { containsKey, removeKey } from '../src/provider-keys.js';
import { SinkStore } from '../src/store.js';
import { createTestWorkspace } from './test-helpers.js';

// GPT's second re-check of review A (2026-12-10). Each test here failed on the code before this fix.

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

const json = (res: http.ServerResponse, status: number, body: unknown, headers = {}) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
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
const BOX = { name: 'Box', type: 'own' as const, formats: ['openai' as const] };

describe('review A re-check 2: keys in every written form (findings 4, 5)', () => {
  it('finds a key however a web address escapes it', () => {
    const key = 'sk-example~token-123';
    const page = new URL('http://x/v1/models');
    page.searchParams.set('after_id', key);
    assert.ok(page.toString().includes('%7E'));
    assert.equal(containsKey(page.toString(), key), true);
    assert.equal(removeKey(page.toString(), key), '(Hidden: the text held the key.)');
    assert.equal(containsKey('k=sk-x%2fy-0123456789', 'sk-x/y-0123456789'), true);
    assert.equal(removeKey('100% fine', 'sk-0123456789abc'), '100% fine');
  });

  it('never shows a key the provider used as its next-page marker, even escaped', async () => {
    const key = 'sk-example~token-123';
    const box = await standIn((req, res) => {
      if (req.url === '/v1/models')
        return json(res, 200, { data: [{ id: 'a' }], has_more: true, last_id: key });
      json(res, 500, { error: 'page broke' });
    });
    try {
      const check = await checkProvider(provider(box.url), key);
      const text = JSON.stringify(check);
      assert.ok(!text.includes(key) && !text.includes('sk-example%7Etoken'), text);
    } finally {
      await box.close();
    }
  });

  it('takes the LiteLLM key out of diagnostics in every written form', () => {
    const ws = createTestWorkspace();
    try {
      const key = ws.config.litellm.apiKey;
      const escaped = [...key].map((c) => `%${c.charCodeAt(0).toString(16)}`).join('');
      ws.store.recordError('test', `asked http://gw/?k=${escaped}`);
      assert.ok(!JSON.stringify(ws.store.getRecentErrors()).includes(escaped));
    } finally {
      ws.cleanup();
    }
  });
});

describe('review A re-check 2: keeping a key (findings 9, 11, 24)', () => {
  it('never moves a withheld key to a new address', () => {
    const ws = createTestWorkspace();
    try {
      const added = ws.store.providers.add({ ...BOX, address: 'http://box.lan:8000' });
      const keysFile = path.join(ws.config.dataDir, 'local-server-keys.json');
      fs.writeFileSync(keysFile, JSON.stringify({ [added.id]: 'sk-old-key-0123456789' }));
      const restarted = new SinkStore(ws.config);
      assert.equal(restarted.providers.getKey(added.id), null);
      restarted.providers.update(added.id, {
        ...BOX,
        address: 'http://elsewhere.lan:8000',
        keepKey: true,
      });
      assert.equal(restarted.providers.getKey(added.id), null);
      assert.ok(!fs.readFileSync(keysFile, 'utf8').includes('sk-old-key'));
    } finally {
      ws.cleanup();
    }
  });

  it('gives a kept key a new version, so an answer from before the move is asked again', () => {
    const ws = createTestWorkspace();
    try {
      const added = ws.store.providers.add({
        ...BOX,
        address: 'http://a.lan:8000',
        key: 'sk-key-0123456789',
      });
      const before = ws.store.providers.get(added.id).keyVersion;
      ws.store.providers.update(added.id, {
        ...BOX,
        address: 'http://b.lan:8000',
        keepKey: true,
        keyVersion: before,
      });
      assert.notEqual(ws.store.providers.get(added.id).keyVersion, before);
      assert.throws(
        () =>
          ws.store.providers.update(added.id, {
            ...BOX,
            address: 'http://c.lan:8000',
            keepKey: true,
            keyVersion: before,
          }),
        /Keep the key/,
      );
    } finally {
      ws.cleanup();
    }
  });

  it('leaves neither the provider nor its key changed when the settings file can not be written', () => {
    const ws = createTestWorkspace();
    try {
      const settingsFile = path.join(ws.config.dataDir, 'settings.json');
      fs.rmSync(settingsFile);
      fs.mkdirSync(settingsFile);
      fs.writeFileSync(path.join(settingsFile, 'block'), '');
      assert.throws(() =>
        ws.store.providers.add({
          ...BOX,
          address: 'http://box.lan:8000',
          key: 'sk-new-0123456789',
        }),
      );
      assert.ok(!ws.store.getSettings().providers.some((p) => p.name === 'Box'));
      const keys = fs.readFileSync(path.join(ws.config.dataDir, 'local-server-keys.json'), 'utf8');
      assert.ok(!keys.includes('sk-new-0123456789'));
    } finally {
      ws.cleanup();
    }
  });
});

describe('review A re-check 2: saved settings (findings 3, 17)', () => {
  const writeSaved = (dataDir: string, change: (s: Record<string, unknown>) => void) => {
    const file = path.join(dataDir, 'settings.json');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    change(saved);
    fs.writeFileSync(file, JSON.stringify(saved));
    return file;
  };
  const copies = (dataDir: string) =>
    fs.readdirSync(dataDir).filter((f) => f.startsWith('settings.json.damaged-')).length;

  it('says so when a readable card lost a damaged part, and keeps a copy', () => {
    const ws = createTestWorkspace();
    try {
      const added = ws.store.providers.add({ ...BOX, address: 'http://box.lan:8000' });
      writeSaved(ws.config.dataDir, (s) => {
        s.providers = (s.providers as Provider[]).map((p) =>
          p.id === added.id ? ({ ...p, formats: 'openai' } as unknown as Provider) : p,
        );
      });
      const restarted = new SinkStore(ws.config);
      assert.ok(restarted.getDataWarnings().some((w) => /could not be read whole/.test(w)));
      assert.equal(copies(ws.config.dataDir), 1);
    } finally {
      ws.cleanup();
    }
  });

  it('says so when the saved providers are null', () => {
    const ws = createTestWorkspace();
    try {
      writeSaved(ws.config.dataDir, (s) => {
        s.providers = null;
      });
      const restarted = new SinkStore(ws.config);
      assert.ok(restarted.getDataWarnings().some((w) => /not a list/.test(w)));
    } finally {
      ws.cleanup();
    }
  });

  it('writes the settings again when only an older field held a sign-in', () => {
    const ws = createTestWorkspace();
    try {
      const file = writeSaved(ws.config.dataDir, (s) => {
        s.litellm = { ...(s.litellm as object), baseUrl: 'http://admin:secret@gw.lan:4000' };
      });
      const restarted = new SinkStore(ws.config);
      assert.ok(restarted.getDataWarnings().some((w) => /user name or password/.test(w)));
      assert.ok(!fs.readFileSync(file, 'utf8').includes('secret'));
    } finally {
      ws.cleanup();
    }
  });
});

describe('review A re-check 2: checks (findings 13 to 16, 22, 25)', () => {
  it('shares the whole check’s read limit between answers read at the same time', async () => {
    // Both model lists send everything at once and end a moment later, so both are read at the same time: together
    // they are more than the whole check may read, each alone is not.
    const body = JSON.stringify({ data: [{ id: 'a', note: 'x'.repeat(4000) }] });
    const box = await standIn((req, res) => {
      if (req.url !== '/v1/models') return json(res, 404, {});
      res.writeHead(200, { 'content-type': 'application/json' });
      res.write(body);
      setTimeout(() => res.end(), 300);
    });
    try {
      const check = await checkProvider(
        provider(box.url, { formats: ['openai', 'anthropic'] }),
        null,
        { maxTotalBytes: 6000 },
      );
      assert.ok(
        check.answers.some((a) => /in all; Sink stopped reading/.test(a.detail ?? '')),
        JSON.stringify(check.answers),
      );
    } finally {
      await box.close();
    }
  });

  it('a Link header or a next link object says the list may be incomplete', async () => {
    const box = await standIn((req, res) => {
      if (req.url === '/v1/models')
        return json(
          res,
          200,
          { data: [{ id: 'a' }] },
          { link: '<http://x/v1/models?p=2>; rel="next"' },
        );
      if (req.url === '/x/v1/models')
        return json(res, 200, { data: [{ id: 'a' }], links: { next: { href: 'http://x/2' } } });
      json(res, 404, {});
    });
    try {
      const one = await checkProvider(provider(box.url), null);
      assert.match(answer(one, LIST)?.detail ?? '', /may be incomplete.*rel="next"/);
      const two = await checkProvider(provider(`${box.url}/x/v1`), null);
      assert.match(answer(two, LIST)?.detail ?? '', /may be incomplete.*links\.next\.href/);
    } finally {
      await box.close();
    }
  });

  it('a side question never decides the key when the model list did not answer', async () => {
    const cloud = await standIn((req, res) => {
      if (req.url === '/v1/models') return; // never answers
      json(res, 401, { error: 'responses refused' });
    });
    const own = await standIn((req, res) => {
      if (req.url === '/metrics') return json(res, 403, { error: 'metrics need admin' });
      if (req.url === '/v1/models') return; // never answers
      json(res, 404, {});
    });
    try {
      const c = await checkProvider(
        provider(`${cloud.url}/v1`, { type: 'cloud' }),
        'sk-0123456789x',
        {
          timeoutMs: 300,
        },
      );
      assert.notEqual(c.status, 'key_not_valid');
      const o = await checkProvider(provider(own.url), 'sk-0123456789x', { timeoutMs: 300 });
      assert.notEqual(o.status, 'key_refused');
    } finally {
      await cloud.close();
      await own.close();
    }
  });

  it('a sign-in page, words without numbers and Prometheus comments alone are not Found', async () => {
    assert.equal(classifyResponsesProbeStatus(200, '<html>Sign in</html>'), null);
    assert.equal(classifyResponsesProbeStatus(204, ''), null);
    const box = await standIn((req, res) => {
      if (req.url === '/v1/models') return json(res, 200, { data: [{ id: 'm' }] });
      if (req.url === '/metrics') return json(res, 200, { message: 'sign in first' });
      if (req.url === '/prom') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        return res.end('# HELP nothing here\n# TYPE nothing gauge\n');
      }
      json(res, 404, {});
    });
    try {
      const words = await checkProvider(provider(box.url), null);
      assert.notEqual(answer(words, 'Live numbers')?.result, 'found');
      const prom = await checkProvider(
        provider(box.url, { stats: { numbersAddress: `${box.url}/prom` } }),
        null,
      );
      assert.notEqual(answer(prom, 'Live numbers')?.result, 'found');
    } finally {
      await box.close();
    }
  });

  it('an answer that is just the word "answer" is read as an answer, not as too big (finding 25)', async () => {
    const box = await standIn((req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end(req.url === '/v1/models' ? 'answer' : 'check');
    });
    try {
      const check = await checkProvider(provider(box.url), null);
      assert.equal(answer(check, LIST)?.detail, 'The answer is not a model list.');
    } finally {
      await box.close();
    }
  });

  it('takes /v1 off the path only, never off a query (finding 22)', () => {
    assert.equal(withoutV1('http://box/path?next=/v1'), 'http://box/path?next=/v1');
    assert.equal(withoutV1('http://box/v1/?a=1'), 'http://box?a=1');
  });
});
