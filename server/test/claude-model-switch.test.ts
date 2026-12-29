// The owner's M3 test (2026-12-19): on Claude Code's own sign-in, after the first message the model picker could not
// switch to another model, and a reply that a role had sent to a provider's model (Haiku → a local Qwen) didn't say so.
// Since 2026-12-23 a role never changes the model picked for a chat (last group).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, describe, it } from 'node:test';
import type { ConnectorEvent } from '../src/connectors/types.js';
import { createClaudeConnector } from '../src/connectors/claude.js';
import { createClaudeModels } from '../src/connectors/claude/models.js';
import type { ClaudeRuntime } from '../src/connectors/claude/runtime.js';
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

/** As Claude Code lists its own sign-in's models: a short name, and the model behind it. */
const OWN = [
  { value: 'default', displayName: 'Default', resolvedModel: 'claude-opus-5-6[1m]' },
  { value: 'opus', displayName: 'Opus', resolvedModel: 'claude-opus-5-6' },
  { value: 'sonnet', displayName: 'Sonnet', resolvedModel: 'claude-sonnet-5-6' },
  { value: 'haiku', displayName: 'Haiku', resolvedModel: 'claude-haiku-5-5' },
  { value: 'claude-sonnet-5-5', displayName: 'Sonnet 5.5', resolvedModel: 'claude-sonnet-5-5' },
];

/** Claude Code on its own sign-in, its Haiku role sent to the box's `qwen` (Settings → Models, M3). */
function signedIn(ws: TestWorkspace, roles = { haiku: 'sink-box-1/qwen' }) {
  const fake = writeFakeClaudeSdk(ws);
  fake.models = OWN;
  const litellm = defaultLiteLLMRuntime({
    signIns: ['claude'],
    providers: [testProvider()],
    claudeRoles: roles,
  });
  const claude = createClaudeConnector({
    dataDir: ws.dataDir,
    harnessesDir: ws.harnessesDir,
    litellm: () => litellm,
    sdkEntryForTests: fakeClaudeSdkEntry(ws),
  } as Parameters<typeof createClaudeConnector>[0]);
  opened.push(claude);
  return { fake, litellm, claude };
}

describe('Switching the model of a running Claude Code chat', () => {
  it("switches a sign-in chat at once, by Claude Code's own name for the model", () =>
    withWorkspace(async (ws) => {
      const { fake, litellm, claude } = signedIn(ws);
      // Real Claude Code knows its models by these names and refuses any other (checked with Claude Code 2.1.353).
      fake.knownModels = ['opus', 'sonnet', 'haiku', 'fable', 'claude-haiku-5-5'];
      await claude.getCapabilities!(litellm);
      fake.started = 0; // the ask for its models is a start too
      const project = await ws.store.createNewProject('switch');
      await claude.sendTurn(turnContext(ws, project, { model: 'sink-signin/sonnet', litellm }));
      await claude.setModel!('sess', 'sink-signin/haiku');
      await claude.sendTurn(turnContext(ws, project, { model: 'sink-signin/haiku', litellm }));
      assert.equal(fake.started, 1, 'the same Claude Code goes on');
      assert.deepEqual(
        fake.sent.map((s) => s.model),
        // Haiku's role goes to the box, so Haiku is asked for by its full name: the short one would go there too.
        ['sonnet', 'claude-haiku-5-5'],
      );
    }));

  it("leaves a switch to a provider's model to the next message, which starts Claude Code again", () =>
    withWorkspace(async (ws) => {
      const { fake, litellm, claude } = signedIn(ws);
      fake.knownModels = ['opus', 'sonnet', 'haiku', 'fable'];
      const project = await ws.store.createNewProject('switch-provider');
      await claude.sendTurn(turnContext(ws, project, { model: 'sink-signin/sonnet', litellm }));
      // Claude Code on its login can't take a provider's model: it needs another address and pass.
      await claude.setModel!('sess', 'sink-box-1/qwen');
      await claude.sendTurn(turnContext(ws, project, { model: 'sink-box-1/qwen', litellm }));
      assert.equal(fake.started, 2);
      // A provider's model by its picker name, which no other model has (review M3, finding 10).
      assert.equal(fake.sent[1].model, 'sink-box-1/qwen');
      assert.ok(fake.envs[1].ANTHROPIC_BASE_URL, "the provider's model goes through the gateway");
    }));
});

