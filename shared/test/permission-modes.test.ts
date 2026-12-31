import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { HarnessPermissionModeGroup } from '@sink/shared';
import { permissionChangeWaits, pickPermissionModes } from '../src/permission-modes.js';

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

describe('a permission choice made while the agent works', () => {
  // As Pi: `a` (its rules) counts from the next turn, `b` (Allow everything) at once.
  const later = (...ids: string[]): HarnessPermissionModeGroup => {
    const g = group('g', 'a');
    return {
      ...g,
      options: g.options.map((o) => ({ ...o, fromNextTurn: ids.includes(o.id) })),
    };
  };

  it('waits only when it differs from what the turn started with and counts from the next turn', () => {
    const groups = [later('a')];
    assert.equal(permissionChangeWaits(groups, { g: 'b' }, { g: 'a' }), true);
    assert.equal(permissionChangeWaits(groups, { g: 'a' }, { g: 'b' }), false);
    assert.equal(permissionChangeWaits(groups, { g: 'a' }, { g: 'a' }), false);
  });

  it('never waits where every choice counts at once (Claude Code)', () => {
    assert.equal(permissionChangeWaits([group('g', 'a')], { g: 'a' }, { g: 'b' }), false);
  });

  it('a turn that started without a saved choice started with the default', () => {
    const groups = [later('a', 'b', 'c')];
    assert.equal(permissionChangeWaits(groups, {}, { g: 'a' }), false);
    assert.equal(permissionChangeWaits(groups, {}, { g: 'b' }), true);
  });

  it('any of several groups can wait (Codex: approval policy and sandbox)', () => {
    const groups = [later('a', 'b'), { ...later('a', 'b'), id: 'h' }];
    assert.equal(permissionChangeWaits(groups, { g: 'a', h: 'a' }, { g: 'a', h: 'b' }), true);
  });

  it('says nothing without a running turn, or about one that does not say what it started with', () => {
    assert.equal(permissionChangeWaits([later('b')], undefined, { g: 'b' }), false);
  });
});
