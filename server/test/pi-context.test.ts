import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createPiConnector } from '../src/connectors/pi.js';
import { cutShortMessage } from '../src/connectors/pi/models.js';
import type { ConnectorTurnEvent } from '../src/connectors/types.js';
import { turnContext, withEnv, writeFakePi } from './fake-harnesses.js';
import { createTestWorkspace, defaultLiteLLMRuntime, testProvider } from './test-helpers.js';

// The big test (docs/WORK/BIG-TEST-PLAN.md, part E3, 2026-12-26): Pi in a full context window showed no ring and no
// compaction, and ended without an answer or a word. The messages below are the ones Pi 1.12.0 sends.

const WINDOW = 32_000;
const runtime = () => {
  const box = testProvider();
  box.models.openai!.find((m) => m.name === 'qwen')!.contextWindow = WINDOW;
  return defaultLiteLLMRuntime({ providers: [box] });
};
const said = (used: number, more: object = {}) => ({
  type: 'message_end',
  message: {
    role: 'assistant',
    provider: 'sink-box-1',
    model: 'qwen',
    content: [{ type: 'text', text: 'Done.' }],
    stopReason: 'stop',
    usage: { input: used, output: 0, totalTokens: used },
    ...more,
  },
});
const cut = (used: number) =>
  said(used, { stopReason: 'length', content: [{ type: 'thinking', thinking: 'The' }] });
const ended = [{ type: 'agent_end' }, { type: 'agent_settled' }];

/** One message to a Pi that answers with these events: what the chat got, and what Pi was sent. */
async function turn(opts: Parameters<typeof writeFakePi>[1], text = 'hello') {
  const ws = createTestWorkspace();
  const pi = createPiConnector({
    dataDir: ws.dataDir,
    harnessesDir: ws.harnessesDir,
    litellm: runtime,
  });
  try {
    const fake = writeFakePi(ws, opts);
    const project = await ws.store.createNewProject('pi-context');
    const events: ConnectorTurnEvent[] = [];
    await withEnv({ SINK_PI_BIN: fake.bin }, () =>
      pi.sendTurn(
        turnContext(ws, project, {
          text,
          model: 'sink-box-1/qwen',
          litellm: runtime(),
          permissionModes: { piPermissions: 'allow' },
          onEvent: (e) => events.push(e),
        }),
      ),
    );
    return {
      sent: fake.sent(),
      usage: events.flatMap((e) => (e.type === 'context_usage' ? [e.usage] : [])),
      rows: events.flatMap((e) =>
        e.type === 'harness_event' ? [`${e.event.type}: ${e.event.label}`] : [],
      ),
      details: events.flatMap((e) =>
        e.type === 'harness_event' ? [`${e.event.label} ${e.event.detail ?? ''}`.trim()] : [],
      ),
      errors: events.flatMap((e) => (e.type === 'error' ? [e.message] : [])),
      status: events.flatMap((e) => (e.type === 'completed' ? [e.status] : [])),
    };
  } finally {
    await pi.closeAllProcesses();
    ws.cleanup();
  }
}

