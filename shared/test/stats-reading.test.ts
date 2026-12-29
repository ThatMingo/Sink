import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { needsTotal, rowReading, type StatsRow } from '../src/index.js';

// LOCAL-MODELS.md "Rows": a percentage is a share of the row's maximum (owner's pictures, 2026-12-28).

const GB = 1024 ** 3;
const fields = {
  llamaswap_memory_used_bytes: 92 * GB,
  llamaswap_memory_total_bytes: 100 * GB,
  llamaswap_memory_free_bytes: 8 * GB,
  soft_limit_bytes: 90 * GB,
  llamaswap_gpu_util_percent: 69,
  'strata:gpu_util': 85,
  basalt_gpu_utilization_ratio: 0.4,
  'vllm:kv_cache_usage_perc': 0.4,
  cache_efficiency: 71.5,
  'vllm:num_requests_running': 3,
  'live.generated': 812,
  'live.prompt_tokens': 16000,
};
const row = (field: string, patch: Partial<StatsRow> = {}): StatsRow => ({
  id: 'r',
  name: 'Row',
  value: { field },
  extras: [],
  format: 'percent',
  style: 'bar',
  scale: {},
  ...patch,
});
const text = (field: string, patch: Partial<StatsRow> = {}) =>
  rowReading(row(field, patch), fields).text;
const RAM = 'llamaswap_memory_used_bytes';
const total = { maxField: 'llamaswap_memory_total_bytes' };

describe('a Server Stats value as a percentage', () => {
  it("is a share of the row's maximum, a field or a typed number", () => {
    assert.equal(text(RAM, { scale: total }), '92.0%');
    assert.equal(text(RAM, { scale: total, format: 'ratio' }), '92.0%');
    assert.equal(text(RAM, { scale: { maxNumber: 184 * GB } }), '50.0%');
    assert.equal(text('vllm:num_requests_running', { scale: { maxNumber: 4 } }), '75.0%');
    const r = rowReading(row(RAM, { scale: total }), fields);
    assert.equal(r.numeric! / r.max!, 0.92, 'the bar stays as full as before');
    assert.equal(text(RAM, { scale: total, format: 'gb' }), '92.0 GB', 'other formats stay');
  });

  it('leaves a value alone that is a percentage already', () => {
    for (const scale of [{}, { maxNumber: 100 }, { maxNumber: 90 }]) {
      assert.equal(text('llamaswap_gpu_util_percent', { scale }), '69.0%');
      assert.equal(text('strata:gpu_util', { scale }), '85.0%');
    }
    assert.equal(text('cache_efficiency'), '71.5%');
    for (const scale of [{}, { maxNumber: 1 }]) {
      assert.equal(text('basalt_gpu_utilization_ratio', { scale, format: 'ratio' }), '40.0%');
      assert.equal(text('vllm:kv_cache_usage_perc', { scale, format: 'ratio' }), '40.0%');
    }
    // The other percentage format by mistake: the name says which it is.
    assert.equal(text('llamaswap_gpu_util_percent', { format: 'ratio' }), '69.0%');
    assert.equal(text('basalt_gpu_utilization_ratio'), '40.0%');
  });

  it('shows an amount without a known total as the amount, and says a total is missing', () => {
    assert.equal(text(RAM), '92.0 GB');
    assert.equal(text(RAM, { format: 'ratio' }), '92.0 GB');
    assert.equal(text(RAM, { scale: { maxField: 'not_reported' } }), '92.0 GB');
    assert.equal(text('live.prompt_tokens'), '16,000 tok');
    assert.ok(needsTotal(row(RAM), fields));
    assert.ok(!needsTotal(row(RAM, { scale: total }), fields));
    assert.ok(!needsTotal(row(RAM, { format: 'gb' }), fields));
    assert.ok(!needsTotal(row('llamaswap_gpu_util_percent'), fields));
    assert.ok(!needsTotal(row(RAM), undefined));
  });

  it('divided by another field: a percentage in every format, with the bar and marker to match', () => {
    const value = { field: RAM, divideBy: 'llamaswap_memory_total_bytes' };
    for (const scale of [{}, total, { maxNumber: 100 }]) {
      const r = rowReading(
        row(RAM, { value, format: 'gb', scale: { ...scale, markerField: 'soft_limit_bytes' } }),
        fields,
      );
      assert.equal(r.text, '92.0%');
      assert.equal(r.max, 100);
      assert.equal(r.marker, 90);
      assert.equal(r.level, 'warning');
    }
    // Ticked, with no field chosen yet: as it was.
    assert.equal(text(RAM, { value: { field: RAM, divideBy: '' }, scale: total }), '92.0%');
  });

  it("gives an extra value the row's total only when both count the same thing", () => {
    const extras = [
      { field: RAM, format: 'percent' as const },
      { field: 'llamaswap_memory_free_bytes', format: 'percent' as const },
      { field: 'live.prompt_tokens', format: 'percent' as const },
      { field: 'llamaswap_gpu_util_percent', format: 'percent' as const },
    ];
    assert.deepEqual(rowReading(row(RAM, { format: 'gb', scale: total, extras }), fields).extras, [
      '92.0%',
      '8.0%',
      '16,000 tok',
      '69.0%',
    ]);
  });
});
