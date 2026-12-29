import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  cleanStatsRow,
  formatStatsValue,
  isAsTicked,
  parsePrometheus,
  prometheusAbout,
  rowForChoice,
  statsFieldChoices,
} from '../src/index.js';

// LOCAL-MODELS.md "Rows": what a server reports as a list to tick, with readable names (owner's choice, 2026-12-25).

/** What Basalt (docs/metrics.md, 2026-12-25) and llama-swap answer, shortened. */
const BASALT = `
# HELP basalt_requests_running Number of requests currently running.
# TYPE basalt_requests_running gauge
basalt_requests_running{model_name="qwen"} 1
# HELP basalt_decode_tokens_per_second Current live decode throughput in tokens per second.
basalt_decode_tokens_per_second{model_name="qwen"} 61.5
# HELP basalt_generation_tokens_total Number of generation tokens processed.
basalt_generation_tokens_total{model_name="qwen"} 9000
# HELP basalt_gpu_memory_used_bytes GPU memory used in bytes.
basalt_gpu_memory_used_bytes{gpu="0",name="RTX 5090"} 21474836480
basalt_gpu_memory_used_bytes{gpu="1",name="RTX 5090"} 10737418240
# HELP basalt_gpu_utilization_ratio GPU utilization ratio (0 to 1).
basalt_gpu_utilization_ratio{gpu="0",name="RTX 5090"} 0.5
basalt_gpu_utilization_ratio{gpu="1",name="RTX 5090"} 0.25
# HELP basalt_ram_used_bytes Host RAM used in bytes.
basalt_ram_used_bytes 1073741824
`;

const choicesOf = (text: string) =>
  statsFieldChoices(parsePrometheus(text) ?? {}, prometheusAbout(text));

describe('the numbers a server reports, as a list to tick', () => {
  it('gives each a readable name, its description and a fitting format', () => {
    const list = choicesOf(BASALT);
    const by = Object.fromEntries(list.map((c) => [c.name, c]));
    assert.deepEqual(by['Requests running'], {
      field: 'basalt_requests_running',
      name: 'Requests running',
      about: 'Number of requests currently running.',
      value: 1,
      format: 'num',
    });
    assert.equal(by['Decode tokens per second'].format, 'tok_s');
    assert.equal(by['Generation tokens'].format, 'tok');
    assert.equal(by['RAM used'].format, 'gb');
    assert.equal(new Set(list.map((c) => c.field)).size, list.length, 'each number once');
  });

  it('lists each card of a number with several, and never adds up percentages', () => {
    const names = choicesOf(BASALT).map((c) => c.name);
    assert.ok(names.includes('GPU memory used (all)'));
    assert.ok(names.includes('GPU memory used · 0') && names.includes('GPU memory used · 1'));
    assert.ok(names.includes('GPU utilization ratio · 1'));
    assert.ok(!names.includes('GPU utilization ratio (all)'));
  });

  it("reads vLLM's and llama.cpp's names, and a share as a percentage", () => {
    const list = choicesOf(
      [
        '# HELP vllm:kv_cache_usage_perc KV-cache usage. 1 means 100 percent usage.',
        'vllm:kv_cache_usage_perc 0.425',
        'vllm:num_requests_waiting 2',
        '# HELP llamacpp:predicted_tokens_seconds Average generation throughput in tokens/s.',
        'llamacpp:predicted_tokens_seconds 33.3',
      ].join('\n'),
    );
    assert.deepEqual(
      list.map((c) => [c.name, formatStatsValue(c.value as number, c.format)]),
      [
        ['KV cache usage perc', '42.5%'],
        ['Requests waiting', '2'],
        ['Predicted tokens seconds', '33.3 tok/s'],
      ],
    );
  });

  it('names JSON numbers by their path, and leaves out what is empty', () => {
    const list = statsFieldChoices({
      'gpu.busy_percent': 40,
      model_memory_used: 5 * 1024 ** 3,
      'ps.models.0.name': 'qwen3:8b',
      nothing: null,
      'sink.compacting': 'My chat',
    });
    assert.deepEqual(
      list.map((c) => [c.name, c.format]),
      [
        ['GPU busy percent', 'percent'],
        ['Model memory used', 'gb'],
        ['Loaded model 1 name', 'text'],
      ],
    );
  });

  it('makes a row Sink can save, and knows one the user changed', () => {
    const choice = choicesOf(BASALT)[0];
    const row = rowForChoice(choice, 'row-1');
    assert.deepEqual(cleanStatsRow(row), row);
    assert.ok(isAsTicked(row, { ...choice, value: 7 }));
    assert.ok(!isAsTicked({ ...row, style: 'graph' }, choice));
    assert.ok(!isAsTicked({ ...row, name: 'Mine' }, choice));
  });

  it('reads descriptions from HELP lines only', () => {
    assert.deepEqual(prometheusAbout('# HELP a_b Two\\nlines \\\\ here\n# TYPE a_b gauge\na_b 1'), {
      a_b: 'Two lines \\ here',
    });
  });
});