describe('A role sent to a provider shows where it went', () => {
  it('the line under the reply names the provider that answered, not the sign-in', () =>
    withWorkspace(async (ws) => {
      const { fake, litellm, claude } = signedIn(ws);
      const project = await ws.store.createNewProject('footer');
      const used: Array<string | null | undefined> = [];
      const onEvent = (e: ConnectorEvent) => {
        if (e.type === 'completed') used.push(e.modelUsed);
      };
      const reply = (model: string) => [
        { type: 'assistant', message: { id: `m-${model}`, model, content: [] } },
        { type: 'result', subtype: 'success', is_error: false, result: 'ok', usage: {} },
      ];
      // Claude Code asks for the role by its gateway name; a local server answers with its own name for the model.
      fake.script = reply('sink-box-1/qwen');
      fake.laterScripts = [reply('qwen'), reply('claude-sonnet-5-5')];
      for (let i = 0; i < 3; i++)
        await claude.sendTurn(
          turnContext(ws, project, { model: 'sink-signin/haiku', litellm, onEvent }),
        );
      assert.deepEqual(used, [
        'sink-box-1/qwen',
        'sink-box-1/qwen',
        'sink-signin/claude-sonnet-5-5',
      ]);
    }));

  it('a server that answers under another name than the one asked is still named as the provider', () =>
    withWorkspace(async (ws) => {
      const { fake, litellm, claude } = signedIn(ws);
      const project = await ws.store.createNewProject('footer-other-name');
      const used: Array<string | null | undefined> = [];
      const onEvent = (e: ConnectorEvent) => {
        if (e.type === 'completed') used.push(e.modelUsed);
      };
      // What Claude Code asks for comes first ("init"), then the name the answer carries.
      const reply = (asked: string, answered: string) => [
        { type: 'system', subtype: 'init', model: asked, session_id: 's-1' },
        { type: 'assistant', message: { id: `m-${answered}`, model: answered, content: [] } },
        { type: 'result', subtype: 'success', is_error: false, result: 'ok', usage: {} },
      ];
      fake.script = reply('sink-box-1/qwen', 'qwen4-35b.gguf');
      fake.laterScripts = [
        // The next message goes to the sign-in: what an earlier one asked for doesn't count any more.
        reply('claude-sonnet-5-5', 'claude-sonnet-5-5-20261101'),
      ];
      for (let i = 0; i < 2; i++)
        await claude.sendTurn(
          turnContext(ws, project, { model: 'sink-signin/haiku', litellm, onEvent }),
        );
      assert.deepEqual(used, [
        'sink-box-1/qwen4-35b.gguf',
        'sink-signin/claude-sonnet-5-5-20261101',
      ]);
    }));

  it("a provider's chat with a role on the sign-in names the sign-in for that role's replies", () =>
    withWorkspace(async (ws) => {
      const { fake, litellm, claude } = signedIn(ws, { opus: 'sink-signin/opus' } as never);
      const project = await ws.store.createNewProject('footer-provider');
      const used: Array<string | null | undefined> = [];
      const onEvent = (e: ConnectorEvent) => {
        if (e.type === 'completed') used.push(e.modelUsed);
      };
      const reply = (model: string) => [
        { type: 'assistant', message: { id: `m-${model}`, model, content: [] } },
        { type: 'result', subtype: 'success', is_error: false, result: 'ok', usage: {} },
      ];
      fake.script = reply('qwen');
      fake.laterScripts = [reply('claude-opus-5-5')];
      for (let i = 0; i < 2; i++)
        await claude.sendTurn(
          turnContext(ws, project, { model: 'sink-box-1/qwen', litellm, onEvent }),
        );
      assert.deepEqual(used, ['sink-box-1/qwen', 'sink-signin/claude-opus-5-5']);
    }));

  it("the picker keeps Claude Code's own words, because a role doesn't change what is picked", () => {
    const runtime = {
      signInModels: [
        { value: 'opus', displayName: 'Opus', description: 'Opus 5.5 · Best for everyday tasks' },
        { value: 'sonnet', displayName: 'Sonnet', description: 'Sonnet 5.5 · Efficient' },
        { value: 'haiku', displayName: 'Haiku', description: 'Haiku · Fastest for quick answers' },
      ],
      cachedSlashCommands: [],
      capabilitiesUpdatedAt: null,
      providerModelEfforts: new Map(),
      effortAsks: new Map(),
    } as unknown as ClaudeRuntime;
    const caps = createClaudeModels(runtime).buildCapabilitiesCache(
      defaultLiteLLMRuntime({
        signIns: ['claude'],
        providers: [testProvider()],
        claudeRoles: { haiku: 'sink-box-1/qwen', sonnet: 'sink-signin/opus' },
      }),
    );
    const line = (id: string) => caps.models.find((m) => m.id === id);
    assert.equal(line('sink-signin/haiku')?.description, 'Haiku · Fastest for quick answers');
    assert.equal(line('sink-signin/haiku')?.label, 'Haiku');
    assert.equal(line('sink-signin/sonnet')?.description, 'Sonnet 5.5 · Efficient');
    assert.equal(line('sink-signin/opus')?.description, 'Opus 5.5 · Best for everyday tasks');
  });

  it("a chat with a changed role doesn't replace Claude Code's own model list with that role's model", () =>
    withWorkspace(async (ws) => {
      const { fake, litellm, claude } = signedIn(ws);
      const sdk = fakeClaudeSdkEntry(ws);
      fs.writeFileSync(
        sdk,
        fs
          .readFileSync(sdk, 'utf8')
          .replace(
            'gen.supportedModels = async () => [];',
            'gen.supportedModels = async () => (options.env.ANTHROPIC_DEFAULT_HAIKU_MODEL ? state.roled : state.models) ?? [];',
          ),
      );
      // What Claude Code reports while its Haiku role goes to the box (checked with Claude Code 2.1.353).
      Object.assign(fake, {
        models: [
          { value: 'haiku', displayName: 'Haiku', description: 'Fastest for quick answers' },
        ],
        roled: [
          { value: 'haiku', displayName: 'sink-box-1/qwen', description: 'Custom Haiku model' },
        ],
      });
      const project = await ws.store.createNewProject('own-list');
      await claude.sendTurn(turnContext(ws, project, { model: 'sink-signin/sonnet', litellm }));
      const caps = await claude.getCapabilities!(
        defaultLiteLLMRuntime({ signIns: ['claude'], providers: [testProvider()] }),
        { dataDir: ws.dataDir },
      );
      assert.deepEqual(
        caps.models.filter((m) => m.group === 'Claude Code').map((m) => [m.label, m.description]),
        [['Haiku', 'Fastest for quick answers']],
      );
    }));
});

