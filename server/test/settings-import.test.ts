import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ExportedProvider } from '@sink/shared';
import { settingsPatchProblem } from '../src/settings-validation.js';
import { createTestWorkspace } from './test-helpers.js';

// Import settings with providers (SETTINGS.md "Export and import"; review A re-check, finding 23): the server checks
// every provider before it saves anything, and saves them all at once, so Import never stops half way.

// The workspace holds the LiteLLM its server names already; only the file's names count here.
const mine = (ws: ReturnType<typeof createTestWorkspace>) =>
  ws.store.providers
    .list()
    .filter((p) => p.name !== 'LiteLLM')
    .map((p) => p.name)
    .sort();

const own = (name: string, address: string): ExportedProvider => ({
  name,
  type: 'own',
  formats: ['openai'],
  address,
  localModels: true,
});

describe('Import settings: providers, checked whole', () => {
  it('saves nothing when one provider in the file can not be saved', () => {
    const ws = createTestWorkspace();
    try {
      const before = JSON.stringify(ws.store.providers.list());
      assert.throws(() =>
        ws.store.providers.prepareImport([
          { provider: own('Good', 'http://good:8000') },
          { provider: { ...own('Bad', 'not an address') } },
        ]),
      );
      assert.equal(JSON.stringify(ws.store.providers.list()), before);
    } finally {
      ws.cleanup();
    }
  });

  it('adds and replaces in one save, with the numbers the file holds', () => {
    const ws = createTestWorkspace();
    try {
      const mac = ws.store.providers.add({ ...own('Mac', 'http://mac:8000'), key: 'mac-key' });
      const save = ws.store.providers.prepareImport([
        {
          provider: {
            ...own('Mac', 'http://mac:8000'),
            modelLimits: { qwen: { contextWindow: 32768 } },
          },
          replacesId: mac.id,
          seen: { address: mac.address, keyVersion: mac.keyVersion },
        },
        { provider: own('Laptop', 'http://laptop:8000') },
      ]);
      // Checked, not saved yet.
      assert.deepEqual(mine(ws), ['Mac']);
      save();
      assert.deepEqual(mine(ws), ['Laptop', 'Mac']);
      const after = ws.store.providers.get(mac.id);
      assert.deepEqual(after?.modelLimits, { qwen: { contextWindow: 32768 } });
      assert.equal(ws.store.providers.getKey(mac.id), 'mac-key', 'same address keeps its key');
    } finally {
      ws.cleanup();
    }
  });

  it('stops, saving nothing, when a provider changed since the file was opened', () => {
    const ws = createTestWorkspace();
    try {
      const mac = ws.store.providers.add({ ...own('Mac', 'http://mac:8000'), key: 'mac-key' });
      const seen = { address: mac.address, keyVersion: mac.keyVersion };
      ws.store.providers.update(mac.id, { ...own('Mac', 'http://mac:8000'), key: 'new-key' });
      assert.throws(
        () =>
          ws.store.providers.prepareImport([
            { provider: own('Mac', 'http://mac2:8000'), replacesId: mac.id, seen, keepKey: true },
            { provider: own('Laptop', 'http://laptop:8000') },
          ]),
        (err: Error & { status?: number }) => err.status === 409,
      );
      assert.deepEqual(mine(ws), ['Mac']);
      assert.equal(ws.store.providers.getKey(mac.id), 'new-key');
    } finally {
      ws.cleanup();
    }
  });

  it('a new address asks about the key; the answer goes with the import', () => {
    const ws = createTestWorkspace();
    try {
      const mac = ws.store.providers.add({ ...own('Mac', 'http://mac:8000'), key: 'mac-key' });
      const seen = { address: mac.address, keyVersion: mac.keyVersion };
      const moved = { provider: own('Mac', 'http://mac2:8000'), replacesId: mac.id, seen };
      assert.throws(
        () => ws.store.providers.prepareImport([moved]),
        (err: Error & { code?: string }) => err.code === 'ask_keep_key',
      );
      ws.store.providers.prepareImport([{ ...moved, keepKey: true }])();
      assert.equal(ws.store.providers.get(mac.id).address, 'http://mac2:8000');
      assert.equal(ws.store.providers.getKey(mac.id), 'mac-key');
    } finally {
      ws.cleanup();
    }
  });

  it('never takes a key from the file', () => {
    const ws = createTestWorkspace();
    try {
      assert.throws(() =>
        ws.store.providers.prepareImport([
          { provider: { ...own('Box', 'http://box:8000'), key: 'from-file' } },
        ]),
      );
      assert.deepEqual(mine(ws), []);
    } finally {
      ws.cleanup();
    }
  });

  it('checks the settings change before anything is saved', () => {
    assert.match(
      settingsPatchProblem({ chat: { textSize: 'huge' } }, []) ?? '',
      /Not a valid setting/,
    );
    assert.equal(settingsPatchProblem({ chat: { textSize: 15 } }, []), null);
  });
});
