// LiteLLM named by the server (LITELLM_BASE_URL, LITELLM_API_KEY) only makes the first provider of a new Sink
// (PROVIDERS.md "Keys and sign-ins"; owner, 2026-12-27). After that it is a provider like any other.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { Provider } from '@sink/shared';
import type { SinkConfig } from '../src/config.js';
import { ProviderModels } from '../src/provider-models.js';
import { SinkStore } from '../src/store.js';
import { createTestWorkspace } from './test-helpers.js';

const at = (config: SinkConfig, baseUrl: string, apiKey: string): SinkConfig => ({
  ...config,
  litellm: { ...config.litellm, baseUrl, apiKey },
});

/** What an older Sink left behind: the server's LiteLLM, marked, with a role and a limit of its own. */
const marked: Provider = {
  id: 'lite-id',
  name: 'My gateway',
  type: 'own',
  formats: ['openai', 'anthropic'],
  address: 'http://gw.lan:4000',
  localModels: true,
  modelLimits: { m1: { contextWindow: 5000 } },
  ...({ oldLiteLLMPath: true, setByServer: true } as object),
};

/** A Sink of its own whose data folder an older Sink wrote. */
function older(saved: object, files: Record<string, unknown> = {}) {
  const ws = createTestWorkspace();
  const write = (name: string, value: unknown) =>
    fs.writeFileSync(path.join(ws.dataDir, name), JSON.stringify(value));
  fs.rmSync(path.join(ws.dataDir, 'local-server-keys.json'), { force: true });
  write('settings.json', saved);
  for (const [name, value] of Object.entries(files)) write(name, value);
  const read = (name: string) => fs.readFileSync(path.join(ws.dataDir, name), 'utf8');
  return { ...ws, read };
}

describe('LiteLLM named by the server', () => {
  it('makes the first provider of a new Sink, with the key in Sink’s own key file', () => {
    const ws = createTestWorkspace();
    try {
      const [lite, ...others] = ws.store.providers.list();
      assert.equal(others.length, 0);
      assert.deepEqual(
        [lite.name, lite.type, lite.address],
        ['LiteLLM', 'own', 'http://127.0.0.1:4000'],
      );
      assert.equal(lite.hasKey, true);
      assert.equal(ws.store.providers.getKey(lite.id), 'sk-litellm-test-key');
      const file = path.join(ws.dataDir, 'local-server-keys.json');
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
      assert.ok(
        !fs.readFileSync(path.join(ws.dataDir, 'settings.json'), 'utf8').includes('sk-litellm'),
      );
    } finally {
      ws.cleanup();
    }
  });

  it('is changed and removed like any other, and no later start brings it or its key back', () => {
    const ws = createTestWorkspace();
    try {
      const [lite] = ws.store.providers.list();
      ws.store.providers.update(lite.id, { ...lite, stats: null, key: null });
      const other = at(ws.config, 'http://other.lan:4000', 'sk-other');
      let again = new SinkStore(other);
      assert.equal(again.providers.get(lite.id).address, lite.address);
      assert.equal(again.providers.getKey(lite.id), null, 'a removed key stays removed');
      again.providers.remove(lite.id);
      again = new SinkStore(other);
      assert.deepEqual(again.providers.list(), []);
      assert.deepEqual(again.resetSettings().providers, []);
    } finally {
      ws.cleanup();
    }
  });

  it('asks before its key goes to another address, and sends it nowhere until then', async () => {
    const heard: Array<string | undefined> = [];
    const server = http.createServer((req, res) => {
      heard.push(req.headers.authorization);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ data: [{ id: 'm1' }] }));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const ws = createTestWorkspace();
    try {
      const { providers } = ws.store;
      const [lite] = providers.list();
      const moved = { ...lite, address };
      assert.throws(() => providers.update(lite.id, moved), /key/i);
      assert.equal(
        providers.get(lite.id).address,
        lite.address,
        'nothing is saved without an answer',
      );
      const models = new ProviderModels({
        dataDir: ws.dataDir,
        providers: () => ws.store.getSettings().providers,
        keyFor: (p) => providers.getKey(p.id),
      });
      const { keyVersion } = lite;
      providers.update(lite.id, { ...moved, keepKey: false, keyVersion });
      await models.check(providers.get(lite.id));
      assert.ok(heard.length > 0);
      assert.ok(
        heard.every((h) => !h?.includes('sk-litellm-test-key')),
        String(heard),
      );
      assert.equal(models.harnessProviders()[0]?.key, null);
    } finally {
      server.close();
      ws.cleanup();
    }
  });
});

describe('The LiteLLM an older Sink marked as the server’s', () => {
  it('becomes a normal provider: same id, name and limits, and the key comes along once', () => {
    const ws = older({ providers: [marked] });
    try {
      const config = at(ws.config, 'http://gw.lan:4000/v1', 'sk-server');
      let store = new SinkStore(config);
      const [lite] = store.providers.list();
      assert.deepEqual(
        [lite.id, lite.name, lite.address],
        ['lite-id', 'My gateway', marked.address],
      );
      assert.deepEqual(lite.modelLimits, marked.modelLimits);
      assert.equal(store.providers.getKey('lite-id'), 'sk-server');
      assert.ok(!/oldLiteLLMPath|setByServer/.test(ws.read('settings.json')), 'the marks are gone');
      // Removed in Settings, the server's key doesn't come back at the next start.
      store.providers.update('lite-id', { ...lite, stats: null, key: null });
      store = new SinkStore(config);
      assert.equal(store.providers.getKey('lite-id'), null);
    } finally {
      ws.cleanup();
    }
  });

  it('keeps the key at an address the owner said yes to, and gets none at one that still waited', () => {
    const elsewhere = { ...marked, address: 'http://moved.lan:4000' };
    for (const [yes, key] of [
      ['http://moved.lan:4000', 'sk-server'],
      ['http://third.lan:4000', null],
      [undefined, null],
    ] as const) {
      const ws = older(
        { providers: [elsewhere] },
        yes ? { 'litellm-key-address.json': { address: yes } } : {},
      );
      try {
        const store = new SinkStore(at(ws.config, 'http://gw.lan:4000', 'sk-server'));
        assert.equal(store.providers.getKey('lite-id'), key, String(yes));
        assert.equal(store.providers.get('lite-id').address, elsewhere.address);
      } finally {
        ws.cleanup();
      }
    }
  });

  it('is moved again when Sink stopped after the key was saved and before the settings were', () => {
    const ws = older({ providers: [marked] });
    try {
      const config = at(ws.config, 'http://gw.lan:4000', 'sk-server');
      new SinkStore(config);
      fs.writeFileSync(
        path.join(ws.dataDir, 'settings.json'),
        JSON.stringify({ providers: [marked] }),
      );
      const store = new SinkStore(config);
      assert.equal(store.providers.getKey('lite-id'), 'sk-server');
      assert.ok(!ws.read('settings.json').includes('oldLiteLLMPath'));
    } finally {
      ws.cleanup();
    }
  });
});
