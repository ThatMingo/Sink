/**
 * The context meter must show the context in use now, never turn or thread totals.
 * Owner's bug: idle Sink showed 1.4M of 256k; during the turn it showed 138k.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractContextUsageFromResult, mergeCallUsage } from '../src/connectors/claude-utils.js';
import { mapCodexTokenUsage } from '../src/connectors/codex-mapper.js';
import { FAKE_CONTEXT_WINDOW, fakeCalls, fakeHarnessUsage } from './fake-usage.js';

for (const harness of ['claude', 'codex', 'pi'] as const) {
  test(`${harness}: meter after the turn = last call, never the turn total`, () => {
    const calls = fakeCalls(130_000, 10);
    const { perCall, atEnd } = fakeHarnessUsage(harness, calls);
    const lastDuring = perCall[perCall.length - 1]!;
    assert.ok(lastDuring.usedTokens < FAKE_CONTEXT_WINDOW);
    assert.ok(lastDuring.usedTokens >= calls[calls.length - 1]!.prompt);
    if (atEnd) {
      assert.equal(
        atEnd.usedTokens,
        lastDuring.usedTokens,
        'idle count equals the last count during the turn',
      );
      assert.equal(atEnd.maxTokens, FAKE_CONTEXT_WINDOW);
      assert.ok(atEnd.usedTokens <= atEnd.maxTokens);
    }
  });
}

test('codex: second turn still shows this call, not the growing thread total', () => {
  const first = fakeHarnessUsage('codex', fakeCalls(120_000, 10));
  const second = fakeHarnessUsage('codex', fakeCalls(140_000, 10), first.threadTotal);
  assert.ok(second.threadTotal.totalTokens > 2_000_000);
  assert.ok(second.atEnd!.usedTokens < 170_000);
});

test('codex: no `last` numbers → nothing shown (the total is not a context size)', () => {
  const zero = {
    totalTokens: 0,
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    reasoningOutputTokens: 0,
  };
  const total = { ...zero, totalTokens: 1_400_000, inputTokens: 1_390_000, outputTokens: 10_000 };
  assert.equal(mapCodexTokenUsage({ last: zero, total, modelContextWindow: 262_144 }), null);
});

test('claude: result totals alone are only trusted for a one-call turn', () => {
  const usage = { input_tokens: 2_000, cache_read_input_tokens: 1_380_000, output_tokens: 4_000 };
  const base = { type: 'result', usage, modelUsage: { m: { contextWindow: 262_144 } } };
  assert.equal(extractContextUsageFromResult({ ...base, num_turns: 10 }, null, null, null), null);
  const one = extractContextUsageFromResult(
    {
      ...base,
      num_turns: 1,
      usage: { input_tokens: 2_000, cache_read_input_tokens: 100_000, output_tokens: 50 },
    },
    null,
    null,
    null,
  );
  assert.equal(one?.usedTokens, 102_000);
  assert.equal(one?.maxTokens, 262_144);
});

test('claude: message_delta with zero input keeps the message_start numbers', () => {
  const start = mergeCallUsage(null, {
    input_tokens: 500,
    cache_read_input_tokens: 137_000,
    output_tokens: 1,
  });
  const merged = mergeCallUsage(start, { input_tokens: 0, output_tokens: 900 });
  assert.deepEqual(merged, {
    input_tokens: 500,
    cache_read_input_tokens: 137_000,
    output_tokens: 900,
  });
});

test('store: a saved count bigger than the window (old bug) is dropped on start', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { SinkStore } = await import('../src/store.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-ctx-'));
  const config = {
    host: '127.0.0.1',
    port: 0,
    dshPort: 0,
    previewPort: 0,
    trustProxy: false,
    users: { admin: 'x' },
    sessionSecret: 'x'.repeat(64),
    cookieTtlMs: 1000,
    projectsDir: path.join(dir, 'projects'),
    dataDir: path.join(dir, 'data'),
    harnessesDir: path.join(dir, 'h'),
    webDistDir: dir,
    sinkVersion: 't',
    litellm: {
      baseUrl: 'http://127.0.0.1:1',
      apiKey: 'k',
      claudeRoles: {
        opus: '',
        sonnet: '',
        haiku: '',
        subagent: '',
        disableExperimentalBetas: true,
      },
    },
  };
  for (const d of ['projects', 'data', 'h']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  const store1 = new SinkStore(config as never);
  const project = await store1.createNewProject('p');
  const now = new Date().toISOString();
  const session = (id: string, usedTokens: number, updatedAt = now) => ({
    id,
    projectId: project.id,
    harnessId: 'pi',
    title: id,
    createdAt: now,
    updatedAt: now,
    contextUsage: { usedTokens, maxTokens: 262_144, percentage: 50, updatedAt },
  });
  fs.writeFileSync(
    path.join(config.dataDir, 'sessions.json'),
    JSON.stringify([
      session('a', 1_400_000, '2026-12-05T10:00:00.000Z'),
      session('b', 138_000),
      session('c', 270_000),
    ]),
  );
  const store2 = new SinkStore(config as never);
  assert.equal(store2.getSession('a')?.contextUsage ?? null, null);
  assert.equal(store2.getSession('b')?.contextUsage?.usedTokens, 138_000);
  // A chat that really is over-full keeps its ring.
  assert.equal(store2.getSession('c')?.contextUsage?.usedTokens, 270_000);
  fs.rmSync(dir, { recursive: true, force: true });
});
