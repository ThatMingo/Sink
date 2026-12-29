import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  cleanServerStatsSettings,
  flattenFields,
  formatStatsValue,
  isValidStatsRows,
  rowValue,
  scaleLevel,
  type StatsRow,
} from '../src/inference.js';

// LOCAL-MODELS.md "Server Stats" and "Rows".

const own: StatsRow = {
  id: 'mine',
  name: 'RAM',
  value: { field: 'mem.used' },
  extras: [],
  format: 'gb',
  style: 'bar',
  scale: { maxField: 'mem.max' },
};

describe('Server Stats rows', () => {
  it('reads every field of the server answer by its path', () => {
    const f = flattenFields({ a: { b: [5, 6] }, s: 'idle', n: null });
    assert.deepEqual(f, { 'a.b.0': 5, 'a.b.1': 6, s: 'idle', n: null });
  });

  it('shows a number the server does not report as not available, never as zero', () => {
    assert.equal(rowValue(own, { 'mem.used': 0 }), 0);
    assert.equal(rowValue(own, {}), undefined);
    assert.equal(formatStatsValue(undefined, 'gb'), 'not available');
    assert.equal(formatStatsValue(2 * 1024 ** 3, 'gb'), '2.0 GB');
    assert.equal(formatStatsValue(41.25, 'tok_s'), '41.3 tok/s');
    assert.equal(formatStatsValue(1234, 'tok'), '1,234 tok');
  });

  it('divides one field by another as a percentage', () => {
    const r = { value: { field: 'used', divideBy: 'max' } };
    assert.equal(rowValue(r, { used: 25, max: 200 }), 12.5);
    assert.equal(rowValue(r, { used: 25, max: 0 }), undefined);
  });

  it('is amber past its marker, red at its maximum, normal without them', () => {
    assert.equal(scaleLevel(50, 100, 80), 'normal');
    assert.equal(scaleLevel(90, 100, 80), 'warning');
    assert.equal(scaleLevel(100, 100, 80), 'failed');
    assert.equal(scaleLevel(1e9, undefined, undefined), 'normal');
  });

  it('saves a row that is still being made, without the parts that have no field yet', () => {
    const row = {
      ...own,
      value: { field: 'mem.used', divideBy: '' },
      extras: [
        { field: '', format: 'num' },
        { field: 'queue', format: 'num' },
      ],
      scale: { maxField: '', markerField: '' },
    };
    assert.equal(isValidStatsRows({ 'box-1': [row] }), true);
    const [saved] = cleanServerStatsSettings({ rows: { 'box-1': [row] } }).rows['box-1'];
    assert.deepEqual(saved.value, { field: 'mem.used' });
    assert.deepEqual(saved.extras, [{ field: 'queue', format: 'num' }]);
    assert.deepEqual(saved.scale, {});
    assert.equal(isValidStatsRows({ 'box-1': [{ ...own, extras: [{ format: 'num' }] }] }), false);
  });

  it('refuses rows it can not read', () => {
    assert.equal(isValidStatsRows({ 'box-1': [own] }), true);
    assert.equal(isValidStatsRows({ 'box-1': [own, own] }), false, 'the same id twice');
    assert.equal(isValidStatsRows({ 'not a server id': [own] }), false);
    assert.equal(isValidStatsRows({ 'box-1': [{ ...own, style: 'pie' }] }), false);
    assert.equal(
      isValidStatsRows({
        'box-1': [
          {
            ...own,
            extras: [
              { field: 'a', format: 'num' },
              { field: 'b', format: 'num' },
              { field: 'c', format: 'num' },
            ],
          },
        ],
      }),
      false,
      'at most two extra values',
    );
  });

  it('rows belong to a server; rows from before step 12 by server type: the user’s own go to each server of that type', () => {
    const ready = { ...own, id: 'omlx-model', name: 'Model', readyMade: true };
    const settings = cleanServerStatsSettings(
      {
        rows: {
          omlx: [ready, own],
          strata: [{ ...ready, id: 'strata-model' }],
          other: [{ ...own, id: 'json' }],
          'box-3': [{ ...own, id: 'kept' }],
        },
      },
      { 'box-1': 'omlx', 'box-2': 'other', 'box-3': 'omlx', 'box-4': 'strata' },
    );
    assert.deepEqual(Object.keys(settings.rows).sort(), ['box-1', 'box-2', 'box-3']);
    assert.deepEqual(
      settings.rows['box-1'].map((r) => r.id),
      ['mine'],
      'ready-made rows go, the own row stays',
    );
    assert.equal('readyMade' in settings.rows['box-1'][0], false);
    assert.deepEqual(
      settings.rows['box-2'].map((r) => r.id),
      ['json'],
    );
    assert.deepEqual(
      settings.rows['box-3'].map((r) => r.id),
      ['kept'],
      'a server with rows of its own keeps them',
    );
    // Nothing saved: no rows (Server Stats has no ready-made rows).
    assert.deepEqual(cleanServerStatsSettings(undefined).rows, {});
  });
});
