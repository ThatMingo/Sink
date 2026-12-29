import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_MODULE_ENABLED } from '@sink/shared';
import {
  collectModuleBlockers,
  executeModulesTurnOff,
  modulesTurningOff,
  planModuleTurnOff,
  registerModuleHooks,
} from '../src/state/module-runtime';

describe('Step 5: Module Turn Off dialog and lifecycle', () => {
  it('turns Off at once when there is no running work and no unsaved changes', () => {
    const plan = planModuleTurnOff(['file-explorer'], []);
    assert.equal(plan.needsConfirmation, false);
    assert.equal(plan.hasUnsavedFiles, false);
    assert.deepEqual(plan.actions, []);
  });

  it('asks with Turn Off and Cancel when only running work would stop', () => {
    const plan = planModuleTurnOff(
      ['terminal'],
      [{ moduleId: 'terminal', kind: 'running_work', label: 'zsh', detail: 'sink-web' }],
    );
    assert.equal(plan.needsConfirmation, true);
    assert.equal(plan.hasUnsavedFiles, false);
    assert.equal(plan.title, 'Turn Off Terminal?');
    assert.deepEqual(plan.actions, ['cancel', 'turn_off']);
  });

  it('asks with Save and Turn Off, Discard and Turn Off, and Cancel when unsaved files exist', () => {
    const plan = planModuleTurnOff(
      ['code-editor'],
      [
        {
          moduleId: 'code-editor',
          kind: 'unsaved_file',
          label: 'Nav.tsx',
          detail: 'src/components',
        },
        { moduleId: 'code-editor', kind: 'unsaved_file', label: 'nav.css', detail: 'src/styles' },
      ],
    );
    assert.equal(plan.needsConfirmation, true);
    assert.equal(plan.hasUnsavedFiles, true);
    assert.equal(plan.title, 'Turn Off Code Editor?');
    assert.deepEqual(plan.actions, ['cancel', 'discard_and_turn_off', 'save_and_turn_off']);
  });

  it('detects Modules turning Off on Restore defaults and honors save failure', async () => {
    const turning = modulesTurningOff(
      { ...DEFAULT_MODULE_ENABLED, run: true, test: true },
      DEFAULT_MODULE_ENABLED,
    );
    assert.deepEqual(turning, ['run', 'test']);

    let turnedOff = false;
    const unregister = registerModuleHooks('code-editor', {
      getBlockers: () => [
        { moduleId: 'code-editor', kind: 'unsaved_file', label: 'app.ts', detail: 'src' },
      ],
      saveAll: async () => false,
      onTurnOff: () => {
        turnedOff = true;
      },
    });
    try {
      const blockers = await collectModuleBlockers(['code-editor']);
      assert.equal(blockers.length, 1);

      // If Save fails, onTurnOff is NOT called and executeModulesTurnOff returns false
      const savedOk = await executeModulesTurnOff(['code-editor'], { saveFirst: true });
      assert.equal(savedOk, false);
      assert.equal(turnedOff, false);

      // Discard skips saveAll and calls onTurnOff
      const discardOk = await executeModulesTurnOff(['code-editor'], { saveFirst: false });
      assert.equal(discardOk, true);
      assert.equal(turnedOff, true);
    } finally {
      unregister();
    }
  });
});
