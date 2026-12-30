// Any agent asks any agent, parts 2 and 3 (docs/WORK/ASK-ANY-AGENT-PLAN.md): the harnesses get Sink's tools for asking
// other agents, each chat its own pass, for exactly as long as the program (or its thread) that holds it. How the real
// programs take them was tried with Claude Code 2.1.357 and Codex 0.180.0; the real two boxes are checked by
// .github/ci/two-boxes.mjs.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { AgentDoor, type AgentDoorPass, type AgentToolCall } from '../src/agent-door.js';
import type { AgentGitPass } from '../src/agent-git.js';
import {
  buildMcpElicitationApprovalRequest,
  mcpElicitationResponse,
} from '../src/connectors/codex-mapper.js';
import type { CodexMcpServerElicitationRequestParams } from '../src/connectors/codex-rpc.js';
import { createAcpConnector } from '../src/connectors/acp.js';
import { createClaudeConnector } from '../src/connectors/claude.js';
import { createCodexConnector } from '../src/connectors/codex.js';
import { createPiConnector } from '../src/connectors/pi.js';
import sinkAgents, { SINK_PI_DOOR_ENV } from '../src/connectors/pi-extensions/sink-agents.js';
import type { ConnectorApprovalRequest, SendTurnContext } from '../src/connectors/types.js';
import {
  fakeClaudeSdkEntry,
  installFakePiAddOn,
  turnContext,
  withEnv,
  writeFakeClaudeSdk,
  writeFakeCodex,
  writeFakePi,
} from './fake-harnesses.js';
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

/** A door that counts: which passes it gave, for how long a wait, and which still work. */
function fakeDoor() {
  const given: Array<{ chat: string; pass: string; waitMs?: number }> = [];
  const working = new Set<string>();
  /** A pass that went on to another chat: which one, and that chat. */
  const moved: string[][] = [];
  const open = (chat: string) => async (waitMs?: number, keep?: AgentDoorPass) => {
    if (keep) {
      moved.push([keep.pass, chat]);
      return keep;
    }
    // Not `pass-1`: Sink's own model passes are `sink-pass-` and random characters, which can start with a 1.
    const pass = `door-pass-${given.length + 1}`;
    given.push({ chat, pass, waitMs });
    working.add(pass);
    return {
      url: 'http://core:4000/agents/mcp',
      pass,
      instructions: 'What Sink says.',
      revoke: () => void working.delete(pass),
    };
  };
  return { given, working, moved, open };
}

/** GitHub through Sink (agent-git.ts), counted in the same way. */
function fakeGit() {
  const working = new Set<string>();
  const moved: string[][] = [];
  let made = 0;
  const open = (chat: string) => async (keep?: AgentGitPass) => {
    if (keep) {
      moved.push([keep.pass, chat]);
      return keep;
    }
    const pass = `git-pass-${++made}`;
    working.add(pass);
    const env = {
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'http.http://core:4001/.extraHeader',
      GIT_CONFIG_VALUE_0: pass,
    };
    return { env, pass, revoke: () => void working.delete(pass) };
  };
  return { working, moved, open };
}
const noGit = { openAgentGit: () => Promise.reject(new Error('no port')) };

