import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_SETTINGS } from '@sink/shared';
import { findInvalidSetting } from '../src/settings-validation.js';
import { SinkStore } from '../src/store.js';
import { createTestWorkspace } from './test-helpers.js';

describe('Step 5: Module settings persistence and validation', () => {
  it('persists Module On/Off and options across restarts, including changing options while Off', () => {
    const env = createTestWorkspace();
    try {
      const store1 = new SinkStore(env.config);
      assert.equal(store1.getSettings().modules.enabled['code-editor'], true);
      assert.equal(store1.getSettings().modules.enabled.run, false);
      assert.equal(store1.getSettings().notifications.moduleFailed, true);

      // Change Run option while Run is Off (MODULES.md)
      store1.updateSettings({ modules: { run: { textSize: 15 } } });
      store1.updateSettings({
        modules: {
          enabled: { 'code-editor': false, run: true },
          codeEditor: { wordWrap: true, textSize: 14 },
          fileExplorer: { showHiddenFiles: false },
        },
        notifications: { moduleFailed: false },
      });

      const store2 = new SinkStore(env.config);
      const loaded = store2.getSettings();
      assert.equal(loaded.modules.enabled['code-editor'], false);
      assert.equal(loaded.modules.enabled.run, true);
      assert.equal(loaded.modules.codeEditor.wordWrap, true);
      assert.equal(loaded.modules.codeEditor.textSize, 14);
      assert.equal(loaded.modules.fileExplorer.showHiddenFiles, false);
      assert.equal(loaded.modules.run.textSize, 15);
      assert.equal(loaded.notifications.moduleFailed, false);

      const reset = store2.resetSettings();
      assert.deepEqual(reset.modules, DEFAULT_SETTINGS.modules);
      assert.equal(reset.notifications.moduleFailed, true);
    } finally {
      env.cleanup();
    }
  });

  it('rejects invalid module settings', () => {
    assert.equal(
      findInvalidSetting({ modules: { enabled: { 'not-a-module': true } } }),
      'modules.enabled',
    );
    assert.equal(
      findInvalidSetting({ modules: { codeEditor: { textSize: 99 } } }),
      'modules.codeEditor',
    );
    assert.equal(
      findInvalidSetting({ modules: { codeEditor: { font: 'Comic Sans' } } }),
      'modules.codeEditor',
    );
    assert.equal(findInvalidSetting({ modules: { preview: { zoom: 10 } } }), 'modules.preview');
    assert.equal(
      findInvalidSetting({ notifications: { moduleFailed: 'yes' } }),
      'notifications.moduleFailed',
    );
    assert.equal(
      findInvalidSetting({
        modules: {
          enabled: { git: false },
          git: { showWorktrees: true, commitMessageSource: 'active' },
          terminal: { textSize: 13, shellIdleMinutes: 0, outputLimitLines: 5000 },
        },
      }),
      null,
    );
  });
});
