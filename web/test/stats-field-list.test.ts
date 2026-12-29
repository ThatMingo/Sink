import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findStatsFields, statsFieldList } from '../src/lib/stats-field-list.js';

// LOCAL-MODELS.md "Rows": a field box searches while the user types.

const list = statsFieldList(
  {
    'strata:live_tok_s': 41,
    'vllm:generation_tokens_total': 900,
    'vllm:prompt_tokens_total': 1200,
    'vllm:num_requests_running': 1,
  },
  { 'vllm:num_requests_running': 'Requests reading their prompt or generating.' },
);
const find = (typed: string) => findStatsFields(list, typed).map((f) => f.field);

describe('Finding a field while typing', () => {
  it('finds a part of the name, in any case and order, and lists everything for nothing typed', () => {
    assert.deepEqual(find('TOK_S'), ['strata:live_tok_s']);
    assert.deepEqual(find('tokens gener'), ['vllm:generation_tokens_total']);
    assert.equal(find('').length, 4);
    assert.deepEqual(find('no such number'), []);
  });

  it("also finds the server's own description, after the names", () => {
    assert.deepEqual(find('prompt'), ['vllm:prompt_tokens_total', 'vllm:num_requests_running']);
  });
});
