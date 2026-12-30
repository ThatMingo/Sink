import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { cleanProviders, type Provider, type ProviderCheck } from '@sink/shared';
import { checkProviderListed } from '../src/provider-checks.js';
import { ProviderModels } from '../src/provider-models.js';
import { createTestWorkspace } from './test-helpers.js';

// Going public, step 4 (PROVIDERS.md "Models"): each provider's last list kept and shown offline when it can't be
// reached (review A, finding 21), the checks at launch, every minute and for the picker, and the per-format
// **Only models starting with** filter.

interface Box {
  url: string;
  models: string[];
  close: () => Promise<void>;
}

/** A stand-in OpenAI-compatible server that lists `models`. */
async function openAIBox(models: string[]): Promise<Box> {
  const box = { models } as Box;
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/v1/models') {
      res.end(JSON.stringify({ data: box.models.map((id) => ({ id })) }));
      return;
    }
    res.statusCode = 404;
    res.end('{"error":"not here"}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  box.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  box.close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  server.unref();
  return box;
}

function own(address: string, extra: Partial<Provider> = {}): Provider {
  return {
    id: 'p1',
    name: 'Box',
    type: 'own',
    formats: ['openai'],
    address,
    localModels: true,
    ...extra,
  };
}

function service(dataDir: string, list: () => Provider[], extra = {}) {
  return new ProviderModels({
    dataDir,
    providers: list,
    keyFor: () => null,
    ...extra,
  });
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sink-provider-models-'));
const ids = (c: ProviderCheck) => c.models.map((m) => m.id);

describe('step 4: a provider that cannot be reached keeps its last list (finding 21)', () => {
  it('shows the last list as offline, also after Sink restarts, and replaces it once the list works again', async () => {
    const dir = tmp();
    const box = await openAIBox(['qwen-a', 'qwen-b']);
    let provider = own(box.url);
    const models = service(dir, () => [provider]);
    const first = await models.check(provider);
    assert.equal(first.status, 'online');
    assert.deepEqual(ids(first), ['qwen-a', 'qwen-b']);
    assert.equal(first.keptFrom, undefined);
    await box.close();

    // Change the provider so the check isn't shared with the one before.
    provider = { ...provider, name: 'Box 2' };
    const off = await models.check(provider);
    assert.ok(['offline', 'cant_reach', 'not_running'].includes(off.status), off.status);
    assert.deepEqual(ids(off), ['qwen-a', 'qwen-b']);
    assert.equal(off.keptFrom, first.checkedAt);

    // A new start reads the list from the data folder.
    const again = service(dir, () => [provider]);
    const offAfterRestart = await again.check(provider);
    assert.deepEqual(ids(offAfterRestart), ['qwen-a', 'qwen-b']);
    assert.ok(offAfterRestart.keptFrom);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('never shows a list from another address, nor for a provider that answers', async () => {
    const dir = tmp();
    const box = await openAIBox(['qwen-a']);
    const provider = own(box.url);
    const models = service(dir, () => [provider]);
    await models.check(provider);
    await box.close();
    const moved = own('http://127.0.0.1:9/v1');
    const off = await service(dir, () => [moved]).check(moved);
    assert.deepEqual(ids(off), []);
    assert.equal(off.keptFrom, undefined);

    // A refused key: the provider answers, so its models are what it says now (none), not the old list.
    const refusing = http.createServer((_req, res) => {
      res.statusCode = 401;
      res.setHeader('content-type', 'application/json');
      res.end('{"error":"no"}');
    });
    await new Promise<void>((r) => refusing.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(refusing.address() as AddressInfo).port}/v1`;
    const kept = path.join(dir, 'provider-models.json');
    const saved = JSON.parse(fs.readFileSync(kept, 'utf8')) as {
      providers: Record<string, { address: string }>;
    };
    saved.providers.p1.address = url.replace(/\/v1$/, '');
    fs.writeFileSync(kept, JSON.stringify(saved));
    const p = own(url);
    const refused = await service(dir, () => [p]).check(p);
    // No key was sent, so none was refused: the card says that it is missing.
    assert.equal(refused.status, 'key_missing');
    assert.deepEqual(ids(refused), []);
    await new Promise<void>((r) => refusing.close(() => r()));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('keeps a format whose list failed this time, and drops providers no longer in Settings', async () => {
    const dir = tmp();
    let listed: Record<string, Array<{ id: string; format: 'openai' | 'anthropic' }>> = {
      openai: [{ id: 'o1', format: 'openai' }],
      anthropic: [{ id: 'a1', format: 'anthropic' }],
    };
    let status: ProviderCheck['status'] = 'online';
    const check: typeof checkProviderListed = async (provider) => ({
      check: {
        providerId: provider.id,
        status,
        answers: [],
        models: [],
        checkedAt: new Date().toISOString(),
      },
      listed: status === 'online' ? listed : {},
    });
    let providers = [own('http://box.lan:8000', { formats: ['openai', 'anthropic'] })];
    const models = service(dir, () => providers, { check });
    await models.check(providers[0]);
    listed = { openai: [{ id: 'o2', format: 'openai' }] };
    providers = [{ ...providers[0], name: 'Box 2' }];
    await models.check(providers[0]);
    status = 'offline';
    providers = [{ ...providers[0], name: 'Box 3' }];
    const off = await models.check(providers[0]);
    assert.deepEqual(ids(off).sort(), ['a1', 'o2']);

    const other = own('http://other.lan:8000', { id: 'p2', name: 'Other' });
    providers = [other];
    status = 'online';
    await models.check(other);
    const file = JSON.parse(fs.readFileSync(path.join(dir, 'provider-models.json'), 'utf8')) as {
      providers: Record<string, unknown>;
    };
    assert.deepEqual(Object.keys(file.providers), ['p2']);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('step 4: Only models starting with', () => {
  it('offers only the models that start with one of the beginnings, per format; models added by name always', async () => {
    const box = await openAIBox(['mac/qwen', 'mac-oai/qwen', 'pc-oai/llama', 'pc/llama']);
    const provider = own(box.url, {
      modelPrefixes: { openai: ['mac-oai/', 'pc-oai/'], anthropic: ['mac/'] },
      manualModels: ['extra-model'],
    });
    const dir = tmp();
    const check = await service(dir, () => [provider]).check(provider);
    assert.deepEqual(ids(check), ['mac-oai/qwen', 'pc-oai/llama', 'extra-model']);
    await box.close();

    // The filter also applies to the last list, when it changed while the provider was offline.
    const narrower = { ...provider, modelPrefixes: { openai: ['pc-oai/'] } };
    const off = await service(dir, () => [narrower]).check(narrower);
    assert.deepEqual(ids(off), ['pc-oai/llama', 'extra-model']);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('is saved per format for own servers, refused for cloud services, with the reason', () => {
    const ws = createTestWorkspace();
    try {
      const base = {
        name: 'Gateway',
        type: 'own' as const,
        formats: ['openai' as const, 'anthropic' as const],
        address: 'http://gw.lan:4000',
      };
      const added = ws.store.providers.add({
        ...base,
        modelPrefixes: { openai: [' mac-oai/ ', 'pc-oai/', 'pc-oai/'], anthropic: [] },
      });
      assert.deepEqual(added.modelPrefixes, { openai: ['mac-oai/', 'pc-oai/'] });

      // Left out keeps the filters; an empty list takes a format's filter away.
      const renamed = ws.store.providers.update(added.id, { ...base, name: 'Gateway 2' });
      assert.deepEqual(renamed.modelPrefixes, { openai: ['mac-oai/', 'pc-oai/'] });
      const cleared = ws.store.providers.update(added.id, {
        ...base,
        modelPrefixes: { openai: [] },
      });
      assert.equal(cleared.modelPrefixes, undefined);

      assert.throws(
        () =>
          ws.store.providers.update(added.id, {
            ...base,
            modelPrefixes: { openai: Array.from({ length: 11 }, (_, i) => `p${i}/`) },
          }),
        /At most 10/,
      );
      assert.throws(
        () =>
          ws.store.providers.update(added.id, { ...base, modelPrefixes: { openai: ['a\u0007'] } }),
        /printable/,
      );
      assert.throws(
        () =>
          ws.store.providers.update(added.id, {
            ...base,
            modelPrefixes: { openai: ['x'.repeat(101)] },
          }),
        /at most 100/,
      );
      assert.throws(
        () =>
          ws.store.providers.update(added.id, {
            ...base,
            modelPrefixes: { gopher: ['x'] } as never,
          }),
        /modelPrefixes/,
      );
      assert.throws(
        () =>
          ws.store.providers.add({
            name: 'Cloud',
            type: 'cloud',
            formats: ['openai'],
            address: 'https://api.example.com/v1',
            modelPrefixes: { openai: ['gpt-'] },
          }),
        /own servers/,
      );
    } finally {
      ws.cleanup();
    }
  });

  it('reads saved filters leniently: bad beginnings, unknown formats and cloud services are left out', () => {
    const [p, c] = cleanProviders([
      {
        id: 'a',
        name: 'A',
        type: 'own',
        address: 'http://a.lan',
        formats: ['openai'],
        modelPrefixes: { openai: ['ok/', 3, 'bad\u0001', ' ok/ '], gopher: ['x'] },
      },
      {
        id: 'c',
        name: 'C',
        type: 'cloud',
        address: 'https://c.example.com',
        formats: ['openai'],
        modelPrefixes: { openai: ['gpt-'] },
      },
    ]) as Provider[];
    assert.deepEqual(p.modelPrefixes, { openai: ['ok/'] });
    assert.equal(c.modelPrefixes, undefined);
  });
});

describe('step 4: when providers are checked', () => {
  const counting = (now: () => number = Date.now) => {
    const calls: string[] = [];
    const check: typeof checkProviderListed = async (provider) => {
      calls.push(provider.id);
      await new Promise((r) => setTimeout(r, 20));
      return {
        check: {
          providerId: provider.id,
          status: provider.type === 'own' ? 'online' : 'connected',
          answers: [],
          models: [],
          checkedAt: new Date(now()).toISOString(),
        },
        listed: {},
      };
    };
    return { calls, check };
  };
  const cloud: Provider = {
    id: 'c1',
    name: 'Cloud',
    type: 'cloud',
    formats: ['openai'],
    address: 'https://api.example.com/v1',
    localModels: false,
  };

  it('checks every provider at launch, then only own servers every minute', async () => {
    const dir = tmp();
    const { calls, check } = counting();
    const models = service(dir, () => [own('http://box.lan:8000'), cloud], { check });
    const stop = models.start(60);
    await new Promise((r) => setTimeout(r, 150));
    stop();
    assert.ok(calls.includes('c1'));
    assert.equal(calls.filter((id) => id === 'c1').length, 1);
    assert.ok(calls.filter((id) => id === 'p1').length >= 2, calls.join(','));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('gives the latest checks, checking again what is too old or changed, and shares a running check', async () => {
    const dir = tmp();
    let time = Date.parse('2026-12-10T12:00:00Z');
    const { calls, check } = counting(() => time);
    let providers = [own('http://box.lan:8000'), cloud];
    const models = service(dir, () => providers, { check, now: () => new Date(time) });
    // Two asks at once: one check each.
    await Promise.all([models.latestChecks(), models.latestChecks()]);
    assert.deepEqual([...calls].sort(), ['c1', 'p1']);

    // Not too old: no new check.
    await models.latestChecks(30_000);
    assert.equal(calls.length, 2);

    // Older than the picker allows: checked again.
    time += 31_000;
    await models.latestChecks(30_000);
    assert.equal(calls.length, 4);

    // A changed provider is checked again whatever its age.
    providers = [{ ...providers[0], name: 'Box 2' }, cloud];
    const checks = await models.latestChecks();
    assert.equal(calls.length, 5);
    assert.deepEqual(
      checks.map((c) => c.providerId),
      ['p1', 'c1'],
    );
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('an edit reaches the agents at once, before the next check (logic audit, G6)', () => {
  it('removed and added names, and the filter, over the list the server gave', async () => {
    const dir = tmp();
    const box = await openAIBox(['qwen-a', 'llama-b']);
    let provider = own(box.url, { manualModels: ['old-name'] });
    const models = service(dir, () => [provider]);
    const names = () => models.harnessProviders()[0].models.openai?.map((m) => m.name);
    await models.check(provider);
    assert.deepEqual(names(), ['qwen-a', 'llama-b', 'old-name']);

    provider = own(box.url, { manualModels: ['new-name'] });
    assert.deepEqual(names(), ['qwen-a', 'llama-b', 'new-name']);
    provider = own(box.url, { modelPrefixes: { openai: ['qwen'] } });
    assert.deepEqual(names(), ['qwen-a']);
    provider = own(box.url);
    assert.deepEqual(names(), ['qwen-a', 'llama-b'], 'a wider filter brings the models back');

    // The same while the server is off: the last list stays, with the edit applied.
    await box.close();
    await models.check(provider);
    provider = own(box.url, { manualModels: ['new-name'] });
    assert.deepEqual(names(), ['qwen-a', 'llama-b', 'new-name']);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