describe('Claude Code gets the tools to ask other agents', () => {
  function claudeIn(ws: TestWorkspace) {
    const fake = writeFakeClaudeSdk(ws);
    const litellm = defaultLiteLLMRuntime({ providers: [testProvider()] });
    const claude = createClaudeConnector({
      dataDir: ws.dataDir,
      harnessesDir: ws.harnessesDir,
      litellm: () => litellm,
      sdkEntryForTests: fakeClaudeSdkEntry(ws),
    } as Parameters<typeof createClaudeConnector>[0]);
    opened.push(claude);
    return { fake, claude };
  }

  it('one pass for the program, over several messages, and it ends with the program', () =>
    withWorkspace(async (ws) => {
      const { fake, claude } = claudeIn(ws);
      const project = await ws.store.createNewProject('ask');
      const door = fakeDoor();
      const ctx = turnContext(ws, project, { openAgentDoor: door.open('sess') });
      await claude.sendTurn(ctx);
      await claude.sendTurn(ctx);
      assert.equal(fake.started, 1);
      assert.deepEqual(door.given, [{ chat: 'sess', pass: 'door-pass-1', waitMs: 240_000 }]);
      assert.deepEqual(fake.mcpServers, [
        {
          sink_agents: {
            type: 'http',
            url: 'http://core:4000/agents/mcp',
            headers: { Authorization: 'Bearer door-pass-1' },
            // Longer than one call waits, or Claude Code would give up on a helper that is still working.
            timeout: 300_000,
            alwaysLoad: true,
          },
        },
      ]);
      assert.ok(
        !Object.values(fake.envs[0]).some((v) => v?.includes('door-pass-1')),
        'the pass is not in the environment, which every command it starts would get',
      );
      assert.deepEqual([...door.working], ['door-pass-1']);
      await claude.closeAllProcesses();
      assert.deepEqual([...door.working], []);
    }));

  it('its commands reach GitHub through Sink, for as long as the program runs', () =>
    withWorkspace(async (ws) => {
      const { fake, claude } = claudeIn(ws);
      const project = await ws.store.createNewProject('ask');
      const git = fakeGit();
      const ctx = turnContext(ws, project, { openAgentGit: git.open('sess') });
      await claude.sendTurn(ctx);
      await claude.sendTurn(ctx);
      assert.equal(fake.envs[0].GIT_CONFIG_VALUE_0, 'git-pass-1');
      assert.deepEqual([...git.working], ['git-pass-1']);
      await claude.closeAllProcesses();
      assert.equal(git.working.size, 0);
      await claude.sendTurn(turnContext(ws, project, { sessionId: 'other', ...noGit }));
      assert.equal(fake.started, 2);
      assert.equal(fake.envs[1].GIT_CONFIG_COUNT, undefined);
    }));

  it('a helper chat gets no tools, and a door that fails keeps no message from being answered', () =>
    withWorkspace(async (ws) => {
      const { fake, claude } = claudeIn(ws);
      const project = await ws.store.createNewProject('ask');
      await claude.sendTurn(turnContext(ws, project));
      const ends: string[] = [];
      await claude.sendTurn(
        turnContext(ws, project, {
          sessionId: 'other',
          openAgentDoor: () => Promise.reject(new Error('no port')),
          onEvent: (e) => {
            if (e.type === 'completed') ends.push(e.status);
          },
        }),
      );
      assert.deepEqual(fake.mcpServers, [undefined, undefined]);
      assert.deepEqual(ends, ['completed']);
    }));

  it('asks the owner before another agent is brought in, and not for looking', () =>
    withWorkspace(async (ws) => {
      const { fake, claude } = claudeIn(ws);
      const project = await ws.store.createNewProject('ask');
      const ask = (tool: string, input: unknown) => ({ ask: { id: tool, tool, input } });
      fake.script = [
        ask('mcp__sink_agents__list_agents', {}),
        ask('mcp__sink_agents__check_helper', { helper: 'h1' }),
        ask('mcp__sink_agents__ask_agent', { agent: 'codex', task: 'look' }),
        // The same tool name on a server of the owner's own is that server's tool.
        ask('mcp__mine__list_agents', {}),
        { type: 'result', subtype: 'success', is_error: false, result: 'ok', usage: {} },
      ];
      const cards: ConnectorApprovalRequest[] = [];
      await claude.sendTurn(
        turnContext(ws, project, {
          openAgentDoor: fakeDoor().open('sess'),
          requestApproval: async (card) => {
            cards.push(card);
            return { approvalId: card.id, optionId: 'deny' } as Awaited<
              ReturnType<SendTurnContext['requestApproval']>
            >;
          },
        }),
      );
      assert.deepEqual(
        cards.map((c) => c.title),
        ['Ask another agent: codex', 'Allow mcp__mine__list_agents'],
      );
      assert.deepEqual(
        (fake.answers as Array<{ behavior: string }>).map((a) => a.behavior),
        ['allow', 'allow', 'deny', 'deny'],
      );
    }));
});

