import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cleanProviders, exportedProvider } from '@sink/shared';
import { SinkStore } from '../src/store.js';
import { createTestWorkspace } from './test-helpers.js';

// Local-model recovery, plan PR 2 (docs/WORK/local-models/RECOVERY-PLAN.md; PROVIDERS.md "What a model can do"): the
// user says per model, in Settings → Models, whether it thinks, which thinking levels it takes and whether it reads
// pictures. Saved with the model's numbers, read back after a new start, carried by Export and Import, and cleared by
// Reset. A model nobody set says nothing (unknown). Each test failed on master before this change.

function withBox(run: (ws: ReturnType<typeof createTestWorkspace>, id: string) => void) {
  const ws = createTestWorkspace();
  try {
    const own = ws.store.providers.add({
      name: 'Box',
      type: 'own',
      formats: ['openai', 'anthropic'],
      address: 'http://box.lan:4000',
    });
    run(ws, own.id);
  } finally {
    ws.cleanup();
  }
}

describe('Settings → Models: what a model can do', () => {
  it('saves Thinks, Levels and Sees images with the numbers, and reads them back after a new start', () =>
    withBox((ws, id) => {
      const store = ws.store.providers;
      store.setModelLimits(id, 'qwen', { contextWindow: 65536 });
      store.setModelLimits(id, 'qwen', {
        thinks: true,
        thinkingLevels: ['high', 'off', 'low'],
        seesImages: false,
      });
      const expected = {
        qwen: {
          contextWindow: 65536,
          thinks: true,
          thinkingLevels: ['off', 'low', 'high'],
          seesImages: false,
        },
      };
      assert.deepEqual(store.get(id).modelLimits, expected, 'levels kept in their usual order');
      assert.deepEqual(new SinkStore(ws.config).providers.get(id).modelLimits, expected);
    }));

  it('an untouched model says nothing, and null sets a field back to unknown', () =>
    withBox((ws, id) => {
      const store = ws.store.providers;
      assert.equal(store.get(id).modelLimits, undefined);
      store.setModelLimits(id, 'qwen', {
        thinks: false,
        seesImages: true,
        thinkingLevels: ['low'],
      });
      store.setModelLimits(id, 'qwen', { thinks: null, thinkingLevels: null });
      assert.deepEqual(store.get(id).modelLimits, { qwen: { seesImages: true } });
      store.setModelLimits(id, 'qwen', { seesImages: null });
      assert.equal(
        store.get(id).modelLimits,
        undefined,
        'nothing left: the model is unknown again',
      );
    }));

  it('Reset clears them with the numbers', () =>
    withBox((ws, id) => {
      const store = ws.store.providers;
      store.setModelLimits(id, 'qwen', { contextWindow: 4096, thinks: true, seesImages: true });
      store.setModelLimits(id, 'qwen', null);
      assert.equal(store.get(id).modelLimits, undefined);
    }));

  it('refuses what is not on, off or a known level', () =>
    withBox((ws, id) => {
      const store = ws.store.providers;
      assert.throws(
        () => store.setModelLimits(id, 'qwen', { thinks: 'yes' }),
        /on, off or not set/,
      );
      assert.throws(
        () => store.setModelLimits(id, 'qwen', { seesImages: 1 }),
        /on, off or not set/,
      );
      assert.throws(
        () => store.setModelLimits(id, 'qwen', { thinkingLevels: ['low', 'turbo'] }),
        /Thinking levels are some of Off, Low, Medium, High, XHigh, Max/,
      );
      assert.throws(
        () => store.setModelLimits(id, 'qwen', { thinkingLevels: 'low' }),
        /Thinking levels/,
      );
      assert.equal(store.get(id).modelLimits, undefined, 'nothing saved');
    }));

  it('Export and Import carry them, and an imported file is read leniently', () =>
    withBox((ws, id) => {
      const store = ws.store.providers;
      store.setModelLimits(id, 'qwen', {
        thinks: true,
        thinkingLevels: ['low', 'medium'],
        seesImages: true,
      });
      const saved = store.list().find((p) => p.id === id)!;
      const file = JSON.parse(JSON.stringify(exportedProvider(saved)));
      const [read] = cleanProviders([{ ...file, id: 'import' }])!;
      assert.deepEqual(read.modelLimits, {
        qwen: { thinks: true, thinkingLevels: ['low', 'medium'], seesImages: true },
      });
      // A hand-edited file: unknown levels and words that aren't true or false are left out.
      const [odd] = cleanProviders([
        {
          ...file,
          id: 'import',
          modelLimits: {
            qwen: { thinks: 'yes', thinkingLevels: ['turbo', 'max'], seesImages: false },
          },
        },
      ])!;
      assert.deepEqual(odd.modelLimits, { qwen: { thinkingLevels: ['max'], seesImages: false } });
      // Import replaces the saved provider with the file's.
      const save = store.prepareImport([
        {
          provider: { ...file, modelLimits: { qwen: { thinks: false } } },
          replacesId: id,
          seen: { address: saved.address, keyVersion: saved.keyVersion },
        },
      ]);
      save();
      assert.deepEqual(store.get(id).modelLimits, { qwen: { thinks: false } });
    }));
});
