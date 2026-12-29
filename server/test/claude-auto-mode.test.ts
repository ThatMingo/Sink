// Claude Code's Auto (owner's screenshot, 2026-12-23): it was off for every model, with "Unavailable with local models"
// also for Claude's own Sonnet on the user's own sign-in. It depends on the chat's model: Claude Code says which of its
// own models have it. Settings → Models' roles don't change that (owner, 2026-12-23). Never for a provider's model.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, describe, it } from 'node:test';
import { pickPermissionModes, permissionModeGroupsFor } from '@sink/shared';
import { createClaudeConnector } from '../src/connectors/claude.js';
import { buildClaudeApprovalRequest } from '../src/connectors/claude/approvals.js';
import { createClaudeModels } from '../src/connectors/claude/models.js';
import type { ClaudeRuntime } from '../src/connectors/claude/runtime.js';
import type { ClaudeSdkModelInfo } from '../src/connectors/claude/sdk-types.js';
import type { LiteLLMRuntimeConfig } from '../src/connectors/types.js';
import { ModelGateway, PASS_HEADER } from '../src/model-gateway.js';
import { fakeClaudeSdkEntry, turnContext, writeFakeClaudeSdk } from './fake-harnesses.js';
import {
  createTestSessionManager,
  createTestWorkspace,
  defaultLiteLLMRuntime,
  testProvider,
  type TestWorkspace,
  waitFor,
} from './test-helpers.js';

/** As Claude Code 2.1.357 lists its own sign-in's models: Haiku 4.5 without a word about Auto. */
const OWN: ClaudeSdkModelInfo[] = [
  { value: 'default', resolvedModel: 'claude-sonnet-5-6', supportsAutoMode: true },
  { value: 'sonnet', resolvedModel: 'claude-sonnet-5-6', supportsAutoMode: true },
  { value: 'opus', resolvedModel: 'claude-opus-5-6', supportsAutoMode: true },
  { value: 'haiku', resolvedModel: 'claude-haiku-5-5', supportsAutoMode: true },
  { value: 'claude-fable-5-1', resolvedModel: 'claude-fable-5-1', supportsAutoMode: true },
  { value: 'claude-haiku-4-5', resolvedModel: 'claude-haiku-4-5' },
];

function capsFor(roles: LiteLLMRuntimeConfig['claudeRoles'] = {}) {
  const runtime = {
    signInModels: OWN,
    cachedSlashCommands: [],
    capabilitiesUpdatedAt: null,
    providerModelEfforts: new Map(),
    effortAsks: new Map(),
  } as unknown as ClaudeRuntime;
  return createClaudeModels(runtime).buildCapabilitiesCache(
    defaultLiteLLMRuntime({
      signIns: ['claude'],
      providers: [testProvider()],
      claudeRoles: roles,
    }),
  );
}

/** The Auto button for one model, as the Composer shows it. */
function autoFor(caps: ReturnType<typeof capsFor>, id: string) {
  const model = caps.models.find((m) => m.id === id);
  assert.ok(model, `${id} is listed`);
  const [group] = permissionModeGroupsFor(caps.permissionModeGroups ?? [], model);
  return group.options.find((o) => o.id === 'auto')!;
}

