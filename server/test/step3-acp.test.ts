import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { AddedHarness, Attachment, Session, Turn } from '@sink/shared';
import { harnessColor, harnessInfo, listHarnessIds } from '@sink/shared';
import { createAcpConnector } from '../src/connectors/acp.js';
import { splitCommand } from '../src/connectors/acp-rpc.js';
import { SessionManager } from '../src/session-manager.js';
import { SinkStore } from '../src/store.js';
import { withEnv } from './fake-harnesses.js';
import { createMockConnector, createTestWorkspace, type TestWorkspace } from './test-helpers.js';

const agent = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fake-acp-agent.mjs');
const until = async (ok: () => boolean, what: string) => {
  for (let i = 0; i < 300; i++) {
    if (ok()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.fail(`Timed out: ${what}`);
};

interface Setup {
  ws: TestWorkspace;
  manager: SessionManager;
  harness: AddedHarness;
  projectId: string;
  sent: () => Array<Record<string, any>>;
  turns: (id: string) => Turn[];
  session: (id: string) => Session;
  send: (text: string, extra?: object) => Promise<{ session: Session; turn: Turn }>;
  finished: (sessionId: string) => Promise<Turn>;
  newManager: () => SessionManager;
}

async function withAcp(flags: string, run: (s: Setup) => Promise<void>): Promise<void> {
  const ws = createTestWorkspace();
  const managers: SessionManager[] = [];
  const log = path.join(ws.rootDir, 'acp.log');
  const newManager = () => {
    const manager = new SessionManager({
      config: ws.config,
      store: ws.store,
      litellm: ws.litellm,
      connectors: { pi: createMockConnector('pi') },
      createAcpConnector: (h) =>
        createAcpConnector(h, {
          dataDir: ws.dataDir,
          harnessesDir: ws.harnessesDir,
          litellm: () => ws.litellm.getRuntimeConfig(),
        }),
      broadcast: (e) => void ws.events.push(e),
    });
    managers.push(manager);
    return manager;
  };
  try {
    const manager = newManager();
    const harness = await manager.addHarness(
      'Fake Agent',
      `"${process.execPath}" '${agent}' "${log}" ${flags}`,
    );
    const projectId = (await ws.store.createNewProject('demo')).id;
    const turns = (id: string) => ws.store.getSessionTurns(id);
    await run({
      ws,
      manager,
      harness,
      projectId,
      newManager,
      turns,
      session: (id) => ws.store.getSession(id)!,
      sent: () =>
        fs.existsSync(log)
          ? fs
              .readFileSync(log, 'utf8')
              .trim()
              .split('\n')
              .map((l) => JSON.parse(l))
          : [],
      send: (text, extra = {}) =>
        manager.createSessionAndSend({ projectId, harnessId: harness.id, text, ...extra }),
      finished: async (id) => {
        await until(() => ws.store.getSession(id)?.activeTurnId === null, 'the turn');
        return turns(id).at(-1)!;
      },
    });
  } finally {
    await Promise.all(managers.map((m) => m.stopAllRunningWork()));
    ws.cleanup();
  }
}

describe('Step 3: start commands', () => {
  it('are split like a shell would, without running one', () => {
    assert.deepEqual(splitCommand(`npx -y "my agent" --x='a b' c\\ d ""`), [
      'npx',
      '-y',
      'my agent',
      '--x=a b',
      'c d',
      '',
    ]);
    assert.deepEqual(splitCommand('agent $HOME;ls|cat'), ['agent', '$HOME;ls|cat']);
    assert.throws(() => splitCommand('agent "open'), /never closed/);
    assert.throws(() => splitCommand('   '), /empty/);
  });
});

describe('Step 3: added harnesses', () => {
  it('are kept, named and coloured, and starting one is only done by a message', async () => {
    await withAcp('', async ({ ws, manager, harness, sent }) => {
      assert.equal(harness.id, 'acp:fake-agent');
      const status = manager.getHarnessStatuses().find((h) => h.id === harness.id)!;
      assert.equal(status.displayName, 'Fake Agent');
      assert.equal(status.badge, 'Fa');
      assert.equal(status.connectionState, 'connected');
      assert.ok(Object.values(status.capabilities).every((c) => c === 'unknown'));
      await manager.refreshHarnessStatuses(true);
      await manager.refreshProjectSessions(ws.store.listProjects()[0].id);
      assert.deepEqual(sent(), [], 'no process was started');

      const again = new SinkStore(ws.config);
      assert.deepEqual(again.getSettings().harnesses.added, [harness]);
      assert.ok(listHarnessIds(again.getSettings().harnesses.added).includes(harness.id));
      assert.equal(harnessInfo(harness.id, [harness]).displayName, 'Fake Agent');
      assert.equal(harnessColor(harness.id, again.getSettings().harnesses), '#9AA3B2');
    });
  });

  it('are not changed through the settings, and stay when settings are reset', async () => {
    await withAcp('', async ({ ws, harness }) => {
      assert.throws(
        () => ws.store.updateSettings({ harnesses: { added: [] } }),
        /harnesses\.added/,
      );
      ws.store.updateSettings({ harnesses: { colors: { [harness.id]: '#123456' } as never } });
      assert.equal(harnessColor(harness.id, ws.store.getSettings().harnesses), '#123456');
      assert.equal(ws.store.resetSettings().harnesses.added.length, 1);
    });
  });

  it('have a name of their own', async () => {
    await withAcp('', async ({ manager }) => {
      await assert.rejects(manager.addHarness('fake agent', 'x'), /already a harness/);
      await assert.rejects(manager.addHarness('Codex', 'x'), /already a harness/);
      const other = await manager.addHarness('Fake-Agent!', 'x');
      assert.equal(other.id, 'acp:fake-agent-2');
      const status = manager.getHarnessStatuses().find((h) => h.id === other.id)!;
      assert.equal(status.connectionState, 'disconnected');
      assert.match(status.disconnectReason!, /not found: x/);
    });
  });

  it('can be deleted: their sessions stay readable, and adding the name again brings them back', async () => {
    await withAcp('', async ({ ws, manager, harness, send, finished, session }) => {
      const { session: s } = await send('hang please');
      await until(
        () => manager.getRunningWorkSummary().runningProcesses.length === 1,
        'the process',
      );
      await assert.rejects(manager.removeHarness(harness.id), /actively working/);
      await manager.interruptSession(s.id);
      await finished(s.id);
      ws.store.updateSettings({ harnesses: { defaultHarness: harness.id } });
      await manager.removeHarness(harness.id);
      assert.equal(manager.getRunningWorkSummary().runningProcesses.length, 0);
      assert.equal(manager.hasHarness(harness.id), false);
      assert.equal(ws.store.getSettings().harnesses.defaultHarness, null);
      assert.equal(ws.store.getSettings().harnesses.added[0].command, '');
      assert.equal(session(s.id).readOnly, true);
      const transcript = await manager.getSessionTranscript(s.id);
      assert.equal(transcript.turns.length, 1);
      await assert.rejects(
        manager.sendTurn(s.id, { text: 'more', mode: 'send' }),
        /deleted in Settings/,
      );
      const { markdown } = await manager.exportSessionMarkdown(s.id);
      assert.match(markdown, /\*\*Harness:\*\* Fake Agent/);

      const back = await manager.addHarness('Fake Agent', harness.command);
      assert.equal(back.id, harness.id);
      assert.equal(session(s.id).readOnly, false);
    });
  });
});

describe('Step 3: an ACP session', () => {
  it('passes only what the user wrote, no client abilities, and only its own MCP server', async () => {
    await withAcp('', async ({ send, finished, sent, session }) => {
      const { session: s } = await send('Hello there');
      await finished(s.id);
      const msgs = sent();
      const init = msgs.find((m) => m.method === 'initialize')!;
      assert.equal(init.params.protocolVersion, 1);
      assert.deepEqual(init.params.clientCapabilities, {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      });
      const created = msgs.find((m) => m.method === 'session/new')!;
      assert.deepEqual(Object.keys(created.params).sort(), ['cwd', 'mcpServers']);
      // Sink's tools to ask other agents (ask-others-connectors.test.ts), and nothing else.
      assert.deepEqual(
        created.params.mcpServers.map((m: { name: string }) => m.name),
        ['sink_agents'],
      );
      const prompt = msgs.find((m) => m.method === 'session/prompt')!;
      assert.deepEqual(prompt.params, {
        sessionId: 'acp-1',
        prompt: [{ type: 'text', text: 'Hello there' }],
      });
      assert.equal(session(s.id).externalSessionId, 'acp-1');
    });
  });

  it('gets no provider until one is chosen (step 10b), and never a secret of Sink', async () => {
    await withEnv(
      { SINK_PASS: 'sink-own-secret', SINK_SESSION_SECRET: 'x'.repeat(40), OTHER_TOKEN: 'o' },
      () =>
        withAcp('', async ({ send, finished, sent }) => {
          const { session: s } = await send('Hello');
          await finished(s.id);
          const { env } = sent()[0];
          for (const name of ['OPENAI_BASE_URL', 'ANTHROPIC_BASE_URL', 'OPENAI_API_KEY']) {
            assert.equal(env[name], undefined, name);
          }
          for (const name of ['SINK_PASS', 'SINK_SESSION_SECRET', 'OTHER_TOKEN', 'SINK_USERS']) {
            assert.equal(env[name], undefined, name);
          }
        }),
    );
  });

  it('takes the server and the tool an agent names itself for the exact tool', async () => {
    await withAcp('', async ({ send, finished }) => {
      const { session: s } = await send('wrapped');
      const turn = await finished(s.id);
      const { step } = turn.workItems.find((w) => w.type === 'step') as any;
      assert.equal(step.toolName, 'mcp__sink_agents__ask_agent');
      assert.equal(step.toolTitle, undefined);
      assert.equal(step.verb, 'MCP Tool ask_agent');
      assert.deepEqual(step.input, { agent: 'codex', task: 'count' });
    });
  });

  it('shows text, thinking, steps, diffs, plan, context and title as the harness sends them', async () => {
    await withAcp('', async ({ ws, send, finished, session, harness }) => {
      const { session: s } = await send('Do it');
      const turn = await finished(s.id);
      assert.equal(turn.status, 'completed');
      assert.equal(turn.answerText, 'First part.\n\nSecond.');
      assert.equal(turn.modelUsed, 'small');
      const step = turn.workItems.find((w) => w.type === 'step') as any;
      assert.equal(step.step.kind, 'edit');
      assert.equal(step.step.verb, 'Edit');
      // What an agent calls its tool is a title, never a tool's name (Open chat goes by it).
      assert.equal(step.step.toolTitle, true);
      assert.equal(step.step.target, 'a.txt');
      assert.equal(step.step.status, 'completed');
      assert.equal(step.step.output, 'Saved');
      assert.equal(step.step.additions, 1);
      assert.ok(
        turn.workItems.some((w) => w.type === 'thinking' && w.text === 'Hmm' && !w.streaming),
      );
      assert.deepEqual(
        turn.plan!.items.map((i) => i.status),
        ['completed', 'in_progress'],
      );
      assert.equal(turn.filesChanged![0].status, 'modified');
      assert.equal(session(s.id).title, 'Named by the agent');
      assert.equal(session(s.id).contextUsage!.percentage, 25);
      const caps = ws.store.getCapabilities(harness.id);
      assert.deepEqual(
        caps.models.map((m) => m.id),
        ['small', 'big'],
      );
      assert.deepEqual(
        caps.effortLevels.map((e) => e.id),
        ['low', 'high'],
      );
      assert.deepEqual(
        caps.permissionModeGroups![0].options.map((o) => o.id),
        ['ask', 'code'],
      );
      assert.ok(caps.permissionModeGroups!.every((g) => g.options.every((o) => o.fromNextTurn)));
      assert.deepEqual(caps.slashCommands, [
        { name: 'review', description: 'Reviews', argumentHint: 'what' },
      ]);
      assert.equal(caps.supportsSteer, false);
    });
  });

  it('sends only choices the harness offers, and each only once', async () => {
    await withAcp('', async ({ manager, send, finished, sent }) => {
      const { session: s } = await send('Do it', {
        model: 'big',
        effort: 'made-up',
        permissionModes: { mode: 'code', other: 'x' },
      });
      await finished(s.id);
      await manager.sendTurn(s.id, { text: 'again', mode: 'send' });
      await finished(s.id);
      const changes = sent().filter((m) => /set_/.test(m.method ?? ''));
      assert.deepEqual(
        changes.map((m) => [m.method, m.params.value ?? m.params.modeId]),
        [
          ['session/set_config_option', 'big'],
          ['session/set_mode', 'code'],
        ],
      );
      assert.equal(sent().filter((m) => m.method === 'initialize').length, 1, 'one warm process');
    });
  });

  it("gives the chat's level again when a new model changed it (GPT's second re-check of the recovery)", async () => {
    await withAcp('', async ({ manager, send, finished, sent }) => {
      const { session: s } = await send('Do it', { model: 'small', effort: 'high' });
      assert.equal((await finished(s.id)).effortUsed, 'high');
      await manager.sendTurn(s.id, { text: 'again', mode: 'send', model: 'big' });
      assert.equal((await finished(s.id)).effortUsed, 'high');
      await manager.sendTurn(s.id, { text: 'same', mode: 'send' });
      await finished(s.id);
      assert.deepEqual(
        sent()
          .filter((m) => m.method === 'session/set_config_option')
          .map((m) => m.params.value),
        ['high', 'big', 'high'],
      );
    });
  });

  it("asks with the harness's own options and answers with the chosen one", async () => {
    await withAcp('', async ({ manager, send, finished }) => {
      const { session: s } = await send('permission please');
      await until(() => manager.listPendingApprovals().length === 1, 'the approval');
      const approval = manager.listPendingApprovals()[0];
      assert.equal(approval.command, 'rm -rf build');
      assert.deepEqual(
        approval.options.map((o) => [o.id, o.label, o.shortcut]),
        [
          ['yes', 'Allow', 'approve'],
          ['ever', 'Always allow', undefined],
          ['no', 'Reject', 'deny'],
          ['never', 'Never', undefined],
        ],
      );
      manager.resolveApproval(approval.id, { optionId: 'ever' }, 'admin');
      const turn = await finished(s.id);
      assert.equal(turn.answerText, '{"outcome":{"outcome":"selected","optionId":"ever"}}');
    });
  });

  it('cancels an open question when the turn is stopped', async () => {
    await withAcp('', async ({ manager, send, finished, sent }) => {
      const { session: s } = await send('permission please');
      await until(() => manager.listPendingApprovals().length === 1, 'the approval');
      await manager.interruptSession(s.id);
      const turn = await finished(s.id);
      assert.equal(turn.status, 'interrupted');
      await until(() => sent().some((m) => m.result?.outcome), 'the answer');
      assert.deepEqual(sent().find((m) => m.result?.outcome)!.result, {
        outcome: { outcome: 'cancelled' },
      });
    });
  });

  it('stops with session/cancel and keeps its process for the next message', async () => {
    await withAcp('', async ({ manager, send, finished, sent, turns }) => {
      const { session: s } = await send('hang');
      await until(() => turns(s.id)[0]?.answerText === 'Working', 'the first words');
      await manager.interruptSession(s.id);
      assert.equal((await finished(s.id)).status, 'interrupted');
      assert.ok(sent().some((m) => m.method === 'session/cancel'));
      await manager.sendTurn(s.id, { text: 'go on', mode: 'send' });
      assert.equal((await finished(s.id)).status, 'completed');
      assert.equal(sent().filter((m) => m.method === 'initialize').length, 1);
    });
  });

  it('gets its own files only through itself: other requests are refused', async () => {
    await withAcp('', async ({ send, finished }) => {
      const { session: s } = await send('readfile');
      assert.equal((await finished(s.id)).answerText, 'code -32601');
    });
  });

  it('says why a turn ended early', async () => {
    await withAcp('', async ({ send, finished, manager }) => {
      const { session: s } = await send('limit');
      const limited = await finished(s.id);
      assert.equal(limited.status, 'failed');
      assert.match(limited.error!, /output limit/);
      await manager.sendTurn(s.id, { text: 'crash', mode: 'send' });
      const crashed = await finished(s.id);
      assert.equal(crashed.status, 'failed');
      assert.match(crashed.error!, /exit code 3[\s\S]*boom in the agent/);
      assert.equal(manager.getRunningWorkSummary().runningProcesses.length, 0);
    });
  });

  it('continues after a restart with session/load, without showing the replay as an answer', async () => {
    await withAcp('', async ({ manager, newManager, send, finished, sent }) => {
      const { session: s } = await send('Hello');
      await finished(s.id);
      await manager.stopAllRunningWork();
      const second = newManager();
      await second.sendTurn(s.id, { text: 'more', mode: 'send' });
      const turn = await finished(s.id);
      assert.equal(turn.answerText, 'First part.\n\nSecond.');
      const load = sent().find((m) => m.method === 'session/load')!;
      assert.equal(load.params.sessionId, 'acp-1');
      assert.equal(sent().filter((m) => m.method === 'session/new').length, 1);
    });
  });

  it('never starts another session in place of one that cannot be continued', async () => {
    await withAcp('no-load', async ({ manager, newManager, send, finished, sent }) => {
      const { session: s } = await send('Hello');
      await finished(s.id);
      await manager.stopAllRunningWork();
      await newManager().sendTurn(s.id, { text: 'more', mode: 'send' });
      const turn = await finished(s.id);
      assert.equal(turn.status, 'failed');
      assert.match(turn.error!, /can't continue a session/);
      assert.equal(sent().filter((m) => m.method === 'session/new').length, 1);
    });
  });

  it('tells how to sign in, and refuses another protocol version', async () => {
    await withAcp('auth', async ({ send, finished }) => {
      const { session: s } = await send('Hello');
      assert.match((await finished(s.id)).error!, /sign in first.*Run fake login/);
    });
    await withAcp('v9', async ({ send, finished }) => {
      const { session: s } = await send('Hello');
      assert.match((await finished(s.id)).error!, /speaks ACP version 9/);
    });
  });

  it('gets attachments as they are, and images only when it takes them', async () => {
    const attach = (ws: TestWorkspace): Attachment[] => [
      ws.store.saveAttachmentFile({
        originalName: 'p.png',
        mimeType: 'image/png',
        buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]),
      }),
      ws.store.saveAttachmentFile({
        originalName: 'n.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('note'),
      }),
    ];
    await withAcp('', async ({ ws, send, finished, sent }) => {
      const files = attach(ws);
      const { session: s } = await send('look', { attachments: files });
      await finished(s.id);
      const { prompt } = sent().find((m) => m.method === 'session/prompt')!.params;
      assert.equal(prompt[1].type, 'image');
      assert.equal(prompt[2].type, 'resource_link');
      assert.equal(prompt[2].name, 'n.txt');
      assert.match(prompt[2].uri, /^file:\/\//);
    });
    await withAcp('no-image', async ({ ws, send, finished, sent }) => {
      const files = attach(ws);
      const { session: s } = await send('look', { attachments: files });
      assert.match((await finished(s.id)).error!, /can't take images/);
      assert.ok(!sent().some((m) => m.method === 'session/prompt'), 'nothing was sent');
      await assert.rejects(send('look', { attachments: files }), /can't take images/);
    });
  });

  it('closes when idle, never while it works', async () => {
    await withAcp('', async ({ manager, send, finished, turns }) => {
      const { session: s } = await send('hang');
      await until(() => turns(s.id)[0]?.answerText === 'Working', 'the first words');
      const [proc] = manager.getRunningWorkSummary().runningProcesses;
      assert.equal(proc.working, true);
      await assert.rejects(manager.closeHarnessProcess(proc.processId), /actively working/);
      await manager.interruptSession(s.id);
      await finished(s.id);
      await manager.closeHarnessProcess(proc.processId);
      assert.equal(manager.getRunningWorkSummary().runningProcesses.length, 0);
    });
  });
});
