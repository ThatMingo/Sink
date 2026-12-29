import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { THEME_COLOR_ROLES, type SinkTheme } from '@sink/shared';
import { SinkStore } from '../src/store.js';
import { createTestWorkspace } from './test-helpers.js';

// APP-BASICS.md "Appearance" and "Themes".

const theme = (name: string, kind: 'light' | 'dark'): SinkTheme => ({
  name,
  kind,
  colors: Object.fromEntries(THEME_COLOR_ROLES.map((r) => [r, '#123456'])),
});

describe('Settings → Appearance', () => {
  it('Appearance is System by default and both themes are Default', () => {
    const ws = createTestWorkspace();
    try {
      const a = ws.store.getSettings().appearance;
      assert.equal(a.theme, 'system');
      assert.equal(a.lightTheme, 'Default');
      assert.equal(a.darkTheme, 'Default');
    } finally {
      ws.cleanup();
    }
  });

  it('loaded themes are kept on disk, and the same name replaces the earlier theme', () => {
    const ws = createTestWorkspace();
    try {
      ws.store.saveTheme(theme('Night', 'dark'));
      const res = ws.store.saveTheme({ ...theme('night', 'dark'), corners: 'square' });
      assert.equal(res.replaced, true);
      assert.equal(ws.store.listThemes().length, 1);
      const again = new SinkStore(ws.config);
      assert.equal(again.listThemes()[0].corners, 'square');
    } finally {
      ws.cleanup();
    }
  });

  it('removing a chosen theme puts the built-in theme of its kind back; Restore defaults keeps loaded themes', () => {
    const ws = createTestWorkspace();
    try {
      ws.store.saveTheme(theme('Paper', 'light'));
      ws.store.updateSettings({ appearance: { lightTheme: 'Paper' } });
      ws.store.resetSettings();
      assert.equal(
        ws.store.listThemes().length,
        1,
        'Reset all settings never removes loaded themes',
      );
      ws.store.updateSettings({ appearance: { lightTheme: 'Paper' } });
      const res = ws.store.removeTheme('Paper');
      assert.equal(res.settings?.appearance.lightTheme, 'Default');
      assert.equal(ws.store.listThemes().length, 0);
    } finally {
      ws.cleanup();
    }
  });

  it('the settings never hold a theme, only its name', () => {
    const ws = createTestWorkspace();
    try {
      ws.store.saveTheme(theme('Night', 'dark'));
      ws.store.updateSettings({ appearance: { darkTheme: 'Night' } });
      assert.equal(JSON.stringify(ws.store.getSettings()).includes('#123456'), false);
    } finally {
      ws.cleanup();
    }
  });
});
