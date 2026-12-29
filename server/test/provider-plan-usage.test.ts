import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { CLOUD_PRESETS, cleanProviders, type Provider } from '@sink/shared';
import type { ProviderFetch } from '../src/provider-checks.js';
import { ProviderPlanUsage } from '../src/provider-plan-usage.js';
import { createTestWorkspace } from './test-helpers.js';

// CHAT.md "Usage" (owner, 2026-12-20): a provider added as a ready-made service that says how much of its plan is left
// (OpenCode Go) shows that in the Usage Panel. Asked only when the panel opens or Refresh, with the provider's key, only
// at the provider's own address; kept for that key only.

const GO = CLOUD_PRESETS.find((p) => p.service === 'opencode-go');
const USAGE_URL = 'https://opencode.ai/inference/go/v1/usage';

const goProvider = (over: Partial<Provider> = {}): Provider => ({
  id: 'go-1',
  name: 'OpenCode Go',
  type: 'cloud',
  formats: ['openai'],
  address: GO?.address ?? '',
  localModels: false,
  service: 'opencode-go',
  ...over,
});

const answer = {
  usage: {
    rolling: { status: 'ok', percent: 30, resetsAt: '2027-01-01T15:00:00.000Z' },
    weekly: { status: 'rate-limited', percent: 100, resetsAt: '2027-01-04T00:00:00.000Z' },
    monthly: { status: 'ok', percent: 50, resetsAt: '2027-02-01T00:00:00.000Z' },
  },
};

interface Asked {
  url: string;
  headers: Record<string, string>;
  redirect: string;
}

function fakeFetch(
  reply: (url: string) => { status: number; body: string },
  asked: Asked[],
): ProviderFetch {
  return (url, init) => {
    asked.push({ url, headers: init.headers, redirect: init.redirect });
    const { status, body } = reply(url);
    return Promise.resolve({
      status,
      headers: { get: () => null },
      text: () => Promise.resolve(body),
    });
  };
}

function setup(
  opts: {
    providers?: () => Provider[];
    key?: () => string | null;
    reply?: (url: string) => { status: number; body: string };
    dataDir?: string;
    now?: () => number;
  } = {},
) {
  const dataDir = opts.dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'sink-plan-usage-'));
  const asked: Asked[] = [];
  const usage = new ProviderPlanUsage({
    dataDir,
    providers: opts.providers ?? (() => [goProvider()]),
    keyFor: () => (opts.key ? opts.key() : 'sk-go-key-123456'),
    fetchImpl: fakeFetch(
      opts.reply ?? (() => ({ status: 200, body: JSON.stringify(answer) })),
      asked,
    ),
    now: opts.now ?? (() => Date.parse('2027-01-01T12:00:00.000Z')),
  });
  return { usage, asked, dataDir };
}

