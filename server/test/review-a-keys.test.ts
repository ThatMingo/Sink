import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import type { Provider } from '@sink/shared';
import { readJsonKeepingDamaged } from '../src/data-files.js';
import { checkProvider } from '../src/provider-checks.js';
import { containsKey, hideKey, keyMayGoTo, withoutKey } from '../src/provider-keys.js';
import { SinkStore } from '../src/store.js';
import { createTestWorkspace } from './test-helpers.js';

// GPT's review A (2026-12-10), the key findings: a key goes only to its provider's own scheme, computer and port,
// never along a redirect, never into ordinary answers or warnings, and never to an address it wasn't given for.

interface Seen {
  url: string;
  auth: string | null;
}

/** A stand-in server: `routes` maps "METHOD /path" to an answer. */
async function standIn(
  routes: Record<
    string,
    () => { status: number; body?: unknown; headers?: Record<string, string> }
  >,
) {
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    seen.push({ url: req.url ?? '', auth: req.headers.authorization ?? null });
    const route = routes[`${req.method} ${(req.url ?? '').split('?')[0]}`];
    req.resume();
    req.on('end', () => {
      const answer = route ? route() : { status: 404, body: { error: 'Not found' } };
      res.writeHead(answer.status, { 'content-type': 'application/json', ...answer.headers });
      res.end(answer.body === undefined ? '' : JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    seen,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

const KEY = 'sk-review-a-0123456789';

describe('review A: one rule for keys', () => {
  it('sends a key only to the same scheme, computer and port', () => {
    assert.equal(keyMayGoTo('http://box:8000/v1/models', 'http://box:8000/v1'), true);
    assert.equal(keyMayGoTo('http://box:8040/metrics', 'http://box:8000'), false);
    assert.equal(keyMayGoTo('https://box:8000/x', 'http://box:8000'), false);
    assert.equal(keyMayGoTo('http://other:8000/x', 'http://box:8000'), false);
  });

  it('finds and removes a key as typed, inside a web address, and a short key only as a whole word (finding 4)', () => {
    const odd = 'sk-a/b+c=d-0123456789';
    assert.equal(
      hideKey(`to https://x/?k=${encodeURIComponent(odd)} and ${odd}`, odd),
      'to https://x/?k=[key removed] and [key removed]',
    );
    // A short key could be part of any word, so text holding it is withheld whole (re-check, finding 4).
    assert.equal(hideKey('error 401 for key 4011', '4011'), '(Hidden: the text held the key.)');
    assert.equal(hideKey('model x40112', '4011'), '(Hidden: the text held the key.)');
    assert.equal(hideKey('HTTP 401', '4011'), 'HTTP 401');
    assert.equal(containsKey('HTTP 401', '4011'), false);
    // Every way a key can be written into an address counts.
    const spaced = 'sk key/with space 0123456789';
    for (const form of [
      encodeURIComponent(spaced),
      encodeURI(spaced),
      encodeURIComponent(encodeURIComponent(spaced)),
      encodeURIComponent(spaced).replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase()),
    ])
      assert.equal(containsKey(`https://x/?k=${form}`, spaced), true, form);
    // Line breaks stay (a server's message reads as it was written); other control characters don't.
    assert.equal(hideKey('line one\nline\u0007two', null), 'line one\nline two');
    assert.ok(hideKey('x'.repeat(600), null).endsWith('… (shortened)'));
    assert.deepEqual(
      withoutKey({ a: `model-${KEY}`, b: ['m1', `${KEY}`], c: 3, [KEY]: 'x' }, KEY),
      { b: ['m1'], c: 3 },
    );
  });

  it('leaves a model name that holds the key out of a check (finding 4)', async () => {
    const box = await standIn({
      'GET /v1/models': () => ({
        status: 200,
        body: { data: [{ id: 'good' }, { id: `echo-${KEY}` }] },
      }),
    });
    try {
      const p: Provider = {
        id: 'p1',
        name: 'Box',
        type: 'own',
        formats: ['openai'],
        address: box.url,
        localModels: true,
      };
      const check = await checkProvider(p, KEY);
      assert.deepEqual(
        check.models.map((m) => m.id),
        ['good'],
      );
      assert.ok(!JSON.stringify(check).includes(KEY));
    } finally {
      await box.close();
    }
  });

  it('never quotes a broken data file in its warning (finding 5)', () => {
    const ws = createTestWorkspace();
    try {
      const file = path.join(ws.config.dataDir, 'broken.json');
      fs.writeFileSync(file, KEY);
      const warnings: string[] = [];
      readJsonKeepingDamaged(
        file,
        {},
        () => true,
        (m) => warnings.push(m),
      );
      assert.equal(warnings.length, 1);
      assert.match(warnings[0], /not valid JSON/);
      assert.ok(!warnings[0].includes(KEY));
    } finally {
      ws.cleanup();
    }
  });

  it('keeps the provider keys out of the diagnostics too (finding 5)', () => {
    const ws = createTestWorkspace();
    try {
      ws.store.providers.add({
        name: 'Cloud',
        type: 'cloud',
        formats: ['openai'],
        address: 'https://api.example.com/v1',
        key: KEY,
      });
      ws.store.recordError('test', `the server said: bad key ${KEY}`);
      assert.ok(!JSON.stringify(ws.store.getRecentErrors()).includes(KEY));
    } finally {
      ws.cleanup();
    }
  });
});

describe('review A: a key stays with the address it was given for', () => {
  it('withholds a key whose provider moved without the answer being saved (finding 11)', () => {
    const ws = createTestWorkspace();
    try {
      const added = ws.store.providers.add({
        name: 'Box',
        type: 'own',
        formats: ['openai'],
        address: 'http://box.lan:8000',
        key: KEY,
      });
      const keysFile = path.join(ws.config.dataDir, 'local-server-keys.json');
      const saved = JSON.parse(fs.readFileSync(keysFile, 'utf8')) as Record<string, unknown>;
      assert.equal((saved.$addresses as Record<string, string>)[added.id], 'http://box.lan:8000');

      // Sink stopped after saving the new address and before the key's answer: the key file still says box.lan.
      const settingsFile = path.join(ws.config.dataDir, 'settings.json');
      const settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as {
        providers: Provider[];
      };
      settings.providers = settings.providers.map((p) =>
        p.id === added.id ? { ...p, address: 'http://elsewhere.lan:8000' } : p,
      );
      fs.writeFileSync(settingsFile, JSON.stringify(settings));
      const restarted = new SinkStore(ws.config);
      assert.equal(restarted.providers.getKey(added.id), null);
      assert.equal(restarted.providers.get(added.id).hasKey, false);
      // A new key belongs to the new address.
      restarted.providers.update(added.id, {
        name: 'Box',
        type: 'own',
        formats: ['openai'],
        address: 'http://elsewhere.lan:8000',
        key: 'sk-new-key-0123456789',
      });
      assert.equal(restarted.providers.getKey(added.id), 'sk-new-key-0123456789');
    } finally {
      ws.cleanup();
    }
  });

  it('withholds a key saved without its address record; the owner enters it again (re-check)', () => {
    const ws = createTestWorkspace();
    try {
      const added = ws.store.providers.add({
        name: 'Box',
        type: 'own',
        formats: ['openai'],
        address: 'http://box.lan:8000',
      });
      const keysFile = path.join(ws.config.dataDir, 'local-server-keys.json');
      fs.writeFileSync(keysFile, JSON.stringify({ [added.id]: KEY }));
      const restarted = new SinkStore(ws.config);
      assert.equal(restarted.providers.getKey(added.id), null);
      assert.equal(restarted.providers.get(added.id).hasKey, false);
      restarted.providers.update(added.id, {
        name: 'Box',
        type: 'own',
        formats: ['openai'],
        address: 'http://box.lan:8000',
        key: KEY,
      });
      assert.equal(restarted.providers.getKey(added.id), KEY);
    } finally {
      ws.cleanup();
    }
  });
});

describe('review A: no sign-in inside an address (finding 17)', () => {
  it('refuses a user name or password in every address, and takes old ones out with a warning', () => {
    const ws = createTestWorkspace();
    try {
      const withSignIn = 'http://admin:secret@box.lan:9000/dash';
      assert.throws(
        () =>
          ws.store.providers.add({
            name: 'Box',
            type: 'own',
            formats: ['openai'],
            address: 'http://box.lan:8000',
            stats: {
              numbersAddress: 'http://box.lan:8000/m',
              dashboardAddress: withSignIn,
            },
          }),
        /sign-in/,
      );
      assert.throws(
        () => ws.store.updateSettings({ litellm: { baseUrl: 'http://u:p@gw.lan:4000' } } as never),
        /./,
      );

      // A file from before: the sign-in is taken out on start, and Sink says so.
      const settingsFile = path.join(ws.config.dataDir, 'settings.json');
      const settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as {
        providers: Provider[];
      };
      settings.providers.push({
        id: 'old-box',
        name: 'Old box',
        type: 'own',
        formats: [],
        address: 'http://box.lan:8000',
        localModels: true,
        stats: { dashboardAddress: withSignIn },
      });
      fs.writeFileSync(settingsFile, JSON.stringify(settings));
      const restarted = new SinkStore(ws.config);
      const box = restarted.getSettings().providers.find((p) => p.id === 'old-box');
      assert.equal(box?.stats?.dashboardAddress, 'http://box.lan:9000/dash');
      assert.ok(!fs.readFileSync(settingsFile, 'utf8').includes('secret'));
      assert.ok(restarted.getDataWarnings().some((w) => /user name or password/.test(w)));
    } finally {
      ws.cleanup();
    }
  });
});
