import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { it } from 'node:test';
import { SinkStore } from '../src/store.js';
import { settingsPatchProblem } from '../src/settings-validation.js';
import { createTestWorkspace } from './test-helpers.js';

// Thinking open (CHAT.md) was On or Off until 2026-12-28; now it is Never, While thinking or Always.

it('keeps each choice, and refuses anything else', () => {
  const ws = createTestWorkspace();
  try {
    assert.equal(ws.store.getSettings().chat.thinkingOpen, 'while_thinking');
    for (const thinkingOpen of ['never', 'always', 'while_thinking'] as const) {
      assert.equal(
        ws.store.updateSettings({ chat: { thinkingOpen } }).chat.thinkingOpen,
        thinkingOpen,
      );
    }
    ws.store.updateSettings({ chat: { thinkingOpen: 'never' } });
    assert.equal(ws.store.updateSettings({ chat: { codeWrap: true } }).chat.thinkingOpen, 'never');
    assert.ok(settingsPatchProblem({ chat: { thinkingOpen: 'sometimes' } }, []));
  } finally {
    ws.cleanup();
  }
});

it('reads the On and Off of an older settings file', () => {
  const ws = createTestWorkspace();
  try {
    for (const [old, now] of [
      [true, 'always'],
      [false, 'while_thinking'],
    ] as const) {
      const patch = { chat: { thinkingOpen: old } } as never;
      assert.equal(settingsPatchProblem(patch, []), null);
      assert.equal(ws.store.updateSettings(patch).chat.thinkingOpen, now);
    }
  } finally {
    ws.cleanup();
  }
});

it('reads the On and Off an older Sink saved', () => {
  const ws = createTestWorkspace();
  try {
    ws.store.updateSettings({ chat: { thinkingOpen: 'never' } });
    const file = path.join(ws.dataDir, 'settings.json');
    for (const [old, now] of [
      [true, 'always'],
      [false, 'while_thinking'],
    ] as const) {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      saved.chat.thinkingOpen = old;
      fs.writeFileSync(file, JSON.stringify(saved));
      assert.equal(new SinkStore(ws.config).getSettings().chat.thinkingOpen, now);
    }
  } finally {
    ws.cleanup();
  }
});

it('opens failed steps at first, also with settings saved before that setting', () => {
  const ws = createTestWorkspace();
  try {
    assert.equal(ws.store.getSettings().chat.failedStepsOpen, true);
    ws.store.updateSettings({ chat: { failedStepsOpen: false } });
    assert.equal(new SinkStore(ws.config).getSettings().chat.failedStepsOpen, false);
    assert.ok(settingsPatchProblem({ chat: { failedStepsOpen: 'no' } } as never, []));
    const file = path.join(ws.dataDir, 'settings.json');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    delete saved.chat.failedStepsOpen;
    fs.writeFileSync(file, JSON.stringify(saved));
    assert.equal(new SinkStore(ws.config).getSettings().chat.failedStepsOpen, true);
  } finally {
    ws.cleanup();
  }
});
