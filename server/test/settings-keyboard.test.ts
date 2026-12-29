import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SinkStore } from '../src/store.js';
import { findInvalidSetting } from '../src/settings-validation.js';
import { createTestWorkspace } from './test-helpers.js';

// APP-BASICS.md "Keyboard shortcuts": Settings → Keyboard keeps the user's own shortcuts.

describe('Settings → Keyboard', () => {
  it('keeps only the changed shortcuts, across a restart', () => {
    const ws = createTestWorkspace();
    try {
      assert.deepEqual(ws.store.getSettings().keyboard.shortcuts, {});
      ws.store.updateSettings({
        keyboard: { shortcuts: { settings: ['Alt+Shift+KeyK'], 'new-session': [] } },
      });
      const again = new SinkStore(ws.config);
      assert.deepEqual(again.getSettings().keyboard.shortcuts, {
        settings: ['Alt+Shift+KeyK'],
        'new-session': [],
      });
      ws.store.updateSettings({ keyboard: { shortcuts: {} } });
      assert.deepEqual(ws.store.getSettings().keyboard.shortcuts, {});
    } finally {
      ws.cleanup();
    }
  });

  it('refuses unknown commands and shortcuts it can not read', () => {
    assert.equal(
      findInvalidSetting({ keyboard: { shortcuts: { settings: ['Alt+Shift+KeyK'] } } }),
      null,
    );
    assert.ok(findInvalidSetting({ keyboard: { shortcuts: { nope: ['Alt+KeyK'] } } }));
    assert.ok(findInvalidSetting({ keyboard: { shortcuts: { settings: ['KeyK'] } } }));
    assert.ok(findInvalidSetting({ keyboard: { shortcuts: { settings: 'Alt+KeyK' } } }));
  });
});