describe('Codex gets the tools to ask other agents', () => {
  const serverIn = (params: unknown) =>
    (params as { config?: { mcp_servers: Record<string, Record<string, unknown>> } }).config
      ?.mcp_servers.sink_agents;

  async function withCodex(
    fakeOptions: Parameters<typeof writeFakeCodex>[1],
    run: (o: {
      send: (patch: Partial<SendTurnContext>) => Promise<void>;
      codex: ReturnType<typeof createCodexConnector>;
      sent: (method: string) => Array<Record<string, unknown>>;
    }) => Promise<void>,
  ) {
    await withWorkspace(async (ws) => {
      const fake = writeFakeCodex(ws, { threads: true, ...fakeOptions });
      await withEnv({ CODEX_BIN: fake.bin }, async () => {
        const litellm = defaultLiteLLMRuntime({ providers: [testProvider()] });
        const codex = createCodexConnector({
          dataDir: ws.dataDir,
          harnessesDir: ws.harnessesDir,
          litellm: () => litellm,
        });
        opened.push(codex);
        const project = await ws.store.createNewProject('ask');
        await run({
          codex,
          send: (patch) => codex.sendTurn(turnContext(ws, project, { litellm, ...patch })),
          sent: (method) =>
            fake
              .sent()
              .filter((m) => m.method === method)
              .map((m) => m.params as Record<string, unknown>),
        });
        await codex.closeAllProcesses();
      });
    });
  }

  it('one program, each chat its own pass, until the program ends', () =>
    withCodex({}, async ({ send, codex, sent }) => {
      const door = fakeDoor();
      for (const chat of ['a', 'b'])
        await send({ sessionId: chat, openAgentDoor: door.open(chat) });
      const starts = sent('thread/start').map(serverIn);
      assert.equal(starts.length, 2);
      for (const [i, server] of starts.entries())
        assert.deepEqual(server, {
          url: 'http://core:4000/agents/mcp',
          http_headers: { Authorization: `Bearer ${door.given[i].pass}` },
          tool_timeout_sec: 300,
          // Codex shows the model the tools themselves, not a search for them.
          omit_tools_from: ['deferred', 'code_mode'],
        });
      // The next message of a chat Codex still has open: Codex keeps the pass it has.
      await send({ sessionId: 'a', externalSessionId: 't1', openAgentDoor: door.open('a') });
      assert.equal(door.given.length, 2);
      assert.equal(door.working.size, 2);
      await codex.closeAllProcesses();
      assert.equal(door.working.size, 0);
    }));

  it('the commands of each chat reach GitHub through Sink with their own pass', async () => {
    await withCodex({}, async ({ send, codex, sent }) => {
      const git = fakeGit();
      for (const chat of ['a', 'b'])
        await send({
          sessionId: chat,
          openAgentGit: git.open(chat),
          markChat: () => `mark-${chat}`,
        });
      const set = sent('thread/start').map(
        (p) =>
          (p.config as Record<string, { set: Record<string, string> }>).shell_environment_policy
            .set,
      );
      assert.deepEqual(
        set.map((env) => [env.SINK_CHAT, env.GIT_CONFIG_COUNT, env.GIT_CONFIG_VALUE_0]),
        [
          ['mark-a', '1', 'git-pass-1'],
          ['mark-b', '1', 'git-pass-2'],
        ],
      );
      assert.equal(git.working.size, 2);
      await codex.closeAllProcesses();
      assert.equal(git.working.size, 0);
    });
    await withCodex({ fail: ['thread/start'] }, async ({ send }) => {
      const git = fakeGit();
      await assert.rejects(send({ openAgentGit: git.open('sess') }), /refused by the fake/);
      assert.equal(git.working.size, 0);
    });
  });

  it('a reopened chat gets a new pass, and so does its copy under another provider', () =>
    withCodex({ resumeProvider: 'another' }, async ({ send, sent }) => {
      const door = fakeDoor();
      await send({ externalSessionId: 'old', openAgentDoor: door.open('sess') });
      assert.equal(serverIn(sent('thread/resume')[0])?.url, 'http://core:4000/agents/mcp');
      assert.deepEqual(serverIn(sent('thread/fork')[0])?.http_headers, {
        Authorization: 'Bearer door-pass-2',
      });
      assert.deepEqual(
        [...door.working],
        ['door-pass-2'],
        'the old copy is put away with its pass',
      );
    }));

  // Codex gave a local model every tool of the owner's ChatGPT apps in full: 200,000 tokens before the first word.
  it("a provider's model goes without the ChatGPT apps, new, reopened or moved; OpenAI's own keeps them", async () => {
    const appsIn = (params: Record<string, unknown>) =>
      (params.config as Record<string, unknown> | undefined)?.['features.apps'];
    const signedIn = defaultLiteLLMRuntime({ providers: [testProvider()], signIns: ['codex'] });
    const own = { model: 'sink-signin/gpt-5.4', litellm: signedIn };
    await withCodex({ resumeProvider: 'another' }, async ({ send, sent }) => {
      await send({});
      await send({ sessionId: 'moved', externalSessionId: 'old' });
      for (const method of ['thread/start', 'thread/resume', 'thread/fork'])
        assert.deepEqual(sent(method).map(appsIn), [false], method);
    });
    await withCodex({ resumeProvider: 'another' }, async ({ send, sent }) => {
      await send(own);
      await send({ ...own, sessionId: 'moved', externalSessionId: 'old' });
      for (const method of ['thread/start', 'thread/resume', 'thread/fork'])
        assert.deepEqual(sent(method).map(appsIn), [undefined], method);
    });
  });

  it('no tools in a helper chat, and no pass is left when a chat could not start', async () => {
    await withCodex({}, async ({ send, sent }) => {
      await send({});
      assert.deepEqual(sent('thread/start')[0].config, { 'features.apps': false });
    });
    await withCodex({ fail: ['thread/start'] }, async ({ send }) => {
      const door = fakeDoor();
      await assert.rejects(send({ openAgentDoor: door.open('sess') }), /refused by the fake/);
      assert.equal(door.given.length, 1);
      assert.equal(door.working.size, 0);
    });
  });
});