describe('Pi and the context window', () => {
  it('says how full the window is, with the size from Settings → Models', async () => {
    const { usage, status } = await turn({ promptEvents: [said(8_000), ...ended] });
    assert.deepEqual(
      usage.map((u) => [u.usedTokens, u.maxTokens, u.percentage]),
      [[8_000, WINDOW, 25]],
    );
    assert.deepEqual(status, ['completed']);
  });

  for (const names of [
    ['compaction_start', 'compaction_end'],
    ['auto_compaction_start', 'auto_compaction_end'],
  ])
    it(`shows that Pi compacts (${names[0]})`, async () => {
      const { rows } = await turn({
        promptEvents: [
          { type: names[0], reason: 'threshold' },
          { type: names[1], reason: 'threshold', result: { summary: 's' }, aborted: false },
          { type: names[0], reason: 'threshold' },
          { type: names[1], aborted: false, errorMessage: 'The summary failed' },
          said(100),
          ...ended,
        ],
      });
      assert.deepEqual(rows, [
        'auto_compaction_start: Compacting context…',
        'auto_compaction_end: Context compacted',
        'auto_compaction_start: Compacting context…',
        'auto_compaction_end: Context compaction aborted',
      ]);
    });

  it('shows Pi’s own estimate of the window after compacting, and nothing new when it failed', async () => {
    const compacted = (more: object) => ({ type: 'compaction_end', reason: 'manual', ...more });
    const { usage } = await turn({
      promptEvents: [
        said(24_000),
        compacted({ aborted: false, errorMessage: 'The summary failed' }),
        compacted({ aborted: true, result: { estimatedTokensAfter: 1_000 } }),
        compacted({ aborted: false, result: { summary: 's', estimatedTokensAfter: 8_000 } }),
        ...ended,
      ],
    });
    assert.deepEqual(
      usage.map((u) => [u.usedTokens, u.maxTokens, u.percentage]),
      [
        [24_000, WINDOW, 75],
        [8_000, WINDOW, 25],
      ],
    );
  });

  it('says in plain words why Pi tries again, like the error at the end (ease of use, 8)', async () => {
    const answer = (status: number, message: string) =>
      `${status}: ${JSON.stringify({ message, type: 'api_error', code: null })}`;
    const down = answer(502, 'Sink could not reach Home box: No answer.');
    const off = answer(424, "Home box is offline, so qwen can't answer.");
    const failed = (errorMessage: string) => said(0, { stopReason: 'error', errorMessage });
    const { details, errors } = await turn({
      promptEvents: [
        failed(down),
        { type: 'auto_retry_start', attempt: 1, maxAttempts: 3, delayMs: 1, errorMessage: down },
        failed('terminated'),
        {
          type: 'auto_retry_start',
          attempt: 2,
          maxAttempts: 3,
          delayMs: 1,
          errorMessage: 'terminated',
        },
        failed(off),
        { type: 'auto_retry_end', success: false, attempt: 2, finalError: off },
        ...ended,
      ],
    });
    assert.deepEqual(details, [
      'Retrying (1/3)… Sink could not reach Home box: No answer. (502)',
      'Retrying (2/3)… Home box: terminated',
      "Retry failed Home box is offline, so qwen can't answer. (424)",
    ]);
    assert.equal(errors.at(-1), "Home box is offline, so qwen can't answer. (424)");
  });

  it('says why when the model had no room left to answer, instead of ending without a word', async () => {
    const { errors, status } = await turn({ promptEvents: [cut(28_500), ...ended] });
    assert.deepEqual(status, ['failed']);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /stopped before it could answer.*28,500 of 32,000 tokens/);
    assert.match(errors[0], /Start a new session, or use a model with a larger context window/);
  });

  it('says nothing about it when Pi went on by itself and answered after all', async () => {
    const { errors, status } = await turn({ promptEvents: [cut(28_500), said(9_000), ...ended] });
    assert.deepEqual([errors, status], [[], ['completed']]);
  });

  it('names the limit that was reached', () => {
    const maxOutput = /cut off: it reached the most it may write in one answer \(Max output/;
    assert.match(cutShortMessage(true, 5_000, 128_000), maxOutput);
    assert.match(cutShortMessage(false, 0, null), /Max output or the end of its context window/);
    // Pi's own compaction has no room to work in a small window; in a larger one that is not the reason.
    assert.match(
      cutShortMessage(false, 31_000, 32_000),
      /In a small window Pi often can't compact the chat/,
    );
    assert.doesNotMatch(cutShortMessage(false, 127_000, 128_000), /compact/);
  });

  it('runs /compact as Pi’s own command, not as a message to the model', async () => {
    const plain = await turn({}, '/compact');
    assert.deepEqual(plain.status, ['completed']);
    const names = plain.sent.map((m) => m.type);
    assert.ok(names.includes('compact') && !names.includes('prompt'), names.join());
    const { sent } = await turn({}, '/compact keep the names');
    assert.equal(sent.find((m) => m.type === 'compact')?.customInstructions, 'keep the names');
    // Another word that begins the same is a message.
    const other = await turn({ promptEvents: ended }, '/compactor');
    assert.ok(other.sent.some((m) => m.type === 'prompt'));

    const refused = await turn({ fail: ['compact'] }, '/compact');
    assert.deepEqual([refused.status, refused.errors], [['failed'], ['refused by the fake']]);
  });

  it('knows the window and the model of a chat it reads back from Pi’s own file', async () => {
    const ws = createTestWorkspace();
    const pi = createPiConnector({
      dataDir: ws.dataDir,
      harnessesDir: ws.harnessesDir,
      litellm: runtime,
    });
    try {
      const file = path.join(ws.dataDir, 'chat.jsonl');
      const message = (role: string, more: object) => ({
        type: 'message',
        timestamp: '2026-12-26T10:00:00.000Z',
        message: { role, ...more },
      });
      const rows = [
        { type: 'session', version: 3, id: 'one', cwd: '/p' },
        { ...message('user', { content: 'hi' }), id: 'u', parentId: null },
        { ...said(16_000), type: 'message', id: 'a', parentId: 'u' },
      ];
      fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n'));
      const loaded = await pi.loadSessionTranscript('/p', 'one', { externalSessionPath: file });
      assert.equal(loaded.model, 'sink-box-1/qwen');
      assert.deepEqual(
        [loaded.contextUsage?.maxTokens, loaded.contextUsage?.percentage],
        [WINDOW, 50],
      );
      // After a compaction that count is old: Sink keeps the one it has, until the next answer.
      const compaction = { type: 'compaction', id: 'c', parentId: 'a', summary: 's' };
      fs.appendFileSync(file, `\n${JSON.stringify(compaction)}`);
      const after = await pi.loadSessionTranscript('/p', 'one', { externalSessionPath: file });
      assert.equal(after.contextUsage ?? null, null);
    } finally {
      await pi.closeAllProcesses();
      ws.cleanup();
    }
  });
});
