// Local-model recovery, plan PR 1 (docs/WORK/local-models/RECOVERY-PLAN.md): inside a provider's chat, Claude Code
// reports effort levels for the provider's model (checked live by the owner with a local Qwen, item #7). Sink kept
// none of them, so the picker had no effort levels and the level the owner chose never reached Claude Code. Each test
// failed on master before this change.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, describe, it } from 'node:test';
import type { ThinkingLevel } from '@sink/shared';
import { createClaudeConnector } from '../src/connectors/claude.js';
import { rememberProviderEfforts } from '../src/connectors/claude/turn-state.js';
import { effortForTurn } from '../src/sessions/helpers.js';
import { fakeClaudeSdkEntry, turnContext, writeFakeClaudeSdk } from './fake-harnesses.js';
import {
  createTestWorkspace,
  defaultLiteLLMRuntime,
  testProvider,
  type TestWorkspace,
} from './test-helpers.js';

const opened: Array<{ closeAllProcesses: () => Promise<void> }> = [];
after(async () => {
  for (const c of opened) await c.closeAllProcesses().catch(() => undefined);
});

async function withWorkspace(run: (ws: TestWorkspace) => Promise<void>): Promise<void> {
  const ws = createTestWorkspace();
  try {
    await run(ws);
  } finally {
    ws.cleanup();
  }
}

// What Claude Code 2.1 answered inside a chat on the owner's local Qwen (live check, part 3): one entry per role, the
// provider's model by Sink's picker name, with Claude Code's own effort levels.
const REPORTED = [
  {
    value: 'default',
    displayName: 'Default',
    description: 'qwen',
    resolvedModel: 'sink-box-1/qwen',
    supportsEffort: true,
    supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
  },
  {
    value: 'opus',
    displayName: 'Opus',
    description: 'no levels',
    resolvedModel: 'sink-box-1/qwen',
  },
];

function providerChat(
  ws: TestWorkspace,
  qwen: { thinks?: boolean; thinkingLevels?: ThinkingLevel[] } = {},
) {
  const fake = writeFakeClaudeSdk(ws);
  (fake as unknown as { models: unknown[] }).models = REPORTED;
  const sdk = fakeClaudeSdkEntry(ws);
  fs.writeFileSync(
    sdk,
    fs
      .readFileSync(sdk, 'utf8')
      .replace(
        'gen.supportedModels = async () => [];',
        'gen.supportedModels = async () => state.models ?? [];',
      ),
  );
  const litellm = defaultLiteLLMRuntime({
    providers: [testProvider({ models: { anthropic: [{ name: 'qwen', ...qwen }] } })],
  });
  const claude = createClaudeConnector({
    dataDir: ws.dataDir,
    harnessesDir: ws.harnessesDir,
    litellm: () => litellm,
    sdkEntryForTests: sdk,
  } as Parameters<typeof createClaudeConnector>[0]);
  opened.push(claude);
  return { fake, litellm, claude };
}