describe("Claude Code's Auto depends on the model", () => {
  it('can be had with a Claude model on the own sign-in, whatever the roles are', () => {
    const box = 'sink-box-1/qwen';
    for (const roles of [
      {},
      { haiku: box },
      { sonnet: box },
      { opus: 'sink-signin/claude-haiku-4-5' },
      { opus: box, sonnet: box, haiku: box, subagent: box },
    ]) {
      const caps = capsFor(roles);
      for (const id of ['default', 'sonnet', 'opus', 'haiku', 'claude-fable-5-1'])
        assert.equal(
          autoFor(caps, `sink-signin/${id}`).unavailable,
          false,
          `${id} with ${JSON.stringify(roles)}`,
        );
    }
  });

  it('is known for the full name of a model too, as a running chat uses it', () => {
    const runtime = { signInModels: [...OWN, { value: 'old', resolvedModel: 'claude-old-1' }] };
    const { autoSupport } = createClaudeModels(runtime as unknown as ClaudeRuntime);
    const signedIn = { signIns: ['claude' as const] };
    assert.equal(autoSupport('sink-signin/claude-opus-5-6', signedIn), true);
    assert.equal(typeof autoSupport('sink-signin/claude-old-1', signedIn), 'string');
    assert.equal(autoSupport('sink-signin/claude-unknown', signedIn), null);
  });

  it('says the real reason for a model without it', () => {
    const caps = capsFor();
    const none = "Claude Code doesn't offer Auto for this model";
    assert.equal(autoFor(caps, 'sink-signin/claude-haiku-4-5').unavailableReason, none);
    const local = autoFor(caps, 'sink-box-1/qwen');
    assert.equal(local.unavailable, true);
    assert.match(local.unavailableReason!, /Only for Claude models on Claude Code's own sign-in/);
  });

  it('the Composer shows and sends Default where Auto cannot be had', () => {
    const caps = capsFor();
    const shown = (id: string) =>
      pickPermissionModes(
        permissionModeGroupsFor(
          caps.permissionModeGroups ?? [],
          caps.models.find((m) => m.id === id),
        ),
        { permissionMode: 'auto' },
      );
    assert.deepEqual(shown('sink-signin/sonnet'), { permissionMode: 'auto' });
    assert.deepEqual(shown('sink-box-1/qwen'), { permissionMode: 'default' });
    assert.deepEqual(shown('sink-signin/claude-haiku-4-5'), { permissionMode: 'default' });
  });
});

const opened: Array<{ closeAllProcesses: () => Promise<void> }> = [];
after(async () => {
  for (const c of opened) await c.closeAllProcesses().catch(() => undefined);
});

async function withClaude(
  run: (t: {
    ws: TestWorkspace;
    fake: ReturnType<typeof writeFakeClaudeSdk>;
    litellm: LiteLLMRuntimeConfig;
    claude: ReturnType<typeof createClaudeConnector>;
  }) => Promise<void>,
): Promise<void> {
  const ws = createTestWorkspace();
  try {
    const fake = writeFakeClaudeSdk(ws);
    fake.models = OWN;
    fake.noAuto = ['claude-haiku-4-5'];
    const litellm = defaultLiteLLMRuntime({ signIns: ['claude'], providers: [testProvider()] });
    const claude = createClaudeConnector({
      dataDir: ws.dataDir,
      harnessesDir: ws.harnessesDir,
      litellm: () => litellm,
      sdkEntryForTests: fakeClaudeSdkEntry(ws),
    } as Parameters<typeof createClaudeConnector>[0]);
    opened.push(claude);
    await claude.getCapabilities!(litellm);
    fake.started = 0; // the ask for its models above is a start too
    await run({ ws, fake, litellm, claude });
  } finally {
    ws.cleanup();
  }
}

const auto = { permissionMode: 'auto' };

describe('A Claude Code chat in Auto', () => {
  it('starts in Auto, and asks the user where the check is not available', () =>
    withClaude(async ({ ws, fake, litellm, claude }) => {
      const project = await ws.store.createNewProject('auto');
      await claude.sendTurn(
        turnContext(ws, project, { model: 'sink-signin/sonnet', litellm, permissionModes: auto }),
      );
      assert.equal((fake.sent[0] as { permissionMode?: string }).permissionMode, 'auto');
      assert.equal(fake.askedWhenUnchecked, true);
    }));

  it('a live switch to a model without Auto and back: Default, then Auto again', () =>
    withClaude(async ({ ws, fake, litellm, claude }) => {
      const project = await ws.store.createNewProject('auto-switch');
      const send = (model: string, permissionModes: Record<string, string>) =>
        claude.sendTurn(turnContext(ws, project, { model, litellm, permissionModes }));
      const modes = () => fake.sent.map((s) => (s as { permissionMode?: string }).permissionMode);
      await send('sink-signin/sonnet', auto);
      // Back before anything was sent: the chat is still in Auto, and so must Claude Code be.
      await claude.setModel!('sess', 'sink-signin/claude-haiku-4-5');
      await claude.setModel!('sess', 'sink-signin/sonnet');
      await send('sink-signin/sonnet', auto);
      assert.deepEqual(modes(), ['auto', 'auto']);
      await claude.setModel!('sess', 'sink-signin/claude-haiku-4-5');
      await send('sink-signin/claude-haiku-4-5', { permissionMode: 'default' });
      assert.deepEqual(modes(), ['auto', 'auto', 'default']);
      assert.equal(fake.started, 1, 'the same Claude Code goes on');
      await assert.rejects(
        claude.setPermissionModes!('sess', auto, 'sink-signin/claude-haiku-4-5'),
        /Auto is unavailable: Claude Code doesn't offer Auto/,
      );
      await claude.setPermissionModes!('sess', auto, 'sink-signin/sonnet');
    }));

  it("is refused for a provider's model, and never becomes Bypass Permissions", () =>
    withClaude(async ({ ws, fake, litellm, claude }) => {
      const project = await ws.store.createNewProject('auto-local');
      await assert.rejects(
        claude.sendTurn(
          turnContext(ws, project, { model: 'sink-box-1/qwen', litellm, permissionModes: auto }),
        ),
        /Auto is unavailable/,
      );
      assert.equal(fake.started, 0);
    }));

  it('through Sink: a chat saved in Auto goes on in Default after a switch to a local model', () =>
    withClaude(async ({ ws, fake, litellm, claude }) => {
      ws.litellm.getRuntimeConfig = () => litellm;
      const sm = createTestSessionManager(ws, { claude });
      ws.store.mergeCapabilities('claude', await claude.getCapabilities!(litellm));
      const project = await ws.store.createNewProject('auto-saved');
      const { session } = await sm.createSessionAndSend({
        projectId: project.id,
        harnessId: 'claude',
        text: 'one',
        model: 'sink-signin/sonnet',
        permissionModes: auto,
      });
      const idle = () => waitFor(() => !sm.activeTurns.has(session.id));
      await idle();
      assert.equal(ws.store.getSession(session.id)!.permissionModes!.permissionMode, 'auto');
      await sm.updateSession(session.id, { model: 'sink-signin/claude-haiku-4-5' });
      // As the queue and the phone send: with no modes of their own.
      await sm.sendTurn(session.id, { text: 'two' });
      await idle();
      const saved = ws.store.getSession(session.id)!;
      assert.equal(saved.permissionModes!.permissionMode, 'default');
      assert.equal(saved.approvalMode, 'ask', 'never the older Auto, which was Bypass Permissions');
      assert.deepEqual(
        fake.sent.map((s) => (s as { permissionMode?: string }).permissionMode),
        ['auto', 'default'],
      );
      await assert.rejects(
        sm.updateSession(session.id, { permissionModes: auto }),
        /Claude Code doesn't offer Auto for this model/,
      );
    }));
});

describe("Auto's safety check", () => {
  it("goes through Sink's gateway unchanged, both ways, while a role is on a local model", async () => {
    const answer =
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use",' +
      '"safeguard_results":[{"type":"dangerous_tool_use","made":"up"}]}}\n\n';
    const seen: Array<{ beta: unknown; body: string }> = [];
    const anthropic = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        seen.push({ beta: req.headers['anthropic-beta'], body });
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(answer);
      });
    });
    await new Promise<void>((r) => anthropic.listen(0, '127.0.0.1', r));
    const gateway = new ModelGateway({
      providers: () => [],
      anthropicAddress: `http://127.0.0.1:${(anthropic.address() as AddressInfo).port}`,
    });
    try {
      await gateway.start();
      const { pass } = gateway.issue({
        label: 'Claude Code',
        anthropicRoutes: { 'sink-box-1/qwen': { providerId: 'box-1', model: 'qwen' } },
        anthropicLogin: true,
      });
      const body = JSON.stringify({
        model: 'claude-sonnet-5-6',
        safeguards: [{ type: 'dangerous_tool_use', classifier_context: { v: 1 } }],
      });
      const res = await fetch(
        `${await gateway.anthropicAddressForClaude()}/v1/messages?beta=true`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer own-login',
            'anthropic-beta': 'oauth-2025-04-20,dangerous-tool-use-2026-09-03',
            [PASS_HEADER]: pass,
          },
          body,
        },
      );
      assert.equal(await res.text(), answer);
      assert.deepEqual(seen, [{ beta: 'oauth-2025-04-20,dangerous-tool-use-2026-09-03', body }]);
    } finally {
      await gateway.close();
      anthropic.closeAllConnections();
      await new Promise<void>((r) => anthropic.close(() => r()));
    }
  });

  it('an action it could not check is asked for this one time only', async () => {
    const ask = (autoModeUnchecked?: true) =>
      buildClaudeApprovalRequest({
        approvalId: 'a',
        toolName: 'Bash',
        input: { command: 'make' },
        projectPath: '/p',
        context: {
          signal: new AbortController().signal,
          autoModeUnchecked,
          suggestions: [
            {
              type: 'addRules',
              destination: 'session',
              behavior: 'allow',
              rules: [{ toolName: 'Bash', ruleContent: 'make' }],
            },
          ],
        },
      });
    const roles = async (unchecked?: true) => (await ask(unchecked)).options.map((o) => o.role);
    assert.deepEqual(await roles(), ['approve', 'allow_session', 'deny']);
    assert.deepEqual(await roles(true), ['approve', 'deny']);
  });
});