describe('Usage Panel: what a provider’s service says of its plan', () => {
  it('OpenCode Go is a ready-made that says how much is left', () => {
    assert.ok(GO, 'OpenCode Go is in the ready-made list');
    assert.equal(GO.format, 'openai');
    assert.equal(GO.address, 'https://opencode.ai/inference/go/v1');
  });

  it('asks the documented address with the key and reads the three limits', async () => {
    const { usage, asked } = setup();
    const checked = await usage.ask();
    assert.deepEqual(checked, { 'go-1': 'answered' });
    assert.equal(asked.length, 1);
    assert.equal(asked[0].url, USAGE_URL);
    assert.equal(asked[0].headers.authorization, 'Bearer sk-go-key-123456');
    assert.equal(asked[0].redirect, 'manual', 'a redirect is never followed with the key');
    const now = usage.current(goProvider());
    assert.ok(now);
    assert.equal(now.reportedAt, '2027-01-01T12:00:00.000Z');
    assert.deepEqual(now.limits, [
      { label: '5-hour limit', percent: 30, resetsAt: '2027-01-01T15:00:00.000Z' },
      { label: 'Weekly limit', percent: 100, resetsAt: '2027-01-04T00:00:00.000Z' },
      { label: 'Monthly limit', percent: 50, resetsAt: '2027-02-01T00:00:00.000Z' },
    ]);
  });

  it('asks only providers added as the service, never one with the same address but no record of it', async () => {
    const custom = goProvider({ id: 'custom', service: undefined });
    const { usage, asked } = setup({ providers: () => [custom] });
    assert.deepEqual(await usage.ask(), {});
    assert.equal(asked.length, 0);
    assert.equal(usage.current(custom), null);
  });

  it('says why when the service refuses, and keeps the last numbers for the same key', async () => {
    let status = 200;
    const { usage } = setup({ reply: () => ({ status, body: JSON.stringify(answer) }) });
    await usage.ask();
    status = 401;
    assert.deepEqual(await usage.ask(), { 'go-1': 'key-refused' });
    status = 403;
    assert.deepEqual(await usage.ask(), { 'go-1': 'no-plan' });
    status = 500;
    assert.deepEqual(await usage.ask(), { 'go-1': 'no-answer' });
    assert.equal(usage.current(goProvider())?.limits.length, 3, 'the last answer stays');
  });

  it('an answer that is not the documented one is no answer', async () => {
    const { usage } = setup({ reply: () => ({ status: 200, body: '<html>sign in</html>' }) });
    assert.deepEqual(await usage.ask(), { 'go-1': 'no-answer' });
    assert.equal(usage.current(goProvider()), null);
  });

  it('asks nothing without a key, or while the address waits for the owner’s OK', async () => {
    const none = setup({ key: () => null });
    assert.deepEqual(await none.usage.ask(), { 'go-1': 'no-key' });
    assert.equal(none.asked.length, 0);
  });

  it('another key is another account: the old numbers never show for it', async () => {
    let key = 'sk-go-key-123456';
    const { usage } = setup({ key: () => key });
    await usage.ask();
    assert.ok(usage.current(goProvider()));
    key = 'sk-go-key-other-999';
    assert.equal(usage.current(goProvider()), null);
  });

  it('an answer that comes after the key changed is not kept for the new key', async () => {
    let key = 'sk-go-key-123456';
    const asked: Asked[] = [];
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-plan-usage-'));
    const usage = new ProviderPlanUsage({
      dataDir,
      providers: () => [goProvider()],
      keyFor: () => key,
      fetchImpl: (url, init) => {
        asked.push({ url, headers: init.headers, redirect: init.redirect });
        key = 'sk-go-key-other-999';
        return Promise.resolve({
          status: 200,
          headers: { get: () => null },
          text: () => Promise.resolve(JSON.stringify(answer)),
        });
      },
    });
    assert.deepEqual(await usage.ask(), { 'go-1': 'no-answer' });
    assert.equal(usage.current(goProvider()), null);
  });

  it('keeps the last answer after a restart, and drops a limit whose reset time has passed', async () => {
    const first = setup();
    await first.usage.ask();
    const later = setup({
      dataDir: first.dataDir,
      now: () => Date.parse('2027-01-02T00:00:00.000Z'),
    });
    const now = later.usage.current(goProvider());
    assert.ok(now);
    assert.deepEqual(
      now.limits.map((l) => l.label),
      ['Weekly limit', 'Monthly limit'],
      'the 5-hour limit reset at 15:00 and is no longer known',
    );
    assert.equal(later.asked.length, 0, 'reading the kept answer asks nothing');
  });

  it('a provider moved off the service’s address loses the service', () => {
    const [kept] = cleanProviders([{ ...goProvider() }]) ?? [];
    assert.equal(kept.service, 'opencode-go');
    const [moved] = cleanProviders([{ ...goProvider(), address: 'https://example.com/v1' }]) ?? [];
    assert.equal(moved.service, undefined);
    const [own] = cleanProviders([{ ...goProvider(), type: 'own' }]) ?? [];
    assert.equal(own.service, undefined);
  });
});

describe('Settings → Providers: the ready-made service is a record of the owner’s choice', () => {
  it('is kept from Add, never set by an edit, and goes when the address moves', () => {
    const ws = createTestWorkspace();
    try {
      const store = ws.store.providers;
      const req = {
        name: 'OpenCode Go',
        type: 'cloud' as const,
        formats: ['openai' as const],
        address: 'https://opencode.ai/inference/go/v1',
        key: 'sk-go-key-123456',
      };
      const added = store.add({ ...req, service: 'opencode-go' });
      assert.equal(added.service, 'opencode-go');
      // A rename keeps it.
      assert.equal(
        store.update(added.id, { ...req, name: 'Go', key: undefined }).service,
        'opencode-go',
      );
      // An edit can't set it.
      assert.throws(
        () => store.update(added.id, { ...req, key: undefined, service: 'opencode-go' }),
        /service/,
      );
      // Moving the address off the service's own drops it (the key stays only after the owner's answer).
      const moved = store.update(added.id, {
        ...req,
        address: 'https://example.com/v1',
        key: 'sk-other-key-123456',
      });
      assert.equal(moved.service, undefined);
      // A custom address can't claim the service.
      assert.throws(
        () =>
          store.add({
            ...req,
            name: 'Fake Go',
            address: 'https://example.org/v1',
            service: 'opencode-go',
          }),
        /ready-made/,
      );
      // An unknown service is refused.
      assert.throws(
        () =>
          store.add({
            ...req,
            name: 'Other',
            service: 'something' as unknown as 'opencode-go',
          }),
        /service/,
      );
    } finally {
      ws.cleanup();
    }
  });
});
