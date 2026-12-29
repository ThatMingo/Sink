import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { Provider, ProviderCheck } from '@sink/shared';
import { checkProviderListed } from '../src/provider-checks.js';
import { ProviderModels } from '../src/provider-models.js';
import { freePort } from './free-port.js';

// Local-model recovery, PR 9 (item #2): a provider that answers, but whose model list fails for a passing reason (no
// answer in time, the server's own error), keeps its last list, marked as kept. A refused key, a list that answers
// empty and a changed key never bring an old list back.

type Mode =
  'ok' | 'error' | 'slow' | 'refused' | 'empty' | 'forbidden' | 'unavailable' | 'pageTwoFails';

interface Box {
  url: string;
  mode: Mode;
  close: () => Promise<void>;
}

/** A stand-in server: its Anthropic-format list always answers; its OpenAI-format list answers as `mode` says. */
async function box(): Promise<Box> {
  const b = { mode: 'ok' } as Box;
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url?.startsWith('/v1/models') && req.headers['anthropic-version']) {
      res.end(JSON.stringify({ data: [{ id: 'claude-like', type: 'model' }], has_more: false }));
      return;
    }
    if (req.url?.startsWith('/v1/models')) {
      if (b.mode === 'pageTwoFails') {
        if (req.url.includes('after_id')) {
          res.statusCode = 503;
          res.end('{"error":"page two broke"}');
        } else
          res.end(JSON.stringify({ data: [{ id: 'qwen-a' }], has_more: true, last_id: 'qwen-a' }));
      } else if (b.mode === 'forbidden') {
        res.statusCode = 403;
        res.end('{"error":"no"}');
      } else if (b.mode === 'unavailable') {
        res.statusCode = 503;
        res.end('{"error":"busy"}');
      } else if (b.mode === 'error') {
        res.statusCode = 500;
        res.end('{"error":"model list broke"}');
      } else if (b.mode === 'slow') {
        // Never answers: the list's time limit runs out.
      } else if (b.mode === 'refused') {
        res.statusCode = 401;
        res.end('{"error":"no"}');
      } else {
        res.end(
          JSON.stringify({
            data: (b.mode === 'empty' ? [] : ['qwen-a', 'qwen-b']).map((id) => ({ id })),
          }),
        );
      }
      return;
    }
    res.statusCode = 404;
    res.end('{"error":"not here"}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  b.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  b.close = () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
  server.unref();
  return b;
}

const provider = (address: string, n: number): Provider => ({
  id: 'p1',
  name: `Box ${n}`, // a new name each time, so a check isn't shared with the one before
  type: 'own',
  formats: ['openai', 'anthropic'],
  address,
  localModels: true,
});

