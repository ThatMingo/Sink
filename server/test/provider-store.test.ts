import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import {
  exportedProvider,
  type Provider,
  type ProviderCheck,
  type ProviderView,
  type SaveProviderRequest,
} from '@sink/shared';
import { createSinkServer } from '../src/app.js';
import { LiteLLMManager } from '../src/litellm.js';
import { ProviderStore } from '../src/provider-store.js';
import { SinkStore } from '../src/store.js';
import { createMockConnector, createTestWorkspace } from './test-helpers.js';

// PROVIDERS.md "Providers", "Keys and sign-ins"; going public, step 3: Settings → Providers saves providers, keeps
// keys out of the settings, asks before keeping a key for a new address, and keeps the LiteLLM provider's key rules.

const cloud = (over: Partial<SaveProviderRequest> = {}): SaveProviderRequest => ({
  name: 'OpenAI',
  type: 'cloud',
  formats: ['openai'],
  address: 'https://api.openai.com/v1',
  key: 'sk-cloud-1',
  ...over,
});

describe('Settings → Providers, saved', () => {
  it('a provider that could not be saved leaves its kept key at the old address, still used', () => {
    const providers: Provider[] = [];
    let broken = false;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-keys-'));
    const file = path.join(dir, 'local-server-keys.json');
    const store = new ProviderStore(
      {
        readProviders: () => [...providers],
        writeProviders: (next) => {
          if (broken) throw new Error('disk full');
          providers.splice(0, providers.length, ...next);
        },
      },
      file,
      {},
    );
    try {
      const { id, keyVersion } = store.add(cloud());
      broken = true;
      const moved = cloud({ address: 'https://other.example/v1', keepKey: true, keyVersion });
      delete moved.key;
      assert.throws(() => store.update(id, moved), /disk full/);
      assert.equal(store.getKey(id), 'sk-cloud-1');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Numbers key: none unless chosen, and gone with a new address, an import or another choice', () => {
    const ws = createTestWorkspace();
    try {
      const store = ws.store.providers;
      const base = {
        name: 'Box',
        type: 'own' as const,
        formats: [],
        address: 'http://box.lan:9292',
      };
      const own = store.add({ ...base, key: 'sk-server', stats: {} });
      const save = (over: Partial<SaveProviderRequest>) =>
        store.update(own.id, { ...base, ...over });
      assert.equal(store.getNumbersKey(own.id), null, 'a key goes nowhere new by itself');
      save({ stats: { numbersKey: 'server' } });
      assert.equal(store.getNumbersKey(own.id), 'sk-server');

      assert.throws(() => save({ stats: {}, numbersApiKey: 'x' }), /Its own key first/);
      assert.throws(() => save({ stats: { numbersKey: 'all' as 'own' } }), /Not a valid setting/);

      const shown = save({ stats: { numbersKey: 'own' }, numbersApiKey: 'sk-numbers' });
      assert.equal(store.getNumbersKey(own.id), 'sk-numbers');
      assert.ok(shown.numbersKeyVersion);
      assert.equal(store.getKey(own.id), 'sk-server', "the server's key stays its own");
      const settings = path.join(ws.config.dataDir, 'settings.json');
      assert.ok(!JSON.stringify([shown, store.list()]).includes('sk-numbers'));
      assert.ok(!fs.readFileSync(settings, 'utf8').includes('sk-numbers'));
      assert.ok(store.allKeys().includes('sk-numbers'), 'Sink cleans text of it');

      // Kept after a restart, by an edit of something else, and while Server Stats is Off (then never sent).
      const again = new SinkStore(ws.config).providers;
      assert.equal(again.getNumbersKey(own.id), 'sk-numbers');
      save({ name: 'Box' });
      assert.equal(store.getNumbersKey(own.id), 'sk-numbers');
      save({ stats: null });
      assert.equal(store.getNumbersKey(own.id), null);
      save({ stats: store.get(own.id).statsWhenOff });
      assert.equal(store.getNumbersKey(own.id), 'sk-numbers');

      // A settings file neither holds the choice nor makes it, and one with another numbers address ends it.
      const saved = ws.store.getSettings().providers.find((p) => p.id === own.id);
      assert.ok(saved);
      const exported = exportedProvider(saved);
      assert.ok(!JSON.stringify(exported).includes('numbersKey'));
      const importIt = (stats: object, name = 'Box', replaces = true) => {
        const now = store.get(own.id);
        store.prepareImport([
          {
            provider: { ...exported, name, stats },
            ...(replaces
              ? {
                  replacesId: own.id,
                  seen: { address: now.address, keyVersion: now.keyVersion },
                }
              : {}),
          },
        ])();
      };
      importIt({});
      assert.equal(store.getNumbersKey(own.id), 'sk-numbers', 'the choice made here stays');
      importIt({ numbersAddress: 'http://box.lan:1/x', numbersKey: 'server' });
      assert.equal(store.getNumbersKey(own.id), null);
      assert.equal(store.get(own.id).stats?.numbersKey, undefined);
      assert.ok(
        !fs
          .readFileSync(path.join(ws.config.dataDir, 'local-server-keys.json'), 'utf8')
          .includes('sk-numbers'),
      );
      importIt({ numbersKey: 'server' }, 'New', false);
      assert.equal(store.list().find((p) => p.name === 'New')?.stats?.numbersKey, undefined);

      // A new address: chosen again there, also when the server's own key is kept.
      save({ stats: { numbersKey: 'own' }, numbersApiKey: 'sk-numbers-2' });
      const { keyVersion } = store.get(own.id);
      save({ address: 'http://new.lan:9292', keepKey: true, keyVersion });
      assert.equal(store.getKey(own.id), 'sk-server');
      assert.equal(store.getNumbersKey(own.id), null);
      assert.equal(store.get(own.id).stats?.numbersKey, undefined);
      store.remove(own.id);
    } finally {
      ws.cleanup();
    }
  });

  it('adds, edits, orders and removes providers; keys stay out of the settings', () => {
    const ws = createTestWorkspace();
    try {
      const store = ws.store.providers;
      const added = store.add(cloud());
      assert.equal(added.hasKey, true);
      assert.equal(added.localModels, false, 'Local models is Off for a cloud provider');
      const own = store.add({
        name: 'Box',
        type: 'own',
        formats: ['anthropic', 'openai'],
        address: 'http://box.lan:4000/',
      });
      assert.equal(own.localModels, true, 'Local models is On for an own server');
      assert.deepEqual(own.formats, ['openai', 'anthropic'], 'formats in the standard order');
      assert.equal(own.address, 'http://box.lan:4000');

      // The settings file never holds a key; the key file is Sink's alone.
      const dir = ws.config.dataDir;
      assert.ok(!fs.readFileSync(path.join(dir, 'settings.json'), 'utf8').includes('sk-cloud-1'));
      assert.equal(fs.statSync(path.join(dir, 'local-server-keys.json')).mode & 0o777, 0o600);
      assert.equal(store.getKey(added.id), 'sk-cloud-1');

      // The settings list shows them too, the LiteLLM provider first (it was there before).
      const names = ws.store.getSettings().providers.map((p) => p.name);
      assert.deepEqual(names, ['LiteLLM', 'OpenAI', 'Box']);

      // Rename keeps the id; the key stays.
      const renamed = store.update(added.id, cloud({ name: 'My OpenAI', key: undefined }));
      assert.equal(renamed.id, added.id);
      assert.equal(store.getKey(added.id), 'sk-cloud-1');

      assert.deepEqual(
        store.move(own.id, 0).map((p) => p.name),
        ['Box', 'LiteLLM', 'My OpenAI'],
      );
      store.remove(added.id);
      assert.equal(store.getKey(added.id), null);
      assert.deepEqual(
        store.list().map((p) => p.name),
        ['Box', 'LiteLLM'],
      );

      // Saved: a new start reads the same.
      const again = new SinkStore(ws.config).providers.list();
      assert.deepEqual(
        again.map((p) => [p.id, p.name]),
        store.list().map((p) => [p.id, p.name]),
      );
    } finally {
      ws.cleanup();
    }
  });

  it('refuses what PROVIDERS.md rules out', () => {
    const ws = createTestWorkspace();
    try {
      const store = ws.store.providers;
      store.add(cloud());
      assert.throws(() => store.add(cloud({ name: 'openai' })), /already a provider named/);
      assert.throws(() => store.add(cloud({ name: ' ' })), /name/);
      assert.throws(
        () => store.add(cloud({ name: 'Plain', address: 'http://api.example.com/v1' })),
        /https/,
      );
      assert.throws(
        () => store.add(cloud({ name: 'Creds', address: 'https://user:pw@api.example.com' })),
        /sign-in out of the address/,
      );
      assert.throws(() => store.add(cloud({ name: 'NoFormat', formats: [] })), /format/);
      assert.throws(() => store.add(cloud({ name: 'Bad', formats: ['grpc' as never] })), /formats/);
      assert.throws(() => store.add(cloud({ name: 'Ollama', formats: ['ollama'] })), /own server/);
      assert.throws(() => store.add(cloud({ name: 'Stats', stats: {} })), /own servers/);
      assert.throws(() => store.add(cloud({ name: 'Long', key: 'k'.repeat(5000) })), /key/);
      // Model names added by hand: trimmed, no doubles.
      const own = store.add({
        name: 'Box',
        type: 'own',
        formats: ['openai'],
        address: 'http://box:8000',
        manualModels: [' qwen ', 'qwen', '', 'gemma'],
      });
      assert.deepEqual(own.manualModels, ['qwen', 'gemma']);
    } finally {
      ws.cleanup();
    }
  });

  it('asks whether to keep the key when the address changes, and sends nothing before the answer', () => {
    const ws = createTestWorkspace();
    try {
      const store = ws.store.providers;
      const p = store.add(cloud());
      const moved = cloud({ address: 'https://other.example.com/v1', key: undefined });
      assert.throws(
        () => store.update(p.id, moved),
        (err: Error & { status?: number; code?: string }) =>
          err.status === 409 && err.code === 'ask_keep_key',
      );
      assert.equal(store.get(p.id).address, 'https://api.openai.com/v1', 'nothing saved yet');
      const keyVersion = store.get(p.id).keyVersion;
      store.update(p.id, { ...moved, keepKey: true, keyVersion });
      assert.equal(store.getKey(p.id), 'sk-cloud-1');
      // A kept key gets a new version (review A re-check 2, finding 9): the next answer names that one.
      store.update(p.id, {
        ...moved,
        address: 'https://third.example.com/v1',
        keepKey: false,
        keyVersion: store.get(p.id).keyVersion,
      });
      assert.equal(store.getKey(p.id), null);
      assert.equal(store.get(p.id).hasKey, false);
      // A new key with the new address needs no question.
      store.update(p.id, { ...moved, address: 'https://api.openai.com/v1', key: 'sk-new' });
      assert.equal(store.getKey(p.id), 'sk-new');
    } finally {
      ws.cleanup();
    }
  });

  it('Server Stats is On or Off per own server; rows wait while Off and go with a removed server (step 12)', () => {
    const ws = createTestWorkspace();
    try {
      const req = {
        name: 'Box',
        type: 'own' as const,
        formats: ['openai' as const],
        address: 'http://box:8000',
        key: 'box-key',
      };
      const own = ws.store.providers.add({ ...req, stats: {} });
      assert.deepEqual(ws.store.providers.get(own.id).stats, {});
      const row = {
        id: 'r1',
        name: 'Requests',
        value: { field: 'requests' },
        extras: [],
        format: 'num' as const,
        style: 'number' as const,
        scale: {},
      };
      ws.store.updateSettings({ serverStats: { rows: { [own.id]: [row] } } });
      // A numbers address is checked; a server type from before step 12 is no setting any more.
      assert.throws(
        () =>
          ws.store.providers.update(own.id, {
            ...req,
            stats: { numbersAddress: 'not an address' },
          }),
        /numbers address/,
      );
      ws.store.providers.update(own.id, {
        ...req,
        stats: { numbersAddress: 'http://box:9100/metrics' },
      });
      assert.deepEqual(ws.store.providers.get(own.id).stats, {
        numbersAddress: 'http://box:9100/metrics',
      });
      // Off keeps its rows for when it is turned on again, and keeps the key.
      ws.store.providers.update(own.id, { ...req, stats: null });
      assert.equal(ws.store.providers.get(own.id).stats, undefined);
      assert.equal(ws.store.providers.getKey(own.id), 'box-key');
      // Off keeps the typed addresses, also over a restart and other edits, until it is On again.
      ws.store.providers.update(own.id, { ...req, name: 'Box 2' });
      const kept = { numbersAddress: 'http://box:9100/metrics' };
      const restarted = new SinkStore(ws.config).providers.get(own.id);
      assert.deepEqual(restarted.statsWhenOff, kept);
      assert.equal(restarted.stats, undefined);
      ws.store.providers.update(own.id, { ...req, stats: restarted.statsWhenOff });
      assert.deepEqual(ws.store.providers.get(own.id).stats, kept);
      assert.equal(ws.store.providers.get(own.id).statsWhenOff, undefined);
      ws.store.providers.update(own.id, { ...req, stats: null });
      assert.equal(ws.store.getSettings().serverStats.rows[own.id]?.length, 1);
      // Cloud services have no Server Stats.
      assert.throws(
        () =>
          ws.store.providers.add({
            name: 'Cloud',
            type: 'cloud',
            formats: ['openai'],
            address: 'https://api.example.com/v1',
            stats: {},
          }),
        /your own servers/,
      );
      // A removed server's rows go with it.
      ws.store.providers.remove(own.id);
      assert.equal(ws.store.getSettings().serverStats.rows[own.id], undefined);
    } finally {
      ws.cleanup();
    }
  });
});

describe('Settings → Providers, web addresses', () => {
  it('lists without keys, shows a key only on its own, checks with the right key', async () => {
    const keys: Array<string | null> = [];
    const gateway = http.createServer((req, res) => {
      keys.push(req.headers.authorization ?? null);
      res.setHeader('content-type', 'application/json');
      if (req.url === '/v1/models') res.end(JSON.stringify({ data: [{ id: 'm1' }] }));
      else {
        res.statusCode = 404;
        res.end('{}');
      }
    });
    await new Promise<void>((r) => gateway.listen(0, '127.0.0.1', r));
    const gatewayUrl = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`;
    const ws = createTestWorkspace({
      litellm: { ...createTestWorkspace().config.litellm, baseUrl: gatewayUrl, apiKey: 'sk-gw' },
    });
    const litellm = new LiteLLMManager(ws.config, ws.store);
    const sink = createSinkServer({
      config: ws.config,
      store: ws.store,
      litellm,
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
      const api = (p: string, init: RequestInit = {}) =>
        fetch(`${base}/api${p}`, { ...init, headers });

      // Without signing in: nothing.
      assert.equal((await fetch(`${base}/api/providers`)).status, 401);

      const made = await api('/providers', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Own box',
          type: 'own',
          formats: ['openai'],
          address: gatewayUrl,
          key: 'sk-own-box',
        }),
      });
      assert.equal(made.status, 200, await made.clone().text());
      const { provider } = (await made.json()) as { provider: ProviderView };
      const listText = await (await api('/providers')).text();
      assert.ok(!listText.includes('sk-own-box') && !listText.includes('sk-gw'));
      const settingsText = await (await api('/settings')).text();
      assert.ok(!settingsText.includes('sk-own-box'));

      const shown = await api(`/providers/${provider.id}/key`);
      assert.equal(shown.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await shown.json(), { key: 'sk-own-box' });

      // The LiteLLM that the server named: its key is one like any other, and its check uses it.
      const { providers } = (await (await api('/providers')).json()) as {
        providers: ProviderView[];
      };
      const lite = providers.find((p) => p.name === 'LiteLLM')!;
      assert.deepEqual(await (await api(`/providers/${lite.id}/key`)).json(), { key: 'sk-gw' });
      keys.length = 0;
      const liteCheck = (await (await api(`/providers/${lite.id}/check`)).json()) as ProviderCheck;
      assert.equal(liteCheck.status, 'online');
      assert.ok(keys.includes('Bearer sk-gw'));

      keys.length = 0;
      const ownCheck = (await (
        await api(`/providers/${provider.id}/check`)
      ).json()) as ProviderCheck;
      assert.deepEqual(
        ownCheck.models.map((m) => m.id),
        ['m1'],
      );
      // Only its own key went; the model list was asked once more without any key (Mac test: whether the list tests
      // the key at all).
      assert.ok(keys.filter((k) => k !== null).every((k) => k === 'Bearer sk-own-box'));
      assert.equal(keys.filter((k) => k === null).length, 1);

      // The latest check of every provider, for the model picker (step 4): no new check while they are fresh.
      keys.length = 0;
      const latest = (await (await api('/providers/models')).json()) as {
        checks: ProviderCheck[];
      };
      assert.deepEqual(
        latest.checks.map((c) => c.providerId).sort(),
        [lite.id, provider.id].sort(),
      );
      assert.equal(keys.length, 0);
      assert.equal(
        (await api('/providers/models?fresh=1')).headers.get('cache-control'),
        'no-store',
      );

      // A changed address asks about the key, with a word the screen can act on.
      const ask = await api(`/providers/${provider.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: 'Own box',
          type: 'own',
          formats: ['openai'],
          address: 'http://127.0.0.1:9',
        }),
      });
      assert.equal(ask.status, 409);
      const asked = (await ask.json()) as { code?: string; keyVersion?: string };
      assert.equal(asked.code, 'ask_keep_key');
      // The question names the key it is about, so an answer can only keep that key (review A re-check).
      assert.equal(asked.keyVersion, provider.keyVersion);
      assert.ok(asked.keyVersion);

      const bad = await api('/providers', {
        method: 'POST',
        body: JSON.stringify({
          name: 'X',
          type: 'cloud',
          formats: ['openai'],
          address: 'http://x',
        }),
      });
      assert.equal(bad.status, 400);
      assert.match(((await bad.json()) as { error: string }).error, /https/);

      assert.equal((await api(`/providers/${provider.id}`, { method: 'DELETE' })).status, 200);
      assert.equal((await api(`/providers/${provider.id}/check`)).status, 404);
    } finally {
      await new Promise<void>((r) => sink.server.close(() => r()));
      await new Promise<void>((r) => {
        gateway.closeAllConnections();
        gateway.close(() => r());
      });
      ws.cleanup();
    }
  });
});