describe("Codex's question whether a tool may run", () => {
  /** As Codex 0.180.0 sends it. */
  const question = (over: Record<string, unknown> = {}) =>
    ({
      threadId: 't',
      turnId: 'u',
      serverName: 'sink_agents',
      mode: 'form',
      message: 'Allow the sink_agents MCP server to run tool "ask_agent"?',
      requestedSchema: { type: 'object', properties: {} },
      _meta: {
        codex_approval_kind: 'mcp_tool_call',
        persist: ['session', 'always'],
        tool_name: 'ask_agent',
        tool_title: 'Ask an agent',
        tool_params: { agent: 'claude', task: 'hi' },
      },
      ...over,
    }) as CodexMcpServerElicitationRequestParams;

  it('shows what will be asked, with Approve, Allow for session and Deny', () => {
    const params = question();
    const card = buildMcpElicitationApprovalRequest('c', params);
    assert.equal(card.kind, 'tool_use');
    assert.equal(card.title, 'Ask another agent: claude');
    assert.deepEqual(card.toolInput, { agent: 'claude', task: 'hi' });
    const answer = (optionId: string, cancelled = false) =>
      mcpElicitationResponse(card, params, { approvalId: 'c', optionId, cancelled } as Parameters<
        typeof mcpElicitationResponse
      >[2]);
    assert.deepEqual(
      card.options.map((o) => [o.label, answer(o.id)]),
      [
        ['Approve', { action: 'accept', content: {}, _meta: null }],
        ['Allow for session', { action: 'accept', content: {}, _meta: { persist: 'session' } }],
        ['Deny', { action: 'decline', content: null, _meta: null }],
      ],
    );
    assert.equal(answer('accept', true).action, 'cancel');
  });

  it("names the tool and its server for the owner's own MCP servers", () => {
    const card = buildMcpElicitationApprovalRequest(
      'c',
      question({
        serverName: 'blender',
        _meta: { codex_approval_kind: 'mcp_tool_call', tool_name: 'render' },
      }),
    );
    assert.equal(card.title, 'Allow render (blender)');
    assert.deepEqual(
      card.options.map((o) => o.label),
      ['Approve', 'Deny'],
    );
  });

  it('leaves a real form of an MCP server as it was', () => {
    const card = buildMcpElicitationApprovalRequest('c', question({ _meta: null }));
    assert.equal(card.kind, 'user_input');
    assert.equal(card.title, 'MCP: sink_agents');
  });
});