function service(dir: string, list: () => Provider[], key: () => string | null = () => null) {
  return new ProviderModels({
    dataDir: dir,
    providers: list,
    keyFor: () => key(),
    // A short time limit for the model list, so the "times out" case is quick.
    check: (p: Provider, k: string | null) => checkProviderListed(p, k, { listTimeoutMs: 500 }),
  });
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sink-kept-list-'));
const openai = (c: ProviderCheck) =>
  c.models
    .filter((m) => m.format === 'openai')
    .map((m) => m.id)
    .sort();

describe('local-model recovery PR 9: a model list that fails for now keeps its last models', () => {
  for (const mode of ['error', 'slow'] as const) {
    it(`keeps the last OpenAI list, marked as kept, when that list ${mode === 'error' ? 'answers 500' : 'times out'}`, async () => {
      const dir = tmp();
      const b = await box();
      let p = provider(b.url, 1);
      const models = service(dir, () => [p]);
      const first = await models.check(p);
      assert.equal(first.status, 'online');
      assert.deepEqual(openai(first), ['qwen-a', 'qwen-b']);
      assert.equal(first.keptFrom, undefined);

      b.mode = mode;
      p = provider(b.url, 2);
      const later = await models.check(p);
      assert.ok(!['offline', 'cant_reach', 'not_running'].includes(later.status), later.status);
      assert.deepEqual(openai(later), ['qwen-a', 'qwen-b']);
      assert.ok(later.models.some((m) => m.id === 'claude-like'));
      assert.equal(later.keptFrom, first.checkedAt);

      // Once the list answers again, its new list replaces the kept one.
      b.mode = 'ok';
      p = provider(b.url, 3);
      const back = await models.check(p);
      assert.deepEqual(openai(back), ['qwen-a', 'qwen-b']);
      assert.equal(back.keptFrom, undefined);
      await b.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });
  }

  for (const mode of ['refused', 'empty'] as const) {
    it(`does not keep the list when it ${mode === 'refused' ? 'refuses the key' : 'answers empty'}`, async () => {
      const dir = tmp();
      const b = await box();
      let p = provider(b.url, 1);
      const models = service(dir, () => [p]);
      assert.deepEqual(openai(await models.check(p)), ['qwen-a', 'qwen-b']);
      b.mode = mode;
      p = provider(b.url, 2);
      const later = await models.check(p);
      assert.deepEqual(openai(later), []);
      assert.equal(later.keptFrom, undefined);
      await b.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });
  }

  it('does not keep a list read with another key', async () => {
    const dir = tmp();
    const b = await box();
    let key = 'key-one';
    let p = provider(b.url, 1);
    const models = service(
      dir,
      () => [p],
      () => key,
    );
    assert.deepEqual(openai(await models.check(p)), ['qwen-a', 'qwen-b']);
    b.mode = 'error';
    key = 'key-two';
    p = provider(b.url, 2);
    const later = await models.check(p);
    assert.deepEqual(openai(later), []);
    assert.equal(later.keptFrom, undefined);
    await b.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  // GPT review of the recovery, 4: a real answer without the list (a refused key, an empty list) ends the kept list
  // for good, so no later passing failure brings it back.
  for (const [answer, failure] of [
    ['refused', 'error'],
    ['forbidden', 'unavailable'],
    ['empty', 'error'],
  ] as const) {
    it(`a ${answer} answer ends the kept list: a later ${failure} doesn't bring it back`, async () => {
      const dir = tmp();
      const b = await box();
      let n = 0;
      let p = provider(b.url, ++n);
      const models = service(dir, () => [p]);
      assert.deepEqual(openai(await models.check(p)), ['qwen-a', 'qwen-b']);
      b.mode = answer;
      p = provider(b.url, ++n);
      assert.deepEqual(openai(await models.check(p)), []);
      b.mode = failure;
      p = provider(b.url, n + 1);
      const later = await models.check(p);
      assert.deepEqual(openai(later), []);
      assert.equal(later.keptFrom, undefined);
      await b.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });
  }

  // GPT review of the recovery, 5: a list cut short by a later page that failed for now never replaces the last
  // whole list; it shows what it read, with the rest of the last list, marked as kept.
  it('a later page that fails keeps the last whole list', async () => {
    const dir = tmp();
    const b = await box();
    let n = 0;
    let p = provider(b.url, ++n);
    const models = service(dir, () => [p]);
    const first = await models.check(p);
    assert.deepEqual(openai(first), ['qwen-a', 'qwen-b']);
    b.mode = 'pageTwoFails';
    p = provider(b.url, ++n);
    const cut = await models.check(p);
    assert.deepEqual(openai(cut), ['qwen-a', 'qwen-b']);
    assert.equal(cut.keptFrom, first.checkedAt);
    b.mode = 'error';
    p = provider(b.url, n + 1);
    const later = await models.check(p);
    assert.deepEqual(openai(later), ['qwen-a', 'qwen-b']);
    assert.equal(later.keptFrom, first.checkedAt);
    await b.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // GPT's re-check of the recovery, B and C: one rule for every page of a list. What each page answers is scripted, so
  // every ending is tried on the first page and on a later one, and the saved list is read back as after a restart.
  type Page = { status?: number; body?: unknown; cut?: 'closed' | 'stalled' };
  const page = (ids: string[], more = false, kind?: string): Page => ({
    body: {
      data: ids.map((id) => ({ id, ...(kind ? { type: kind } : {}) })),
      ...(more ? { has_more: true, last_id: ids.at(-1) ?? 'start' } : {}),
    },
  });
  const failing = [500, 503, 429, 408].map((status) => ({
    name: String(status),
    page: { status },
  }));

  /** Saves a whole list of two, checks once with `pages`, then stops the server and reads the saved list again. */
  async function after(pages: Page[]): Promise<{ now: ProviderCheck; offline: ProviderCheck }> {
    let script: Page[] = [page(['one', 'two'])];
    const server = http.createServer((req, res) => {
      const asked = req.url?.includes('after_id') ? 1 : 0;
      const answer: Page | undefined = req.url?.startsWith('/v1/models')
        ? script[asked]
        : { status: 404 };
      if (answer?.cut) {
        // The answer starts and never finishes: its status is known, the rest isn't.
        res.writeHead(answer.status ?? 200, { 'content-length': '100' });
        res.write('{"err"');
        if (answer.cut === 'closed') setTimeout(() => res.destroy(), 20);
        return;
      }
      res.writeHead(answer?.status ?? 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(answer?.body ?? { error: 'no' }));
    });
    // Off later in this test, so not a port the system may give to another test then.
    const port = await freePort();
    await new Promise<void>((r) => server.listen(port, '127.0.0.1', r));
    const dir = tmp();
    const url = `http://127.0.0.1:${port}/v1`;
    const at = (n: number): Provider => ({
      ...provider(url, n),
      formats: ['openai'],
    });
    try {
      assert.deepEqual(openai(await service(dir, () => [at(1)]).check(at(1))), ['one', 'two']);
      script = pages;
      const now = await service(dir, () => [at(2)]).check(at(2));
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
      const offline = await service(dir, () => [at(3)]).check(at(3));
      return { now, offline };
    } finally {
      server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  for (const { name, page: broken } of failing) {
    for (const [where, pages] of [
      ['the first page', [broken]],
      ['page two', [page(['one'], true), broken]],
      ['page two, after a page without chat models', [page(['emb'], true, 'embedding'), broken]],
      ['page two, after an empty page', [page([], true), broken]],
    ] as const) {
      it(`${name} on ${where} keeps the whole last list, also after a restart`, async () => {
        const { now, offline } = await after([...pages]);
        assert.deepEqual(openai(now), ['one', 'two']);
        assert.ok(now.keptFrom);
        assert.deepEqual(openai(offline), ['one', 'two']);
      });
    }
  }

  for (const status of [401, 403]) {
    it(`a key refused (${status}) on page two ends the kept list`, async () => {
      const { now, offline } = await after([page(['one'], true), { status }]);
      assert.deepEqual(openai(now), ['one']);
      assert.equal(now.keptFrom, undefined);
      assert.deepEqual(openai(offline), []);
    });
  }

  // GPT's second re-check: an error's status is its answer, also when its explanation is cut short.
  for (const cut of ['closed', 'stalled'] as const) {
    for (const status of [401, 403, 404]) {
      it(`${status} counts when its explanation is ${cut} partway`, async () => {
        assert.deepEqual(openai((await after([{ status, cut }])).offline), []);
        const { now, offline } = await after([page(['fresh'], true), { status, cut }]);
        assert.deepEqual(openai(now), ['fresh']);
        assert.equal(now.keptFrom, undefined);
        assert.deepEqual(openai(offline), status === 404 ? ['fresh'] : []);
      });
    }
    for (const status of [200, 503]) {
      it(`${status} ${cut} partway keeps the whole last list`, async () => {
        for (const pages of [[{ status, cut }], [page(['fresh'], true), { status, cut }]])
          assert.deepEqual(openai((await after(pages)).offline), ['one', 'two']);
      });
    }
  }

  it('a list too large to read says nothing about the last one', async () => {
    const big = { body: { data: [], pad: 'x'.repeat(40 * 1024 * 1024) } };
    assert.deepEqual(openai((await after([big])).offline), ['one', 'two']);
  });

  it('any other real answer replaces the kept list by what it listed', async () => {
    for (const odd of [{ status: 404 }, { body: { hello: 'there' } }]) {
      assert.deepEqual(openai((await after([odd])).offline), []);
      const { now, offline } = await after([page(['one'], true), odd]);
      assert.deepEqual(openai(now), ['one']);
      assert.deepEqual(openai(offline), ['one'], 'never the model it no longer lists');
    }
    const { now, offline } = await after([page(['one'])]);
    assert.deepEqual([openai(now), openai(offline)], [['one'], ['one']]);
    assert.deepEqual(openai((await after([page(['emb'], false, 'embedding')])).offline), []);
  });

  it('each format follows its own answer, and a model also added by name keeps its listed context size', async () => {
    const dir = tmp();
    let openaiStatus = 200;
    let anthropicStatus = 200;
    const server = http.createServer((req, res) => {
      const anthropic = Boolean(req.headers['anthropic-version']);
      const status = anthropic ? anthropicStatus : openaiStatus;
      res.writeHead(req.url?.startsWith('/v1/models') ? status : 404, {
        'content-type': 'application/json',
      });
      res.end(
        JSON.stringify(
          status === 200
            ? { data: [{ id: anthropic ? 'a1' : 'o1', max_model_len: 65536 }] }
            : { error: 'no' },
        ),
      );
    });
    // Off later in this test, so not a port the system may give to another test then.
    const port = await freePort();
    await new Promise<void>((r) => server.listen(port, '127.0.0.1', r));
    const url = `http://127.0.0.1:${port}/v1`;
    const at = (n: number): Provider => ({ ...provider(url, n), manualModels: ['o1'] });
    let p = at(1);
    const models = service(dir, () => [p]);
    await models.check(p);
    openaiStatus = 503;
    anthropicStatus = 404;
    p = at(2);
    const now = await models.check(p);
    assert.deepEqual(openai(now), ['o1']);
    assert.equal(
      now.models.find((m) => m.id === 'o1' && m.format === 'openai')?.contextWindow,
      65536,
    );
    assert.ok(!now.models.some((m) => m.id === 'a1'));
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    p = at(3);
    const offline = await models.check(p);
    assert.equal(
      offline.models.find((m) => m.id === 'o1' && m.format === 'openai')?.contextWindow,
      65536,
    );
    assert.ok(!offline.models.some((m) => m.id === 'a1'));
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
