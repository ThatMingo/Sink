import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { HarnessPermissionModeGroup } from '@sink/shared';
import { pickPermissionModes } from '../src/permission-modes.js';

const group = (
  id: string,
  defaultValue: string,
  unavailable: string[] = [],
): HarnessPermissionModeGroup => ({
  id,
  defaultValue,
  options: ['a', 'b', 'c'].map((o) => ({ id: o, label: o, unavailable: unavailable.includes(o) })),
});

describe('the permission choice the Composer shows and sends', () => {
  it('keeps the saved choice, and uses the default when nothing usable is saved', () => {
    assert.deepEqual(pickPermissionModes([group('g', 'a')], { g: 'b' }), { g: 'b' });
    assert.deepEqual(pickPermissionModes([group('g', 'a')], undefined), { g: 'a' });
    assert.deepEqual(pickPermissionModes([group('g', 'a')], { g: 'gone' }), { g: 'a' });
  });

  it("a saved choice that can't be had here gives way to the default (Codex's sandbox in Sink's container)", () => {
    assert.deepEqual(pickPermissionModes([group('g', 'c', ['a', 'b'])], { g: 'a' }), { g: 'c' });
  });

  it('never picks another option on its own when the default cannot be had either', () => {
    // Pi without its permissions add-on: Ask (the default) and Deny can't be had; the Composer doesn't quietly
    // switch to Allow, the server says why when sending.
    assert.deepEqual(pickPermissionModes([group('g', 'a', ['a', 'c'])], { g: 'c' }), { g: 'c' });
    assert.deepEqual(pickPermissionModes([group('g', 'a', ['a', 'c'])], undefined), { g: 'a' });
  });
});
