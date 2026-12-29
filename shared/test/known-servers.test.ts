import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  KNOWN_SERVERS,
  cleanStatsRow,
  isValidStatsRows,
  knownServer,
  parsePrometheus,
  readyMadeRows,
  rowsOfServer,
} from '../src/index.js';

// LOCAL-MODELS.md "Ready-made rows" (owner's choice, 2026-12-25).

/** Every field a known server's rows use, all reported. */
const everything = (server: (typeof KNOWN_SERVERS)[number]): Record<string, number> => {
  const out: Record<string, number> = { [server.has]: 1 };
  for (const r of server.rows) {
    out[r.field] = 1;
    if (typeof r.max === 'string') out[r.max] = 2;
  }
  return out;
};

describe('ready-made rows', () => {
  it('gives every known server rows Sink can save, all of them when all is reported', () => {
    for (const server of KNOWN_SERVERS) {
      const fields = everything(server);
      assert.equal(knownServer(fields), server, server.name);
      const rows = readyMadeRows(fields);
      assert.equal(rows.length, server.rows.length, server.name);
      assert.ok(isValidStatsRows({ box: rows }), server.name);
      for (const r of rows) assert.deepEqual(cleanStatsRow(r), r);
    }
  });

  it('only shows what the server reports, and tells Strata from vLLM, whose names it uses too', () => {
    const strata = readyMadeRows({
      'vllm:num_requests_running': 1,
      'strata:live_tok_s': 40,
      'strata:ram_used_bytes': 5,
    });
    assert.deepEqual(
      strata.map((r) => r.name),
      ['Speed', 'Requests running', 'RAM'],
    );
    assert.deepEqual(strata[2].scale, {}, 'no maximum when the server gives none');
    assert.deepEqual(
      readyMadeRows({ 'vllm:num_requests_running': 1 }).map((r) => r.name),
      ['Requests running'],
    );
    assert.deepEqual(readyMadeRows({ something_else: 1 }), []);
  });

  it("shows the loaded model's own rows behind a server that starts others, else that server's", () => {
    const names = (fields: Record<string, unknown>) => readyMadeRows(fields).map((r) => r.name);
    const computer = { loaded_model: 'qwen', llamaswap_memory_used_bytes: 1 };
    assert.deepEqual(names({ ...computer, 'strata:live_tok_s': 40 }), ['Model', 'Speed']);
    assert.deepEqual(names({ ...computer, 'llamacpp:requests_processing': 1 }), [
      'Model',
      'Requests running',
    ]);
    assert.deepEqual(names(computer), ['Model', 'RAM']);
    assert.deepEqual(names({ loaded_model: 'None loaded' }), ['Model']);
  });

  it('gives one row for one card, and one for each of several with its own maximum', () => {
    const text = (cards: number[]) =>
      [
        'llamaswap_memory_used_bytes 1',
        ...cards.map((c) => `llamaswap_gpu_memory_used_bytes{id="${c}",name="RTX"} 5`),
        ...cards.map((c) => `llamaswap_gpu_memory_total_bytes{id="${c}",name="RTX"} 9`),
      ].join('\n');
    const cardRows = (cards: number[]) =>
      readyMadeRows(parsePrometheus(text(cards)) ?? {})
        .filter((r) => r.name.startsWith('GPU'))
        .map((r) => [r.name, r.scale.maxField]);
    assert.deepEqual(cardRows([0]), [['GPU memory', 'llamaswap_gpu_memory_total_bytes']]);
    assert.deepEqual(cardRows([0, 1]), [
      ['GPU memory · 0', 'llamaswap_gpu_memory_total_bytes{id="0",name="RTX"}'],
      ['GPU memory · 1', 'llamaswap_gpu_memory_total_bytes{id="1",name="RTX"}'],
    ]);
  });

  it("never replaces the user's own rows, not even when all were removed", () => {
    const fields = { 'llamacpp:requests_processing': 1 };
    const own = readyMadeRows(fields).slice(0, 1);
    assert.equal(rowsOfServer({ box: own }, 'box', fields), own);
    assert.deepEqual(rowsOfServer({ box: [] }, 'box', fields), []);
    assert.equal(rowsOfServer({}, 'box', fields).length, 1);
  });
});