describe('Pi gets the tools to ask other agents', () => {
  async function withPi(
    fakeOpts: Parameters<typeof writeFakePi>[1],
    run: (p: {
      ws: TestWorkspace;
      pi: ReturnType<typeof createPiConnector>;
      fake: ReturnType<typeof writeFakePi>;
      send: (chat: string, more?: Partial<SendTurnContext>) => Promise<void>;
    }) => Promise<void>,
  ): Promise<void> {
    await withWorkspace(async (ws) => {
      const fake = writeFakePi(ws, fakeOpts);
      installFakePiAddOn(ws);
      await withEnv({ SINK_PI_BIN: fake.bin }, async () => {
        const litellm = defaultLiteLLMRuntime({ providers: [testProvider()] });
        const pi = createPiConnector({
          dataDir: ws.dataDir,
          harnessesDir: ws.harnessesDir,
          litellm: () => litellm,
        });
        opened.push(pi);
        const project = await ws.store.createNewProject('ask');
        await run({
          ws,
          pi,
          fake,
          send: (sessionId, more) =>
            pi.sendTurn(
              turnContext(ws, project, {
                sessionId,
                permissionModes: { piPermissions: 'allow' },
                ...more,
              }),
            ),
        });
      });
    });
  }

  it('one pass for the program, which moves along when Pi goes on with another chat', () =>
    withPi({}, async ({ pi, fake, send }) => {
      const door = fakeDoor();
      await send('one', { openAgentDoor: door.open('one') });
      await send('one', { openAgentDoor: door.open('one') });
      assert.deepEqual(door.moved, []);
      await send('two', { openAgentDoor: door.open('two') });
      assert.equal(fake.starts().length, 1, 'the ready Pi is used again');
      assert.deepEqual(door.given, [{ chat: 'one', pass: 'door-pass-1', waitMs: 240_000 }]);
      assert.deepEqual(door.moved, [['door-pass-1', 'two']]);
      assert.deepEqual(JSON.parse(fake.starts()[0].door!), {
        name: 'sink_agents',
        instructions: 'What Sink says.',
        config: {
          url: 'http://core:4000/agents/mcp',
          headers: { Authorization: 'Bearer door-pass-1' },
          // Shown to the model like Pi's own tools, and longer than one call waits.
          exposure: 'direct',
          timeout: 300,
        },
      });
      assert.ok(
        fake.starts()[0].args.some((a) => /pi-extensions[/\\]sink-agents\.(ts|js)$/.test(a)),
      );
      await pi.closeAllProcesses();
      assert.deepEqual([...door.working], []);
    }));

  it('the mark of the chat, for sink-install, moves along too, also in a helper chat', () =>
    withPi({}, async ({ send }) => {
      const marked: Array<[string, string | undefined]> = [];
      const markChat = (chat: string) => (keep?: string) => {
        marked.push([chat, keep]);
        return keep ?? 'mark-1';
      };
      for (const chat of ['one', 'one', 'two']) await send(chat, { markChat: markChat(chat) });
      assert.deepEqual(marked, [
        ['one', undefined],
        ['two', 'mark-1'],
      ]);
    }));

  it('GitHub through Sink moves along to the next chat, and ends with Pi', () =>
    withPi({}, async ({ pi, fake, send }) => {
      const git = fakeGit();
      for (const chat of ['one', 'one', 'two']) await send(chat, { openAgentGit: git.open(chat) });
      assert.deepEqual(
        fake.starts().map((s) => s.git),
        ['git-pass-1'],
      );
      assert.deepEqual(git.moved, [['git-pass-1', 'two']]);
      await pi.closeAllProcesses();
      assert.equal(git.working.size, 0);
    }));

  it('a helper chat never goes on in a Pi that has the tools, nor the other way round', () =>
    withPi({}, async ({ fake, send }) => {
      const door = fakeDoor();
      await send('boss', { openAgentDoor: door.open('boss') });
      await send('helper');
      await send('helper2');
      await send('boss2', { openAgentDoor: door.open('boss2') });
      assert.deepEqual(
        fake
          .starts()
          .map((s) => [
            Boolean(s.door),
            s.args.some((a) => /pi-extensions[/\\]sink-agents\.(ts|js)$/.test(a)),
          ]),
        [
          [true, true],
          [false, false],
        ],
      );
      assert.deepEqual(door.moved, [['door-pass-1', 'boss2']]);
    }));

  it('a door that fails keeps no message from being answered', () =>
    withPi({}, async ({ fake, send }) => {
      const ends: string[] = [];
      await send('one', {
        openAgentDoor: () => Promise.reject(new Error('no port')),
        onEvent: (e) => {
          if (e.type === 'completed') ends.push(e.status);
        },
      });
      assert.deepEqual(ends, ['completed']);
      assert.equal(fake.starts()[0].door, undefined);
    }));

  const question = (tool: string) => ({
    type: 'extension_ui_request',
    id: 'ui-1',
    method: 'select',
    title: `pi-kit permissions\n\n  ${tool}`,
    options: ['Allow once', 'Allow for this session', 'Deny', 'Deny with message…'],
  });
  const started = (id: string, tool: string, args: object) => ({
    type: 'tool_execution_start',
    toolCallId: id,
    toolName: tool,
    args,
  });
  const ASK = 'mcp__sink_agents__ask_agent';
  const cardFor = async (events: object[]) => {
    const cards: ConnectorApprovalRequest[] = [];
    await withPi({ promptEvents: [{ type: 'agent_start' }, ...events] }, async ({ send }) =>
      send('one', {
        permissionModes: { piPermissions: 'rules' },
        requestApproval: async (card) => {
          cards.push(card);
          return { approvalId: card.id, optionId: card.options[0].id } as Awaited<
            ReturnType<SendTurnContext['requestApproval']>
          >;
        },
      }),
    );
    assert.equal(cards.length, 1);
    return cards[0];
  };

  it("shows on its question what the tool was given, which Pi's add-on leaves out", async () => {
    const task = { agent: 'codex', task: 'look' };
    const card = await cardFor([started('a', ASK, task), question(ASK)]);
    assert.equal(card.title, 'Ask another agent: codex');
    assert.deepEqual([card.toolInput, card.command, card.detail], [task, null, ASK]);
    const own = await cardFor([
      started('a', 'mcp__blender__render', { n: 1 }),
      question('mcp__blender__render'),
    ]);
    assert.equal(own.title, 'Pi wants to use a tool');
    assert.deepEqual(own.toolInput, { n: 1 });
  });

  it('shows nothing it is not sure of: two calls of one name, or a command that looks like one', async () => {
    const two = await cardFor([
      started('a', ASK, { agent: 'codex', task: 'x' }),
      started('b', ASK, { agent: 'claude', task: 'y' }),
      question(ASK),
    ]);
    assert.deepEqual(
      [two.title, two.command, two.toolInput],
      ['Pi wants to use a tool', `  ${ASK}`, undefined],
    );
    const command = await cardFor([
      started('a', ASK, { agent: 'codex' }),
      question(`bash: ${ASK}`),
    ]);
    assert.deepEqual([command.command, command.toolInput], [`  bash: ${ASK}`, undefined]);
  });

  // A friend's Pi helper went on asking after they chose Allow everything in its chat (2026-12-30).
  it('asks nothing more once the owner chose Allow everything, also in the middle of a reply', async () => {
    const events = { promptEvents: [{ type: 'agent_start' }], laterEvents: [question('bash: ls')] };
    const answers = async (start: string, change?: string) => {
      const cards: ConnectorApprovalRequest[] = [];
      let given: unknown;
      await withPi(events, async ({ pi, fake, send }) => {
        await send('one', {
          permissionModes: { piPermissions: start },
          onEvent: (e) => {
            if (change && e.type !== 'completed')
              void pi.setPermissionModes!('one', { piPermissions: change });
          },
          requestApproval: async (card) => {
            cards.push(card);
            const deny = card.options.find((o) => o.role === 'deny')!;
            return { approvalId: card.id, optionId: deny.id } as Awaited<
              ReturnType<SendTurnContext['requestApproval']>
            >;
          },
        });
        given = fake.sent().find((m) => m.type === 'extension_ui_response')?.value;
      });
      return [cards.length, given];
    };
    assert.deepEqual(await answers('rules'), [1, 'Deny']);
    assert.deepEqual(await answers('rules', 'allow'), [0, 'Allow once']);
    // An add-on the owner put in their own Pi.
    assert.deepEqual(await answers('allow'), [0, 'Allow once']);
  });

  it('says in words what Pi wants, not the name of its add-on (owner, 2026-12-27)', async () => {
    const titles = [];
    for (const asked of ['bash: ls', 'write: a.txt', 'edit: a.txt', 'read: /etc/hosts', 'grep: x'])
      titles.push((await cardFor([question(asked)])).title);
    assert.deepEqual(titles, [
      'Pi wants to run a command',
      'Pi wants to change a file',
      'Pi wants to change a file',
      'Pi wants to read a file',
      'Pi wants to use a tool',
    ]);
  });

  it("Sink's add-on takes the pass out of what Pi's commands get, and keeps it for the next chat", () => {
    const door = {
      name: 'sink_agents',
      instructions: 'What Sink says.',
      config: { url: 'http://core/agents/mcp' },
    };
    process.env[SINK_PI_DOOR_ENV] = JSON.stringify(door);
    const registered: unknown[] = [];
    const pi = {
      registerMcpServer: (...args: unknown[]) => void registered.push(args),
      on: () => {},
    };
    sinkAgents(pi);
    assert.equal(process.env[SINK_PI_DOOR_ENV], undefined);
    sinkAgents(pi);
    assert.deepEqual(registered, [
      [door.name, door.config],
      [door.name, door.config],
    ]);
    // A Pi from before it had MCP.
    assert.doesNotThrow(() =>
      sinkAgents({ on: () => assert.fail('no tools, so no text about them') }),
    );
  });

  it("Sink's add-on tells Pi's model what the door says, which Pi itself leaves out", () => {
    process.env[SINK_PI_DOOR_ENV] = JSON.stringify({
      name: 'sink_agents',
      instructions: 'What Sink says.',
      config: {},
    });
    type Handler = Parameters<Parameters<typeof sinkAgents>[0]['on']>[1];
    const handlers: Handler[] = [];
    sinkAgents({
      registerMcpServer: () => {},
      on: (_event, handler) => void handlers.push(handler),
    });
    const [start] = handlers;
    const sections: Record<string, string> = { owner: 'mine' };
    assert.equal(start({ systemPrompt: 'Pi.', systemPromptOptions: { sections } }), undefined);
    assert.deepEqual(sections, { owner: 'mine', sink_agents: 'What Sink says.' });
    // A Pi without sections.
    assert.deepEqual(start({ systemPrompt: 'Pi.' }), { systemPrompt: 'Pi.\n\nWhat Sink says.' });
  });
});

