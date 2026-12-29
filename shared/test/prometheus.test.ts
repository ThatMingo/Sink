import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAX_PROMETHEUS_FIELDS, parsePrometheus, prometheusFieldName } from '../src/index.js';

// LOCAL-MODELS.md "Local model servers": Prometheus text as Server Stats fields (going public, step 12).

describe('Prometheus text as fields', () => {
  it('reads plain samples, labelled samples and a sum for each labelled name', () => {
    const text = [
      '# HELP llamacpp:prompt_tokens_total Number of prompt tokens processed.',
      '# TYPE llamacpp:prompt_tokens_total counter',
      'llamacpp:prompt_tokens_total 1234',
      'llamacpp:kv_cache_usage_ratio 0.25 1700000000000',
      'vllm:num_requests_running{model_name="qwen",engine="0"} 2',
      'vllm:num_requests_running{engine="1",model_name="llama"} 1',
      'up{job="a b \\"c\\""} 1',
      '',
    ].join('\n');
    const fields = parsePrometheus(text);
    assert.deepEqual(fields, {
      'llamacpp:prompt_tokens_total': 1234,
      'llamacpp:kv_cache_usage_ratio': 0.25,
      'vllm:num_requests_running': 3,
      up: 1,
      'vllm:num_requests_running{engine="0",model_name="qwen"}': 2,
      'vllm:num_requests_running{engine="1",model_name="llama"}': 1,
      'up{job="a b \\"c\\""}': 1,
    });
  });

  it('keeps a plain sample over the sum when a name has both', () => {
    assert.deepEqual(parsePrometheus('x 5\nx{a="1"} 2\nx{a="2"} 4'), {
      x: 5,
      'x{a="1"}': 2,
      'x{a="2"}': 4,
    });
  });

  it("leaves out histogram buckets and numbers that aren't finite, keeps _sum and _count", () => {
    const text = [
      'req_seconds_bucket{le="0.1"} 3',
      'req_seconds_bucket{le="+Inf"} 5',
      'req_seconds_sum 1.5',
      'req_seconds_count 5',
      'gauge NaN',
      'other +Inf',
      'small 1e-3',
    ].join('\n');
    assert.deepEqual(parsePrometheus(text), {
      req_seconds_sum: 1.5,
      req_seconds_count: 5,
      small: 0.001,
    });
  });

  it('is null for text with no sample: comments, HTML, JSON, words', () => {
    assert.equal(parsePrometheus('# HELP a b\n# TYPE a gauge\n'), null);
    assert.equal(parsePrometheus('<html><body>Not found</body></html>'), null);
    assert.equal(parsePrometheus('{"a": 1}'), null);
    assert.equal(parsePrometheus('404 page not found'), null);
    assert.equal(parsePrometheus(''), null);
    // Samples that are all NaN: Prometheus text, no numbers.
    assert.deepEqual(parsePrometheus('a NaN'), {});
  });

  it('stops at the field limit, sums first', () => {
    const lines = Array.from({ length: 500 }, (_, i) => `m{i="${i}"} ${i}`);
    const fields = parsePrometheus(lines.join('\n')) ?? {};
    assert.equal(Object.keys(fields).length, MAX_PROMETHEUS_FIELDS);
    assert.equal(fields.m, (499 * 500) / 2);
  });

  it('names a labelled field the same whatever the label order', () => {
    assert.equal(
      prometheusFieldName('a', [
        ['z', '1'],
        ['b', '2'],
      ]),
      'a{b="2",z="1"}',
    );
    assert.equal(prometheusFieldName('a', []), 'a');
  });
});