describe('The model picked for a chat is exactly that model (owner, 2026-12-23)', () => {
  const BOX = 'sink-box-1/qwen';
  const ALL = { opus: BOX, sonnet: BOX, haiku: BOX, subagent: BOX };

  /** What Claude Code is asked for when each of these is picked, each in a chat of its own. */
  async function askedFor(ws: TestWorkspace, roles: object, picks: string[]) {
    const { fake, litellm, claude } = signedIn(ws, roles as never);
    const project = await ws.store.createNewProject('exact');
    for (const [i, model] of picks.entries())
      await claude.sendTurn(turnContext(ws, project, { sessionId: `s${i}`, model, litellm }));
    return { fake, models: fake.sent.map((s) => s.model) };
  }

  it('also with every role on a local model, and the roles still go to Claude Code', () =>
    withWorkspace(async (ws) => {
      const { fake, models } = await askedFor(ws, ALL, [
        'sink-signin/default',
        'sink-signin/opus',
        'sink-signin/sonnet',
        'sink-signin/haiku',
        'sink-signin/claude-sonnet-5-5',
        BOX,
      ]);
      assert.deepEqual(models, [
        'claude-opus-5-6[1m]',
        'claude-opus-5-6',
        'claude-sonnet-5-6',
        'claude-haiku-5-5',
        'claude-sonnet-5-5',
        BOX,
      ]);
      const env = fake.envs.at(-2)!;
      for (const role of ['OPUS', 'SONNET', 'HAIKU'])
        assert.equal(env[`ANTHROPIC_DEFAULT_${role}_MODEL`], BOX, `${role} role`);
      assert.equal(env.CLAUDE_CODE_SUBAGENT_MODEL, BOX, 'subagents');
    }));

  it("also when a role is on another of Claude's own models", () =>
    withWorkspace(async (ws) => {
      const { models } = await askedFor(ws, { sonnet: 'sink-signin/opus' }, ['sink-signin/sonnet']);
      assert.deepEqual(models, ['claude-sonnet-5-6']);
    }));

  it("keeps Claude Code's own short names while no role is changed", () =>
    withWorkspace(async (ws) => {
      const picks = ['default', 'sonnet', 'haiku'];
      const { models } = await askedFor(
        ws,
        {},
        picks.map((p) => `sink-signin/${p}`),
      );
      assert.deepEqual(models, picks);
    }));

  it("never falls back to the role's model when Claude Code doesn't say which model it is", () =>
    withWorkspace(async (ws) => {
      const { fake, litellm, claude } = signedIn(ws);
      fake.models = [{ value: 'haiku', displayName: 'Haiku' }];
      const project = await ws.store.createNewProject('unknown');
      await assert.rejects(
        claude.sendTurn(turnContext(ws, project, { model: 'sink-signin/haiku', litellm })),
        /hasn't said which model "Haiku" is/,
      );
      assert.equal(fake.sent.length, 0, 'nothing was sent');
    }));
});
