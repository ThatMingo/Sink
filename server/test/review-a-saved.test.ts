import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { Provider } from '@sink/shared';
import { SinkStore } from '../src/store.js';
import { createTestWorkspace } from './test-helpers.js';

// GPT's review A (2026-12-10), findings 2 and 3: Reset all settings and a damaged settings file never lose a
// provider the user made.

const readSettings = (dataDir: string) =>
  JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')) as {
    providers: Provider[];
  };

describe('review A: saved providers are never lost', () => {
  it('Reset all settings keeps every provider as it is, the LiteLLM the server named too (finding 2)', () => {
    const ws = createTestWorkspace();
    try {
      const [gateway] = ws.store.providers.list();
      ws.store.providers.update(gateway.id, {
        name: 'My gateway',
        type: 'own',
        formats: ['openai'],
        address: 'http://gw.lan:4000',
        key: 'sk-mine',
        manualModels: ['by-hand'],
      });
      const [after, ...others] = ws.store.resetSettings().providers;
      assert.equal(others.length, 0);
      assert.equal(after.id, gateway.id, 'same card');
      assert.equal(after.name, 'My gateway');
      assert.equal(after.address, 'http://gw.lan:4000');
      assert.deepEqual(after.formats, ['openai']);
      assert.deepEqual(after.manualModels, ['by-hand']);
      assert.equal(ws.store.providers.getKey(gateway.id), 'sk-mine');
    } finally {
      ws.cleanup();
    }
  });

  it('leaves out a provider it can not read, says so and keeps a copy of the file (finding 3)', () => {
    const ws = createTestWorkspace();
    try {
      const box = ws.store.providers.add({
        name: 'Box',
        type: 'own',
        formats: ['openai'],
        address: 'http://box.lan:8000',
        stats: {},
      });
      const cloud = ws.store.providers.add({
        name: 'Cloud',
        type: 'cloud',
        formats: ['openai'],
        address: 'https://api.example.com/v1',
      });
      const file = path.join(ws.config.dataDir, 'settings.json');
      const saved = readSettings(ws.config.dataDir);
      saved.providers = saved.providers.map((p) =>
        p.id === cloud.id ? ({ ...p, name: '' } as Provider) : p,
      );
      fs.writeFileSync(file, JSON.stringify(saved));

      const restarted = new SinkStore(ws.config);
      const ids = restarted.getSettings().providers.map((p) => p.id);
      assert.ok(ids.includes(box.id));
      assert.ok(!ids.includes(cloud.id));
      const warning = restarted.getDataWarnings().find((w) => /could not be read/.test(w));
      assert.match(warning ?? '', /One provider/);
      const copies = fs
        .readdirSync(ws.config.dataDir)
        .filter((f) => f.startsWith('settings.json.damaged-'));
      assert.equal(copies.length, 1);
      const copy = fs.readFileSync(path.join(ws.config.dataDir, copies[0]), 'utf8');
      assert.ok(copy.includes(cloud.id), 'the copy still holds the card Sink could not read');
    } finally {
      ws.cleanup();
    }
  });

  it('says so and keeps a copy when the saved providers are not a list (re-check, finding 3)', () => {
    const ws = createTestWorkspace();
    try {
      const file = path.join(ws.config.dataDir, 'settings.json');
      const saved = readSettings(ws.config.dataDir) as unknown as Record<string, unknown>;
      saved.providers = { broken: true };
      fs.writeFileSync(file, JSON.stringify(saved));
      const restarted = new SinkStore(ws.config);
      assert.ok(restarted.getDataWarnings().some((w) => /not a list/.test(w)));
      assert.equal(
        fs.readdirSync(ws.config.dataDir).filter((f) => f.startsWith('settings.json.damaged-'))
          .length,
        1,
      );
    } finally {
      ws.cleanup();
    }
  });
});