describe("Claude Code keeps its own effort levels for a provider's model", () => {
  it('offers no levels before Claude Code has reported any, and says why', () =>
    withWorkspace(async (ws) => {
      const { litellm, claude } = providerChat(ws);
      const caps = await claude.getCapabilities!(litellm, { dataDir: ws.dataDir });
      const qwen = caps.models.find((m) => m.id === 'sink-box-1/qwen');
      assert.ok(qwen);
      assert.equal(qwen.supportsEffort, false);
      assert.deepEqual(qwen.effortLevels, []);
      assert.match(
        qwen.effortPendingReason ?? '',
        /first message/,
        'the picker says why it is grayed out',
      );
    }));

  it('shows the reported levels in the picker after the first message, and adds no models', () =>
    withWorkspace(async (ws) => {
      const { litellm, claude } = providerChat(ws);
      const before = (await claude.getCapabilities!(litellm, { dataDir: ws.dataDir })).models.map(
        (m) => m.id,
      );
      const project = await ws.store.createNewProject('effort');
      await claude.sendTurn(turnContext(ws, project, { model: 'sink-box-1/qwen', litellm }));
      const caps = await claude.getCapabilities!(litellm, { dataDir: ws.dataDir });
      assert.deepEqual(
        caps.models.map((m) => m.id),
        before,
        "Claude Code's own names for the entries are not added",
      );
      const qwen = caps.models.find((m) => m.id === 'sink-box-1/qwen');
      assert.ok(qwen);
      assert.equal(qwen.supportsEffort, true);
      assert.equal(qwen.effortPendingReason, undefined);
      assert.deepEqual(
        qwen.effortLevels.map((l) => l.id),
        ['low', 'medium', 'high', 'xhigh', 'max'],
      );
    }));

  it('sends the level the owner picked, low and high alike', () =>
    withWorkspace(async (ws) => {
      const { fake, litellm, claude } = providerChat(ws);
      const project = await ws.store.createNewProject('effort-send');
      await claude.sendTurn(
        turnContext(ws, project, { model: 'sink-box-1/qwen', effort: 'low', litellm }),
      );
      await claude.sendTurn(
        turnContext(ws, project, { model: 'sink-box-1/qwen', effort: 'high', litellm }),
      );
      assert.deepEqual(
        fake.sent.map((s) => s.effort),
        ['low', 'high'],
      );
    }));

  it('keeps nothing for a sign-in model or for an entry without levels', () => {
    const claude = { providerModelEfforts: new Map() };
    const changed = rememberProviderEfforts(claude, [
      {
        value: 'opus',
        displayName: 'Opus',
        description: '',
        resolvedModel: 'claude-opus-5-5',
        supportsEffort: true,
        supportedEffortLevels: ['low'],
      },
      { value: 'haiku', displayName: 'Haiku', description: '', resolvedModel: 'sink-box-1/small' },
    ]);
    assert.equal(changed, false);
    assert.equal(claude.providerModelEfforts.size, 0);
    assert.equal(rememberProviderEfforts(claude, [REPORTED[0]] as never), true);
    assert.equal(
      rememberProviderEfforts(claude, [REPORTED[0]] as never),
      false,
      'the same report changes nothing',
    );
  });
});

// The owner, 2026-12-28: the levels ticked in Settings → Models reached every harness except Claude Code.
describe('Claude Code offers only the levels ticked in Settings → Models', () => {
  const offered = (qwen: { thinks?: boolean; thinkingLevels?: ThinkingLevel[] }) =>
    new Promise<{ levels: string[]; start?: string; sent: (saved: string) => string | null }>(
      (resolve, reject) => {
        withWorkspace(async (ws) => {
          const { litellm, claude } = providerChat(ws, qwen);
          const read = async () => claude.getCapabilities!(litellm, { dataDir: ws.dataDir });
          const before = (await read()).models[0];
          assert.match(before.effortPendingReason ?? '', /first message/, 'still asked first');
          const project = await ws.store.createNewProject('ticked');
          await claude.sendTurn(turnContext(ws, project, { model: 'sink-box-1/qwen', litellm }));
          const caps = await read();
          const model = caps.models[0];
          assert.equal(model.effortPendingReason, undefined);
          resolve({
            levels: (model.effortLevels ?? []).map((l) => l.id),
            start: model.defaultEffort,
            sent: (saved) => effortForTurn({ model: model.id, effort: saved }, caps),
          });
        }).catch(reject);
      },
    );
  const ALL = ['low', 'medium', 'high', 'xhigh', 'max'];

  it('shows the ticked ones, without Off, which Claude Code does not have', async () => {
    const qwen = await offered({ thinks: true, thinkingLevels: ['off', 'low', 'high', 'max'] });
    assert.deepEqual(qwen.levels, ['low', 'high', 'max']);
    assert.equal(qwen.start, 'low', 'Medium is not ticked, so the first one');
    assert.equal(qwen.sent('high'), 'high');
    assert.equal(qwen.sent('medium'), 'low', 'a saved level that is not ticked is never sent');
  });

  it('starts at Medium when it is ticked', async () => {
    const qwen = await offered({ thinks: true, thinkingLevels: ['low', 'medium'] });
    assert.deepEqual([qwen.levels, qwen.start], [['low', 'medium'], 'medium']);
  });

  it('keeps its own levels when nothing it has is ticked', async () => {
    assert.deepEqual((await offered({})).levels, ALL);
    assert.deepEqual((await offered({ thinks: true })).levels, ALL);
    assert.deepEqual((await offered({ thinks: true, thinkingLevels: ['off'] })).levels, ALL);
    // Levels ticked before Thinks was set to No aren't on the screen any more.
    assert.deepEqual((await offered({ thinks: false, thinkingLevels: ['low'] })).levels, ALL);
  });
});