describe('an added agent gets the tools to ask other agents', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const program = path.join(here, '../src/connectors/agent-side/sink-agents-stdio.ts');

  async function withAgent(
    flags: string,
    run: (a: {
      agent: ReturnType<typeof createAcpConnector>;
      send: (chat: string, more?: Partial<SendTurnContext>) => Promise<string[]>;
      sent: () => Array<Record<string, any>>;
    }) => Promise<void>,
  ): Promise<void> {
    await withWorkspace(async (ws) => {
      const log = path.join(ws.rootDir, 'acp.log');
      const litellm = defaultLiteLLMRuntime();
      const agent = createAcpConnector(
        {
          id: 'acp:fake',
          name: 'Fake',
          command: `"${process.execPath}" '${path.join(here, 'fake-acp-agent.mjs')}' "${log}" ${flags}`,
        } as Parameters<typeof createAcpConnector>[0],
        { dataDir: ws.dataDir, harnessesDir: ws.harnessesDir, litellm: () => litellm },
      );
      opened.push(agent);
      const project = await ws.store.createNewProject('ask');
      await run({
        agent,
        send: async (sessionId, more) => {
          const ends: string[] = [];
          await agent.sendTurn(
            turnContext(ws, project, {
              sessionId,
              model: null,
              onEvent: (e) => {
                if (e.type === 'completed') ends.push(e.status);
              },
              ...more,
            }),
          );
          return ends;
        },
        sent: () =>
          fs
            .readFileSync(log, 'utf8')
            .trim()
            .split('\n')
            .map((l) => JSON.parse(l)),
      });
    });
  }
  const servers = (sent: Array<Record<string, any>>) =>
    sent.filter((m) => /^session\/(new|load)$/.test(m.method)).map((m) => m.params.mcpServers);

  it('by the web address when it takes one, also in a reopened chat, until its program ends', () =>
    withAgent('http', async ({ agent, send, sent }) => {
      const door = fakeDoor();
      assert.deepEqual(await send('one', { openAgentDoor: door.open('one') }), ['completed']);
      // Its own time limit isn't known: the wait stays under the shortest one of any harness.
      assert.deepEqual(door.given, [{ chat: 'one', pass: 'door-pass-1', waitMs: undefined }]);
      assert.deepEqual([...door.working], ['door-pass-1']);
      await agent.closeAllProcesses();
      assert.deepEqual([...door.working], []);
      await send('one', { openAgentDoor: door.open('one'), externalSessionId: 'acp-1' });
      const server = (pass: string) => [
        {
          type: 'http',
          name: 'sink_agents',
          url: 'http://core:4000/agents/mcp',
          headers: [{ name: 'Authorization', value: `Bearer ${pass}` }],
        },
      ];
      assert.deepEqual(servers(sent()), [server('door-pass-1'), server('door-pass-2')]);
      const env = Object.values(sent()[0].env as Record<string, string>);
      assert.ok(!env.some((v) => v.includes('door-pass')), 'not in its environment');
    }));

  it('its commands reach GitHub through Sink, until its program ends', () =>
    withAgent('', async ({ agent, send, sent }) => {
      const git = fakeGit();
      assert.deepEqual(await send('one', { openAgentGit: git.open('one') }), ['completed']);
      assert.equal(sent()[0].env.GIT_CONFIG_VALUE_0, 'git-pass-1');
      assert.deepEqual([...git.working], ['git-pass-1']);
      await agent.closeAllProcesses();
      assert.equal(git.working.size, 0);
      assert.deepEqual(await send('two', noGit), ['completed']);
    }));

  it("as a program of Sink's when it doesn't, with the pass given to that program only", () =>
    withAgent('', async ({ send, sent }) => {
      await send('one', { openAgentDoor: fakeDoor().open('one') });
      const [[server]] = servers(sent());
      assert.ok(path.isAbsolute(server.command) && server.command.endsWith('/node'));
      assert.deepEqual(server.args, [program]);
      assert.deepEqual(server.env, [
        { name: 'SINK_DOOR_URL', value: 'http://core:4000/agents/mcp' },
        { name: 'SINK_DOOR_PASS', value: 'door-pass-1' },
      ]);
      assert.equal(sent()[0].env.SINK_DOOR_PASS, undefined);
    }));

  it('works without them: a helper chat, a door that fails, an agent that refuses them', async () => {
    await withAgent('http', async ({ send, sent }) => {
      assert.deepEqual(await send('helper'), ['completed']);
      const broken = () => Promise.reject(new Error('no port'));
      assert.deepEqual(await send('other', { openAgentDoor: broken }), ['completed']);
      assert.deepEqual(servers(sent()), [[], []]);
    });
    await withAgent('no-mcp', async ({ send, sent }) => {
      assert.deepEqual(await send('one', { openAgentDoor: fakeDoor().open('one') }), ['completed']);
      assert.deepEqual(
        servers(sent()).map((s) => s.length),
        [1, 0],
      );
    });
    // Signing in first is another matter: asking twice changes nothing.
    await withAgent('auth', async ({ send, sent }) => {
      await assert.rejects(send('one', { openAgentDoor: fakeDoor().open('one') }), /sign in first/);
      assert.equal(servers(sent()).length, 1);
    });
  });

  it("Sink's program passes calls on to the door, several at once, and ends one that is given up", async () => {
    const calls: AgentToolCall[] = [];
    const door = new AgentDoor({
      tools: [
        {
          name: 'ask_agent',
          title: 'Ask',
          description: 'Asks.',
          inputSchema: { type: 'object' },
          annotations: { readOnlyHint: false, openWorldHint: true },
        },
      ],
      instructions: () => 'Other agents: Pi.',
      call: async (call) => {
        calls.push(call);
        if (call.args.task === 'slow')
          await new Promise((r) => call.signal.addEventListener('abort', r, { once: true }));
        return { text: `did ${String(call.args.task)}` };
      },
    });
    const pass = await door.issue('chat');
    const child = spawn(process.execPath, [program], {
      env: { SINK_DOOR_URL: pass.url, SINK_DOOR_PASS: pass.pass },
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    try {
      const answers = new Map<number, (message: any) => void>();
      readline.createInterface({ input: child.stdout }).on('line', (line) => {
        const message = JSON.parse(line);
        answers.get(message.id)?.(message);
      });
      const tell = (message: object) =>
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
      const ask = (id: number, method: string, params: object = {}) =>
        new Promise<any>((resolve) => {
          answers.set(id, resolve);
          tell({ id, method, params });
        });
      const use = (id: number, task: string) =>
        ask(id, 'tools/call', { name: 'ask_agent', arguments: { task } });

      const init = await ask(1, 'initialize', { protocolVersion: '2025-06-18' });
      assert.equal(init.result.protocolVersion, '2025-06-18');
      assert.equal(init.result.instructions, 'Other agents: Pi.');
      tell({ method: 'notifications/initialized' });
      const list = await ask(2, 'tools/list');
      assert.equal(list.result.tools[0].name, 'ask_agent');

      void use(3, 'slow');
      const quick = await use(4, 'quick');
      assert.equal(quick.result.content[0].text, 'did quick');
      const slow = calls.find((c) => c.args.task === 'slow')!;
      assert.deepEqual([slow.sessionId, slow.signal.aborted], ['chat', false]);
      const ended = new Promise((r) => slow.signal.addEventListener('abort', r, { once: true }));
      tell({ method: 'notifications/cancelled', params: { requestId: 3 } });
      await ended;

      pass.revoke();
      const refused = await use(5, 'late');
      assert.match(refused.error.message, /not valid/);
      await door.close();
      const gone = await use(6, 'later');
      assert.match(gone.error.message, /can't be reached/);

      const exited = new Promise((r) => child.once('exit', r));
      child.stdin.end();
      assert.equal(await exited, 0);
    } finally {
      child.kill('SIGKILL');
      await door.close();
    }
  });
});
