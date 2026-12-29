import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  eventMatches,
  formatShortcut,
  isValidShortcut,
  reservedShortcutWarning,
  resolveShortcuts,
  shortcutConflict,
  shortcutFromEvent,
  toCodeMirrorKey,
} from '../src/shortcuts.js';

// APP-BASICS.md "Keyboard shortcuts"; SINK-WEB.md §7 (web-safe defaults, still editable in Settings → Keyboard).

const press = (
  code: string,
  mods: { ctrl?: boolean; alt?: boolean; shift?: boolean; meta?: boolean } = {},
) => ({
  code,
  ctrlKey: Boolean(mods.ctrl),
  altKey: Boolean(mods.alt),
  shiftKey: Boolean(mods.shift),
  metaKey: Boolean(mods.meta),
});

describe('keyboard shortcuts', () => {
  it('keeps the web-safe defaults until the user changes one', () => {
    const keys = resolveShortcuts({});
    assert.deepEqual(keys.settings, ['Alt+Comma']);
    assert.deepEqual(keys.stop, ['Escape', 'Ctrl+Shift+Period']);
    assert.deepEqual(keys['keyboard-shortcuts'], []);
    const changed = resolveShortcuts({ settings: ['Alt+Shift+KeyK'], 'new-session': [] });
    assert.deepEqual(changed.settings, ['Alt+Shift+KeyK']);
    assert.deepEqual(changed['new-session'], []);
  });

  it('refuses a letter that would stop typing, and odd spellings', () => {
    assert.equal(isValidShortcut('KeyA'), false);
    assert.equal(isValidShortcut('Shift+KeyA'), false);
    assert.equal(isValidShortcut('Shift+Alt+KeyA'), false);
    assert.equal(isValidShortcut('Mod+Ctrl+KeyA'), false);
    assert.equal(isValidShortcut('Alt+Shift+KeyA'), true);
    assert.equal(isValidShortcut('F2'), true);
  });

  it('refuses a shortcut another command uses, naming that command', () => {
    const keys = resolveShortcuts({});
    assert.equal(shortcutConflict('Alt+KeyN', 'settings', keys)?.label, 'New Session');
    // Mod is Ctrl on Windows and Linux, so Ctrl+S is the Code Editor's Save.
    assert.equal(shortcutConflict('Ctrl+KeyS', 'settings', keys)?.label, 'Save');
    assert.equal(shortcutConflict('Alt+KeyN', 'new-session', keys), null);
    assert.equal(shortcutConflict('Alt+Shift+KeyK', 'settings', keys), null);
  });

  it('warns about shortcuts the browser keeps', () => {
    assert.ok(reservedShortcutWarning('Ctrl+KeyT'));
    assert.ok(reservedShortcutWarning('Meta+KeyW'));
    assert.equal(reservedShortcutWarning('Alt+Shift+KeyK'), null);
  });

  it('matches key presses by key position, with Mod as Ctrl or ⌘', () => {
    assert.equal(shortcutFromEvent(press('ShiftLeft', { shift: true })), null);
    assert.equal(shortcutFromEvent(press('KeyA', { alt: true, shift: true })), 'Alt+Shift+KeyA');
    assert.ok(eventMatches(press('KeyS', { meta: true }), ['Mod+KeyS']));
    assert.ok(eventMatches(press('KeyS', { ctrl: true }), ['Mod+KeyS']));
    assert.equal(eventMatches(press('KeyS', { ctrl: true, alt: true }), ['Mod+KeyS']), false);
    assert.ok(eventMatches(press('Escape'), ['Escape', 'Ctrl+Shift+Period']));
  });

  it('reads shortcuts for people, and for the Code Editor', () => {
    assert.equal(formatShortcut('Alt+Shift+KeyA'), 'Alt + Shift + A');
    assert.equal(formatShortcut('Alt+Shift+KeyA', true), '⌥⇧A');
    assert.equal(formatShortcut('Mod+Slash', true), '⌘/');
    assert.equal(formatShortcut('Mod+Slash'), 'Ctrl + /');
    assert.equal(toCodeMirrorKey('Mod+Shift+KeyF'), 'Mod-Shift-f');
    assert.equal(toCodeMirrorKey('Ctrl+KeyG'), 'Ctrl-g');
  });
});
