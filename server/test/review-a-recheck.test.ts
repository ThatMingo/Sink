import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { savedSettingsHaveSignIn, withoutV1 } from '@sink/shared';
import { keyProblem } from '../src/provider-settings.js';
import { SinkStore } from '../src/store.js';
import { createTestWorkspace } from './test-helpers.js';

// GPT's re-check of review A (2026-12-10): the parts the first round left open, and the two new findings.

describe('review A re-check: addresses', () => {
  it('takes /v1 off the path only, never off the computer name (finding 22)', () => {
    assert.equal(withoutV1('http://box.lan:4000/v1/'), 'http://box.lan:4000');
    assert.equal(withoutV1('https://gw.example.com/api/V1'), 'https://gw.example.com/api');
    assert.equal(withoutV1('http://v1'), 'http://v1');
    assert.equal(withoutV1('http://v1/'), 'http://v1');
    assert.equal(withoutV1('http://user@v1'), 'http://user@v1');
    assert.equal(withoutV1('http://box.lan:4000'), 'http://box.lan:4000');
  });

  it('finds a sign-in in every saved address (finding 17)', () => {
    assert.equal(savedSettingsHaveSignIn({}), false);
    assert.equal(savedSettingsHaveSignIn({ litellm: { baseUrl: 'http://u:p@gw.lan:4000' } }), true);
    assert.equal(
      savedSettingsHaveSignIn({
        providers: [{ address: 'http://box.lan', stats: { dashboardAddress: 'http://a:b@x' } }],
      }),
      true,
    );
    assert.equal(
      savedSettingsHaveSignIn({
        providers: [{ address: 'http://box.lan', stats: { numbersAddress: 'http://box.lan/m' } }],
      }),
      false,
    );
  });
});

describe('review A re-check: keys', () => {
  it('takes only printable characters without spaces as a key (finding 18)', () => {
    assert.equal(keyProblem('sk-abc_123.XYZ/+=~'), null);
    for (const bad of ['sk abc', 'ské', 'sk\u0000x', 'sk\tx', 'ключ'])
      assert.ok(keyProblem(bad), JSON.stringify(bad));
  });

  it('refuses a key with a space and a keepKey that is not yes or no when adding (finding 18)', () => {
    const ws = createTestWorkspace();
    try {
      const base = { name: 'Box', type: 'own' as const, formats: ['openai' as const] };
      assert.throws(() =>
        ws.store.providers.add({ ...base, address: 'http://box.lan:8000', key: 'sk bad key' }),
      );
      assert.throws(
        () =>
          ws.store.providers.add({
            ...base,
            address: 'http://box.lan:8000',
            keepKey: 'yes' as unknown as boolean,
          }),
        /yes or no/,
      );
    } finally {
      ws.cleanup();
    }
  });

  it('leaves the key in use unchanged when the key file can not be written (finding 11)', () => {
    const ws = createTestWorkspace();
    try {
      const added = ws.store.providers.add({
        name: 'Box',
        type: 'own',
        formats: ['openai'],
        address: 'http://box.lan:8000',
        key: 'sk-first-key-0123456789',
      });
      const keysFile = path.join(ws.config.dataDir, 'local-server-keys.json');
      fs.rmSync(keysFile);
      fs.mkdirSync(keysFile);
      fs.writeFileSync(path.join(keysFile, 'block'), '');
      assert.throws(() =>
        ws.store.providers.update(added.id, {
          name: 'Box',
          type: 'own',
          formats: ['openai'],
          address: 'http://box.lan:8000',
          key: 'sk-second-key-0123456789',
        }),
      );
      assert.equal(ws.store.providers.getKey(added.id), 'sk-first-key-0123456789');
    } finally {
      ws.cleanup();
    }
  });

  it('gives each saved key a version that changes with the key, and keeps it over a restart (finding 18)', () => {
    const ws = createTestWorkspace();
    try {
      const req = {
        name: 'Box',
        type: 'own' as const,
        formats: ['openai' as const],
        address: 'http://box.lan:8000',
      };
      const added = ws.store.providers.add({ ...req, key: 'sk-first-key-0123456789' });
      const first = ws.store.providers.get(added.id).keyVersion;
      assert.ok(first);
      assert.equal(new SinkStore(ws.config).providers.get(added.id).keyVersion, first);
      ws.store.providers.update(added.id, { ...req, key: 'sk-second-key-0123456789' });
      const second = ws.store.providers.get(added.id).keyVersion;
      assert.ok(second && second !== first);
      // "Keep the key?" answered for the first key doesn't keep the second.
      const moved = { ...req, address: 'http://elsewhere.lan:8000' };
      assert.throws(
        () => ws.store.providers.update(added.id, { ...moved, keepKey: true, keyVersion: first }),
        (err: Error & { code?: string; extra?: Record<string, string> }) =>
          err.code === 'ask_keep_key' && err.extra?.keyVersion === second,
      );
      ws.store.providers.update(added.id, { ...moved, keepKey: true, keyVersion: second });
      assert.equal(ws.store.providers.getKey(added.id), 'sk-second-key-0123456789');
    } finally {
      ws.cleanup();
    }
  });
});
