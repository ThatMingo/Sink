// Sink with the real agents: each one is found, answers, remembers a chat it reopens, and runs a command only when the
// user says so. No account and no key: a stand-in model server answers. Not part of `npm test`; the nightly check
// (.github/ci/newest-agents.mjs) runs it once per agent, first with the newest version:
//   SINK_REAL_AGENT=codex SINK_REAL_HARNESSES=<folder the agent is installed in> node --import tsx \
//     --import ./server/test/workspace-for-tests.ts --test server/real-agents/agents.test.ts
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import { harnessTraits, type HarnessId } from '@sink/shared';
import { AgentDoor } from '../src/agent-door.js';
import { getCodexHomeDir } from '../src/agents/paths.js';
import { createClaudeConnector } from '../src/connectors/claude.js';
import { createCodexConnector } from '../src/connectors/codex.js';
import { loadCodexNativeList } from '../src/connectors/codex/native-models.js';
import { createDshConnector } from '../src/connectors/dsh.js';
import { createPiConnector } from '../src/connectors/pi.js';
import type { HarnessConnector, SendTurnContext } from '../src/connectors/types.js';
import { turnContext } from '../test/fake-harnesses.js';
import {
  createTestWorkspace,
  defaultLiteLLMRuntime,
  testProvider,
  type TestWorkspace,
} from '../test/test-helpers.js';
import { startStandInChatGpt } from './stand-in-chatgpt.js';
import { ANSWER, askTool, startStandInModel, type StandInModel } from './stand-in-model.js';

const agent = process.env.SINK_REAL_AGENT ?? '';
const harnessesDir = process.env.SINK_REAL_HARNESSES ?? '';
const MODEL = 'sink-box-1/qwen';
const OPENAI_MODEL = 'sink-signin/gpt-6.3-astra';

const CHAT_AGENTS = {
  claude: { create: createClaudeConnector, ask: { permissionMode: 'default' } },
  // Untrusted: Codex's own sandbox can't start in a container, and with full access "On request" never asks.
  codex: { create: createCodexConnector, ask: { codexAskPolicy: 'untrusted' } },
  pi: { create: createPiConnector, ask: { piPermissions: 'ask' } },
} as const;

let ws: TestWorkspace;
let model: StandInModel;
let project: { id: string; path: string };
before(async () => {
  assert.ok(path.isAbsolute(harnessesDir), 'SINK_REAL_HARNESSES: where the agent is installed');
  ws = createTestWorkspace();
  model = await startStandInModel();
  project = await ws.store.createNewProject('real-agents');
});
after(async () => {
  await model?.close();
  ws?.cleanup();
});

const runtime = () =>
  defaultLiteLLMRuntime({ providers: [testProvider({ address: `${model.address}/v1` })] });

if (agent in CHAT_AGENTS) {
  const { create, ask } = CHAT_AGENTS[agent as keyof typeof CHAT_AGENTS];
  const open = async <T>(use: (c: HarnessConnector) => Promise<T>): Promise<T> => {
    const connector = create({ dataDir: ws.dataDir, harnessesDir, litellm: runtime });
    try {
      return await use(connector);
    } finally {
      await connector.closeAllProcesses();
    }
  };

  /** One message to the end: what came back, which approvals were asked, and the chat to go on with. */
  const send = (
    connector: HarnessConnector,
    text: string,
    chat: { id: string | null; path?: string | null },
    say: 'approve' | 'deny' = 'deny',
    more: Partial<SendTurnContext> = {},
    listen: SendTurnContext['onEvent'] = () => undefined,
  ) => {
    let answer = '';
    let status: string | undefined;
    const errors: string[] = [];
    const asked: string[] = [];
    return connector
      .sendTurn(
        turnContext(ws, project, {
          text,
          model: MODEL,
          litellm: runtime(),
          permissionModes: ask,
          externalSessionId: chat.id,
          externalSessionPath: chat.path ?? null,
          signal: AbortSignal.timeout(60_000),
          ...more,
          onEvent: (e) => {
            listen(e);
            if (e.type === 'external_session_id') {
              chat.id = e.externalSessionId;
              chat.path = e.externalSessionPath;
            }
            if (e.type === 'error') errors.push(e.message);
            if (e.type === 'completed') {
              status = e.status;
              answer = e.answerText ?? '';
            }
          },
          requestApproval: async (request) => {
            asked.push(request.command ?? request.title);
            const wanted =
              say === 'approve' ? /^(allow|approve|accept|yes)/i : /^(deny|decline|reject|no)/i;
            const option = request.options.find((o) => wanted.test(o.id) || wanted.test(o.label));
            assert.ok(option, `an option to ${say} among ${JSON.stringify(request.options)}`);
            return { approvalId: request.id, optionId: option.id };
          },
        }),
      )
      .then(() => ({ answer, status, errors, asked }));
  };

  /** Exports a chat that holds "gooseberry", takes it into a second Sink, and goes on with it there. */
  const moveOn = async (from: HarnessConnector, chatId: string) => {
    const files = await Promise.all(
      (await from.exportChat!(project.path, chatId)).map(async (f) => {
        const body = await buffer(await f.open());
        assert.equal(body.length, f.size);
        return { relativePath: f.relativePath, open: () => Readable.from([body]) };
      }),
    );
    const second = fs.mkdtempSync(path.join(ws.rootDir, 'second-sink-'));
    const [projectPath, dataDir] = [path.join(second, 'app'), path.join(second, 'data')];
    fs.mkdirSync(projectPath);
    fs.mkdirSync(dataDir);
    const there = create({ dataDir, harnessesDir, litellm: runtime });
    try {
      const [added] = await there.importChats!(projectPath, files);
      assert.equal(added?.status, 'added', added?.message);
      const { turns } = await there.loadSessionTranscript(projectPath, added.externalSessionId!);
      assert.equal(turns.length, 2, 'both turns came along');
      const before = model.asked.length;
      const chat = { id: added.externalSessionId! };
      const said = await send(there, 'and in the second Sink', chat, 'deny', {
        projectPath,
        dataDir,
      });
      assert.deepEqual([said.status, said.errors], ['completed', []]);
      const asked = JSON.stringify(model.asked.slice(before));
      assert.ok(asked.includes('gooseberry') && asked.includes('which word was it'), asked);
    } finally {
      await there.closeAllProcesses();
    }
  };

  describe(`Sink with the real ${agent}`, () => {
    it('finds it, connected, with its version', () =>
      open(async (connector) => {
        const health = await connector.checkHealth(runtime(), {
          dataDir: ws.dataDir,
          harnessesDir,
        });
        assert.equal(health.installed, true);
        assert.equal(health.version, process.env.SINK_REAL_VERSION ?? health.version);
        assert.match(health.version ?? '', /^\d+\.\d+\.\d+/);
        assert.equal(health.connectionState, 'connected', health.disconnectReason);
      }));

    it('answers in a new chat, and remembers it when the chat is reopened', async () => {
      const chat = { id: null as string | null };
      const first = await open((c) => send(c, 'my word is marmalade', chat));
      assert.deepEqual([first.status, first.errors], ['completed', []]);
      assert.ok(first.answer.includes(ANSWER), first.answer);
      assert.ok(chat.id, 'the chat has a name to reopen it by');
      const before = model.asked.length;
      const second = await open((c) => send(c, 'and which word was it', chat));
      assert.deepEqual([second.status, second.errors], ['completed', []]);
      assert.ok(second.answer.includes(ANSWER), second.answer);
      assert.ok(
        model.asked.slice(before).some((b) => JSON.stringify(b).includes('marmalade')),
        'the model got the earlier message',
      );
    });

    it('forks a chat after any reply: the new one knows what came before, the first one stays as it is', () =>
      open(async (c) => {
        const chat = { id: null as string | null, path: null as string | null };
        const ids: string[] = [];
        const told = async (text: string, to: typeof chat, sessionId = 'first') => {
          const from = model.asked.length;
          const said = await send(c, text, to, 'deny', { sessionId }, (e) => {
            if (e.type === 'external_turn_id' && sessionId === 'first') ids.push(e.externalTurnId);
          });
          assert.deepEqual([said.status, said.errors], ['completed', []]);
          return JSON.stringify(model.asked.slice(from));
        };
        for (const text of ['my word is gooseberry', 'and which word was it', 'now it is quince'])
          await told(text, chat);
        const read = async (id: string) =>
          (await c.loadSessionTranscript(project.path, id)).turns.map((t) => [
            t.externalTurnId,
            t.userMessage.text,
          ]);
        const whole = await read(chat.id!);
        assert.deepEqual(
          whole.map(([id]) => id),
          ids,
          'the harness keeps each message under the id Sink was told',
        );
        const options = { externalSessionPath: chat.path, model: MODEL, title: 'Named (fork)' };
        const fork = (last: number) =>
          c.forkChat!(
            project.path,
            chat.id!,
            { last: ids[last]!, next: ids[last + 1] ?? null },
            options,
          );

        const early = await fork(1);
        // Only Codex goes on counting where the first chat stood; Sink must know, or it counts those tokens twice.
        assert.equal(Boolean(early.runningTotals?.['codex-chat']), agent === 'codex');
        const newId = (n: number) => early.turnIds?.get(ids[n]!) ?? ids[n];
        assert.deepEqual(await read(early.externalSessionId), [
          [newId(0), 'my word is gooseberry'],
          [newId(1), 'and which word was it'],
        ]);
        await moveOn(c, early.externalSessionId);
        const onIt = { id: early.externalSessionId, path: early.externalSessionPath ?? null };
        const asked = await told('go on', onIt, 'fork');
        assert.ok(asked.includes('gooseberry') && !asked.includes('quince'), asked);

        const full = await fork(2);
        assert.equal((await read(full.externalSessionId)).length, 3);
        assert.deepEqual(await read(chat.id!), whole, 'the first chat is as it was');
        await c.closeAllProcesses();
        const listed = await c.listSessions(project.path);
        for (const id of [chat.id, early.externalSessionId, full.externalSessionId])
          assert.ok(
            listed.some((s) => s.externalSessionId === id && !s.isSubagent),
            `${id} among ${JSON.stringify(listed)}`,
          );
        const further = await told('and on', chat);
        assert.ok(further.includes('quince') && !further.includes('go on'), further);

        // Codex's fork reads its first part from the first chat, and Codex keeps that one as long.
        if (agent === 'codex')
          await assert.rejects(
            c.deleteSession!(project.path, chat.id!),
            /a chat that was forked from it still needs it/,
          );
        for (const id of [early.externalSessionId, full.externalSessionId, chat.id!])
          await c.deleteSession!(project.path, id);
      }));

    it('asks the user before a command, and does what the user says', async () => {
      const chat = { id: null as string | null };
      const file = (name: string) => path.join(project.path, name);
      const no = await open((c) => send(c, 'please run: touch denied.txt', chat, 'deny'));
      assert.equal(no.asked.length, 1, `asked: ${JSON.stringify(no)}`);
      assert.equal(fs.existsSync(file('denied.txt')), false, 'a denied command does not run');
      const yes = await open((c) =>
        send(c, 'please run: touch approved.txt', { id: null }, 'approve'),
      );
      assert.equal(yes.asked.length, 1, `asked: ${JSON.stringify(yes)}`);
      assert.equal(fs.existsSync(file('approved.txt')), true, `approved: ${JSON.stringify(yes)}`);
      assert.equal(yes.status, 'completed', yes.errors.join('\n'));
    });

    // Until 2026-12-27 nothing noticed when Sink told Claude Code nothing on Stop.
    // Until 2026-12-31 closing Claude Code's idle program made the chat look just used.
    it('closing its program does not count as activity in the chat', () =>
      open(async (connector) => {
        const chat = { id: null as string | null };
        await send(connector, 'hello', chat);
        const answered = Date.now();
        await new Promise((r) => setTimeout(r, 2_000));
        await connector.closeAllProcesses();
        const listed = await connector.listSessions(project.path, { dataDir: ws.dataDir });
        const at = listed.find((s) => s.externalSessionId === chat.id)?.lastActivityAt;
        assert.ok(at && Date.parse(at) <= answered + 500, `answered ${answered}, listed ${at}`);
      }));

    it('stops in the middle of a command when the user presses Stop, and the chat goes on after that', () =>
      open(async (connector) => {
        const file = (name: string) => path.join(project.path, name);
        fs.writeFileSync(file('slow.sh'), 'touch slow-began; sleep 6; touch slow-late\n');
        const chat = { id: null as string | null };
        const turn = send(connector, 'please run: bash slow.sh', chat, 'approve', {
          sessionId: 'stopped',
        });
        for (let i = 0; !fs.existsSync(file('slow-began')); i++) {
          assert.ok(i < 600, 'the command began');
          await new Promise((r) => setTimeout(r, 50));
        }
        const pressed = Date.now();
        await connector.interruptTurn('stopped');
        assert.equal((await turn).status, 'interrupted');
        assert.ok(
          Date.now() - pressed < 5_000,
          'the reply ends at once, not when the command does',
        );
        await new Promise((r) => setTimeout(r, 7_000));
        assert.equal(fs.existsSync(file('slow-late')), false, 'the command ended too');
        const next = await send(connector, 'and now', chat, 'deny', { sessionId: 'stopped' });
        assert.deepEqual([next.status, next.errors], ['completed', []]);
        assert.ok(next.answer.includes(ANSWER), next.answer);
      }));

    if (agent === 'codex')
      it('asks the user before it changes a file, and does what the user says', async () => {
        const file = (name: string) => path.join(project.path, name);
        const no = await open((c) => send(c, 'please patch: patch-no.txt', { id: null }, 'deny'));
        assert.deepEqual(no.asked, ['Apply file changes'], `asked: ${JSON.stringify(no)}`);
        assert.equal(fs.existsSync(file('patch-no.txt')), false, 'a denied change is not made');
        const yes = await open((c) =>
          send(c, 'please patch: patch-yes.txt', { id: null }, 'approve'),
        );
        assert.deepEqual(yes.asked, ['Apply file changes'], `asked: ${JSON.stringify(yes)}`);
        assert.equal(fs.readFileSync(file('patch-yes.txt'), 'utf8'), 'patched\n');
      });

    // Until 2026-12-30 Sink's chats ran without them: the SDK leaves them out unless asked.
    if (agent === 'claude')
      it('gives the model Claude Code’s own standard instructions, in a new and in a reopened chat', async () => {
        // The last block; the ones before it only say how the program was started.
        const instructions = (from: number) => {
          const body = model.asked.slice(from).findLast((b) => b.tools?.length);
          return (body?.system as { text: string }[] | undefined)?.at(-1)?.text ?? '';
        };
        let from = model.asked.length;
        const bin = path.join(harnessesDir, 'node_modules/.bin/claude');
        await promisify(execFile)(bin, ['-p', 'hello', '--model', 'qwen'], {
          cwd: project.path,
          env: { ...process.env, ANTHROPIC_BASE_URL: model.address, ANTHROPIC_API_KEY: 'none' },
          timeout: 60_000,
        });
        const own = instructions(from);
        assert.ok(own.length > 1_000, `by hand: ${own}`);
        const chat = { id: null as string | null };
        for (const text of ['hello', 'and again']) {
          from = model.asked.length;
          const said = await open((c) => send(c, text, chat));
          assert.deepEqual([said.status, said.errors], ['completed', []]);
          assert.equal(instructions(from), own, 'the same as when run by hand');
        }
      });

    if (agent === 'claude')
      it('goes on with a chat imported from another computer, which remembers what was said there', async () => {
        const mac = fs.mkdtempSync(path.join(ws.rootDir, 'other-computer-'));
        const [folder, settings] = [path.join(mac, 'app'), path.join(mac, 'settings')];
        fs.mkdirSync(folder);
        const bin = path.join(harnessesDir, 'node_modules/.bin/claude');
        await promisify(execFile)(bin, ['-p', 'my word is gooseberry', '--model', 'qwen'], {
          cwd: folder,
          env: {
            ...process.env,
            CLAUDE_CONFIG_DIR: settings,
            ANTHROPIC_BASE_URL: model.address,
            ANTHROPIC_API_KEY: 'none',
          },
          timeout: 60_000,
        });
        const names = fs.readdirSync(path.join(settings, 'projects'), {
          recursive: true,
          encoding: 'utf8',
        });
        const file = path.join(
          settings,
          'projects',
          names.find((n) => n.endsWith('.jsonl'))!,
        );
        const saved = fs.readFileSync(file);
        fs.rmSync(mac, { recursive: true });

        await open(async (c) => {
          const [added] = await c.importChats!(project.path, [
            { relativePath: path.basename(file), open: () => Readable.from([saved]) },
          ]);
          assert.equal(added?.status, 'added', added?.message);
          const chat = { id: added.externalSessionId! };
          const listed = await c.listSessions(project.path);
          assert.ok(listed.some((s) => s.externalSessionId === chat.id));
          const { turns } = await c.loadSessionTranscript(project.path, chat.id);
          assert.equal(turns[0]?.userMessage.text, 'my word is gooseberry');
          const before = model.asked.length;
          const said = await send(c, 'and which word was it', chat);
          assert.deepEqual([said.status, said.errors], ['completed', []]);
          assert.equal(chat.id, added.externalSessionId, 'it is still the same chat');
          assert.ok(
            model.asked.slice(before).some((b) => JSON.stringify(b).includes('gooseberry')),
            'the model got the earlier message',
          );
          await moveOn(c, chat.id);
        });
      });

    if (agent === 'codex' || agent === 'pi')
      it('goes on with a chat imported from another computer, which remembers what was said there', async () => {
        const mac = fs.mkdtempSync(path.join(ws.rootDir, 'other-computer-'));
        const [folder, dataDir] = [path.join(mac, 'app'), path.join(mac, 'data')];
        fs.mkdirSync(folder);
        fs.mkdirSync(dataDir);
        const there = create({ dataDir, harnessesDir, litellm: runtime });
        const old = { id: null as string | null, path: null as string | null };
        try {
          const said = await send(there, 'my word is gooseberry', old, 'deny', {
            projectPath: folder,
            dataDir,
          });
          assert.deepEqual([said.status, said.errors], ['completed', []]);
        } finally {
          await there.closeAllProcesses();
        }
        const upload = { relativePath: path.basename(old.path!) };
        const saved = fs.readFileSync(old.path!);
        fs.rmSync(mac, { recursive: true });

        await open(async (c) => {
          // Another chat is open meanwhile: its running program is the one asked for the list then.
          await send(c, 'hello', { id: null }, 'deny', { sessionId: 'open meanwhile' });
          const take = async () =>
            (
              await c.importChats!(project.path, [
                { ...upload, open: () => Readable.from([saved]) },
              ])
            )[0]!;
          const added = await take();
          assert.equal(added.status, 'added', added.message);
          const chat = { id: added.externalSessionId! };
          const listed = await c.listSessions(project.path);
          assert.equal(listed.filter((s) => s.externalSessionId === chat.id).length, 1);
          const { turns, title } = await c.loadSessionTranscript(project.path, chat.id);
          assert.equal(turns[0]?.userMessage.text, 'my word is gooseberry');
          assert.equal(title, 'my word is gooseberry');
          assert.equal((await take()).status, 'there', 'a second time it is there already');
          const before = model.asked.length;
          const said = await send(c, 'and which word was it', chat);
          assert.deepEqual([said.status, said.errors], ['completed', []]);
          assert.equal(chat.id, added.externalSessionId, 'it is still the same chat');
          assert.ok(
            model.asked.slice(before).some((b) => JSON.stringify(b).includes('gooseberry')),
            'the model got the earlier message',
          );
          assert.equal((await take()).status, 'there', 'also after it went on');
          await moveOn(c, chat.id);
        });
      });

    if (agent === 'claude') {
      it('goes to Bypass and back while it runs, and asks in every other mode as before', () =>
        open(async (connector) => {
          const chat = { id: null as string | null };
          const run = async (mode: string, name: string) => {
            const permissionModes = { permissionMode: mode };
            await connector.setPermissionModes!('sess', permissionModes, MODEL);
            const { status, errors, asked } = await send(
              connector,
              `please run: touch ${name}`,
              chat,
              'deny',
              { permissionModes },
            );
            assert.deepEqual([status, errors], ['completed', []], mode);
            return { asked: asked.length, ran: fs.existsSync(path.join(project.path, name)) };
          };
          const cards = { asked: 1, ran: false };
          assert.deepEqual(await run('default', 'mode-1.txt'), cards);
          const program = () => connector.listRunningProcesses().map((p) => p.processId);
          const first = program();
          assert.deepEqual(await run('bypassPermissions', 'mode-2.txt'), { asked: 0, ran: true });
          assert.deepEqual(await run('plan', 'mode-3.txt'), cards);
          assert.deepEqual(await run('default', 'mode-4.txt'), cards);
          assert.deepEqual(program(), first, 'the same program all along');
        }));
    }

    // `sink-install` asks in the chat it was run in (package-requests.ts), and Git reaches GitHub through Sink with what
    // the chat's environment says (agent-git.ts).
    it('gives its commands the mark of the chat and its Git settings, beside what the owner sets there', async () => {
      const file = (name: string) => path.join(project.path, name);
      fs.writeFileSync(
        file('mark.sh'),
        'echo "$SINK_CHAT $(git config sink.test) $OWNERS" > "mark-$SINK_CHAT.txt"\n',
      );
      const owners = agent === 'codex';
      if (owners) {
        const home = getCodexHomeDir(ws.dataDir);
        fs.mkdirSync(home, { recursive: true });
        fs.appendFileSync(
          path.join(home, 'config.toml'),
          '\n[shell_environment_policy.set]\nOWNERS = "own"\n',
        );
      }
      for (const mark of ['one', 'two']) {
        const ran = await open((c) =>
          send(c, 'please run: bash mark.sh', { id: null }, 'approve', {
            markChat: () => mark,
            openAgentGit: async () => ({
              env: {
                GIT_CONFIG_COUNT: '1',
                GIT_CONFIG_KEY_0: 'sink.test',
                GIT_CONFIG_VALUE_0: `git-${mark}`,
              },
              pass: '',
              revoke: () => undefined,
            }),
          }),
        );
        assert.equal(ran.status, 'completed', ran.errors.join('\n'));
        assert.equal(
          fs.readFileSync(file(`mark-${mark}.txt`), 'utf8').trim(),
          `${mark} git-${mark}${owners ? ' own' : ''}`,
        );
      }
    });

    // Stop on a chat whose reply ended while its subagent goes on (sessions/background.ts): Sink closes the program.
    if (harnessTraits(agent as HarnessId).continuesAfterTurn)
      it('ends a background subagent with its program, and the chat goes on after that', () =>
        open(async (connector) => {
          const file = (name: string) => path.join(project.path, name);
          fs.writeFileSync(file('job.sh'), 'touch began.txt; sleep 8; touch late.txt\n');
          const chat = { id: null as string | null };
          const watch = send(connector, 'please delegate: bash job.sh', chat, 'approve', {
            sessionId: 'delegating',
          });
          const until = async (ready: () => boolean, what: string) => {
            for (let i = 0; !ready(); i++) {
              assert.ok(i < 300, what);
              await new Promise((r) => setTimeout(r, 100));
            }
          };
          await until(() => fs.existsSync(file('began.txt')), 'the subagent began');
          assert.equal((await watch).status, 'completed');
          const own = connector
            .listRunningProcesses()
            .filter((p) => p.activeSessionIds.includes('delegating'));
          assert.equal(own.length, 1, 'the program is found by its chat');
          for (const p of own) await connector.closeProcess(p.processId);
          await new Promise((r) => setTimeout(r, 9_000));
          assert.equal(fs.existsSync(file('late.txt')), false, 'the subagent ended');
          const before = model.asked.length;
          const next = await send(connector, 'and now', chat, 'deny', { sessionId: 'delegating' });
          assert.deepEqual([next.status, next.errors], ['completed', []]);
          assert.match(JSON.stringify(model.asked.slice(before)), /please delegate/);
        }));

    // The same while the owner has a reply of their own running in that program: only the subagent ends, if it can.
    if (agent === 'claude')
      it('ends one background subagent and leaves the reply beside it alone', () =>
        open(async (connector) => {
          const file = (name: string) => path.join(project.path, name);
          fs.writeFileSync(file('one.sh'), 'touch one-began; sleep 8; touch one-late\n');
          fs.writeFileSync(file('own.sh'), 'touch own-began; sleep 9; touch own-late\n');
          const chat = { id: null as string | null };
          const ids = new Set<string>();
          const events: string[] = [];
          const turn = (text: string) =>
            send(connector, text, chat, 'approve', { sessionId: 'beside' }, (e) => {
              events.push(e.type);
              if (e.type === 'agent_activity' && e.active) ids.add(e.agent.id);
            });
          const began = async (name: string) => {
            for (let i = 0; !fs.existsSync(file(name)); i++) {
              assert.ok(i < 300, name);
              await new Promise((r) => setTimeout(r, 50));
            }
          };
          // Whatever a subagent does after the reply reopens that reply (a chat of Sink then takes no message). So the
          // reply ends once its subagent is inside its command and says nothing for a while.
          model.afterDelegating = async () => {
            await began('one-began');
            await new Promise((r) => setTimeout(r, 500));
          };
          const first = await turn('please delegate: bash one.sh');
          model.afterDelegating = undefined;
          assert.equal(first.status, 'completed');
          const program = connector.listRunningProcesses().map((p) => p.processId);
          const own = turn('please run: bash own.sh');
          await began('own-began');
          assert.equal(await connector.stopSubagents!('beside', [...ids]), true);
          const done = await own;
          assert.deepEqual([done.status, done.errors], ['completed', []]);
          assert.deepEqual(
            connector.listRunningProcesses().map((p) => p.processId),
            program,
            'in the same program',
          );
          assert.ok(done.answer.includes(ANSWER), done.answer);
          await new Promise((r) => setTimeout(r, 1_000));
          assert.equal(fs.existsSync(file('own-late')), true, 'the reply beside it went on');
          assert.equal(fs.existsSync(file('one-late')), false, 'the subagent ended');
          assert.equal(events.includes('turn_resumed'), false, 'nothing goes on by itself');
        }));

    // Issue 215. How long a goal may be is Claude Code's own rule (8,000 characters in 2.1.357), and it says so itself.
    if (agent === 'claude')
      it('gives a command the text pasted with it, and says when a goal is too long', async () => {
        const pasted = (textContent: string): Partial<SendTurnContext> => ({
          attachments: [
            {
              id: 'pasted',
              kind: 'pasted_text',
              name: 'Pasted text',
              mimeType: 'text/plain',
              sizeBytes: textContent.length,
              textContent,
            },
          ],
        });
        const said: string[] = [];
        const goal = (text: string) =>
          open((c) =>
            send(c, '/goal', { id: null }, 'deny', pasted(text), (e) => {
              if (e.type === 'text_boundary') said.push('—');
              if (e.type === 'text_complete') said.push(e.text);
            }),
          );
        const set = await goal(`${'A line of the goal.\n'.repeat(12)}The last line.`);
        assert.equal(set.status, 'completed', set.errors.join('\n'));
        assert.match(JSON.stringify(model.asked), /<command-args>A line of[^<]*The last line\.</);
        // Claude Code repeats the goal before the model's answer, as a message of its own.
        assert.match(said[0], /The last line\.$/);
        assert.deepEqual(said.slice(1, 3), ['—', ANSWER]);
        const before = model.asked.length;
        const tooLong = await goal('A line of the goal.\n'.repeat(5_000));
        assert.match(tooLong.answer, /limited to \d+ characters/, JSON.stringify(tooLong));
        assert.equal(model.asked.length, before, 'nothing is started with a part of the goal');
      });

    // With OpenAI's newer models Codex keeps the tools of MCP servers behind a search, and GPT-6-Luna started Claude Code
    // in its shell instead of looking for them (2026-12-23). So Codex runs here as with its own best model.
    // Pi keeps an MCP server's tools behind its code mode unless told otherwise.
    it('shows the model the tools to ask other agents, in a new and in a reopened chat', async () => {
      let name = 'qwen';
      if (agent === 'codex') {
        const bin = path.join(harnessesDir, 'node_modules/.bin/codex');
        const own = await loadCodexNativeList(bin, ws.dataDir);
        assert.ok('models' in own, JSON.stringify(own));
        const best = own.models
          .filter((m) => m.visibility === 'list')
          .sort((a, b) => Number(a.priority) - Number(b.priority))[0];
        name = best.slug;
      }
      const litellm = defaultLiteLLMRuntime({
        // With the sign-in on, Codex knows the model of that name as its own, also at another provider.
        signIns: agent === 'codex' ? ['codex'] : [],
        providers: [
          testProvider({
            address: `${model.address}/v1`,
            models: { openai: [{ name }], anthropic: [{ name }] },
          }),
        ],
      });
      const SAYS = 'Other agents: Pi. Missing a package? Run sink-install.';
      const calls: unknown[] = [];
      const door = new AgentDoor({
        tools: [
          {
            name: 'ask_agent',
            title: 'Ask an agent',
            description: 'Gives a task to another agent.',
            inputSchema: {
              type: 'object',
              properties: { agent: { type: 'string' }, task: { type: 'string' } },
            },
            annotations: { readOnlyHint: false },
          },
        ],
        instructions: () => SAYS,
        call: async (call) => {
          calls.push([call.name, call.args]);
          return { text: 'hello from the other agent' };
        },
      });
      const more = {
        model: `sink-box-1/${name}`,
        litellm,
        openAgentDoor: () => door.issue('chat', 60_000),
      };
      try {
        const chat = { id: null as string | null };
        for (const which of ['new', 'reopened']) {
          const before = model.asked.length;
          calls.length = 0;
          const turn = await open((c) => send(c, 'please ask: pi', chat, 'approve', more));
          const shown = model.asked.slice(before);
          assert.ok(shown.some(askTool), `${which}: the model sees the tool itself`);
          const told = (words: string) =>
            shown.some((b) => askTool(b) && JSON.stringify(b).includes(words));
          assert.ok(told(SAYS), `${which}: the model reads what Sink says about itself`);
          assert.ok(told('Gives a task to another agent.'), `${which}: and about the tool`);
          assert.deepEqual(calls, [['ask_agent', { agent: 'pi', task: 'say hello' }]], which);
          assert.deepEqual(turn.asked, ['Ask another agent: pi'], which);
          assert.deepEqual([turn.status, turn.errors], ['completed', []], which);
          assert.ok(
            shown.some((b) => JSON.stringify(b).includes('hello from the other agent')),
            `${which}: the model gets the answer`,
          );
        }
      } finally {
        await door.close();
      }
    });

    // A helper, and a harness the owner turned off for asking, get only this tool. Codex tells its model what a server
    // says about itself only when the server has a tool.
    it('shows the model what Sink says about itself, also when the chat may ask nobody', async () => {
      const SAYS = "Sink's help pages are in /usr/local/share/sink/help.";
      const door = new AgentDoor({
        tools: [
          {
            name: 'sink_help',
            title: "Sink's help",
            description: 'Says where the help pages of Sink are.',
            inputSchema: { type: 'object', properties: {} },
            annotations: { readOnlyHint: true, openWorldHint: false },
          },
        ],
        instructions: () => SAYS,
        call: () => Promise.resolve({ text: SAYS }),
      });
      try {
        const before = model.asked.length;
        const turn = await open((c) =>
          send(c, 'hello', { id: null }, 'deny', {
            openAgentDoor: () => door.issue('chat', 0),
            asksNobody: true,
          }),
        );
        assert.deepEqual([turn.status, turn.errors], ['completed', []]);
        const shown = model.asked.slice(before).map((b) => JSON.stringify(b));
        assert.ok(shown.some((b) => b.includes(SAYS)));
        assert.ok(!shown.some((b) => b.includes('ask_agent')));
      } finally {
        await door.close();
      }
    });

    // Codex 0.180.0 let an AI reviewer answer approvals by default with OpenAI's models. Codex says who answers when it
    // opens a chat, before it needs a login, so a listener on what Codex says is enough.
    if (agent === 'codex')
      it('with OpenAI’s models, the user answers approvals', async () => {
        const said = path.join(ws.rootDir, 'codex-said.log');
        const real = path.join(harnessesDir, 'node_modules/.bin/codex');
        const listenerDir = path.join(ws.rootDir, 'listener');
        const listener = path.join(listenerDir, 'node_modules/.bin/codex');
        fs.mkdirSync(path.dirname(listener), { recursive: true });
        fs.writeFileSync(
          listener,
          `#!/bin/bash
case " $* " in
*" app-server "*) exec "${real}" "$@" > >(tee -a "${said}") ;;
# Codex's sandbox can't start in the container this runs in; Sink then gives full access, where the default differs.
" sandbox "*) exit 0 ;;
*) exec "${real}" "$@" ;;
esac
`,
          { mode: 0o755 },
        );
        const signedIn = { ...runtime(), signIns: ['codex' as const] };
        const opening = new AbortController();
        setTimeout(() => opening.abort(), 30_000).unref();
        const codex = create({
          dataDir: ws.dataDir,
          harnessesDir: listenerDir,
          litellm: () => signedIn,
        });
        try {
          await codex.sendTurn(
            turnContext(ws, project, {
              model: OPENAI_MODEL,
              litellm: signedIn,
              permissionModes: {
                codexAskPolicy: 'on-request',
                codexSandboxMode: 'workspace-write',
              },
              signal: opening.signal,
              // Stopped once the chat is open, before anything goes to OpenAI.
              onEvent: (e) => {
                if (e.type === 'external_session_id') opening.abort();
              },
            }),
          );
        } finally {
          await codex.closeAllProcesses();
        }
        const opened = fs
          .readFileSync(said, 'utf8')
          .split('\n')
          .filter((line) => line.includes('"approvalsReviewer"') && line.includes('"id"'))
          .map((line) => JSON.parse(line) as { result?: Record<string, unknown> })
          .find((m) => m.result?.approvalsReviewer);
        assert.ok(opened, 'Codex says who answers when it opens a chat');
        assert.equal(opened.result!.modelProvider, 'openai');
        assert.equal(opened.result!.approvalsReviewer, 'user');
      });

    // Signed in with ChatGPT, Codex gave a local model every tool of the owner's ChatGPT apps in full, 200,000 tokens
    // before the first word (2026-12-30, openai/codex issue 56820). A stand-in for ChatGPT has one app here.
    if (agent === 'codex')
      it('keeps the ChatGPT apps from a provider’s model, in a new, a reopened and a moved chat', async () => {
        const chatgpt = await startStandInChatGpt();
        const own = createTestWorkspace();
        const home = getCodexHomeDir(own.dataDir);
        fs.mkdirSync(home, { recursive: true });
        fs.writeFileSync(path.join(home, 'auth.json'), chatgpt.login);
        fs.writeFileSync(
          path.join(home, 'config.toml'),
          `chatgpt_base_url = "${chatgpt.address}/backend-api/"\nopenai_base_url = "${model.address}/v1"\n[features]\nenable_request_compression = false\n`,
        );
        const providers = ['box-1', 'box-2'].map((id) =>
          testProvider({ id, name: id, address: `${model.address}/v1` }),
        );
        const litellm = defaultLiteLLMRuntime({ providers, signIns: ['codex'] });
        const openOwn = async (use: (c: HarnessConnector) => Promise<unknown>) => {
          const c = create({ dataDir: own.dataDir, harnessesDir, litellm: () => litellm });
          try {
            await use(c);
          } finally {
            await c.closeAllProcesses();
          }
        };
        /** Everything the model was sent for one message. */
        const sentFor = async (c: HarnessConnector, chat: { id: string | null }, name: string) => {
          const before = model.asked.length;
          const turn = await send(c, 'hello', chat, 'deny', {
            model: name,
            litellm,
            dataDir: own.dataDir,
          });
          assert.deepEqual([turn.status, turn.errors], ['completed', []], name);
          return JSON.stringify(model.asked.slice(before));
        };
        try {
          const chat = { id: null as string | null };
          // One program for all of them, so that OpenAI's model shows that the apps are there to be had.
          await openOwn(async (c) => {
            await sentFor(c, { id: null }, OPENAI_MODEL);
            assert.ok(chatgpt.listed() > 0, 'OpenAI’s model: Codex asks for the apps');
            assert.ok(!(await sentFor(c, chat, 'sink-box-1/qwen')).includes(chatgpt.app), 'new');
          });
          await openOwn(async (c) => {
            assert.ok(!(await sentFor(c, chat, 'sink-box-1/qwen')).includes(chatgpt.app), 'again');
            assert.ok(!(await sentFor(c, chat, 'sink-box-2/qwen')).includes(chatgpt.app), 'moved');
          });
        } finally {
          await chatgpt.close();
          own.cleanup();
        }
      });

    // A friend's Pi helper went on asking after they chose Allow everything in its chat (2026-12-30).
    if (agent === 'pi')
      it('stops asking when the user chooses Allow everything in the middle of a reply', () =>
        open(async (c) => {
          let chosen = false;
          const got = await send(
            c,
            'please run: touch allowed.txt',
            { id: null },
            'deny',
            { sessionId: 'switched', permissionModes: { piPermissions: 'rules' } },
            () => {
              if (chosen) return;
              chosen = true;
              void c.setPermissionModes!('switched', { piPermissions: 'allow' });
            },
          );
          assert.deepEqual(got.asked, [], JSON.stringify(got));
          assert.equal(fs.existsSync(path.join(project.path, 'allowed.txt')), true);
          assert.equal(got.status, 'completed', got.errors.join('\n'));
        }));

    // Pi once gave its messages about compacting another name, and Sink showed nothing any more (the big test, E3).
    if (agent === 'pi')
      it('says how full the context is, that Pi compacts, and why an answer stopped short', async () => {
        const small = testProvider({ address: `${model.address}/v1` });
        small.models.openai = [{ name: 'qwen', contextWindow: 32_000 }];
        const litellm = defaultLiteLLMRuntime({ providers: [small] });
        const connector = create({ dataDir: ws.dataDir, harnessesDir, litellm: () => litellm });
        const chat = { id: null as string | null };
        const usage: unknown[] = [];
        const rows: string[] = [];
        const say = (text: string) =>
          send(connector, text, chat, 'deny', { litellm }, (e) => {
            if (e.type === 'context_usage') usage.push([e.usage.usedTokens, e.usage.maxTokens]);
            if (e.type === 'harness_event' && /compact/.test(e.event.type)) rows.push(e.event.type);
          });
        try {
          model.read = 7_995;
          assert.equal((await say('hello')).status, 'completed');
          assert.deepEqual(usage, [[8_000, 32_000]]);
          const asked = model.asked.length;
          const compact = await say('/compact');
          assert.deepEqual([compact.status, compact.errors], ['completed', []]);
          assert.deepEqual(rows, ['auto_compaction_start', 'auto_compaction_end']);
          assert.equal(model.asked.length, asked, 'so small a chat has nothing to compact');
          // About 11,000 tokens each, by Pi's own count: the oldest is shortened, and Pi says how full it is now.
          for (let i = 0; i < 3; i += 1)
            assert.equal((await say('word '.repeat(9_000))).status, 'completed');
          const before = usage.length;
          assert.equal((await say('/compact')).status, 'completed');
          assert.equal(usage.length, before + 1, 'the ring follows after compacting');
          const [left, window] = usage.at(-1) as [number, number];
          assert.ok(left > 20_000 && window === 32_000, `${left} of ${window}`);
          model.read = 31_000;
          const short = await say('please stop short');
          assert.equal(short.status, 'failed');
          assert.match(short.errors.join(), /31,005 of 32,000 tokens/);
        } finally {
          model.read = undefined;
          await connector.closeAllProcesses();
        }
      });

    if (agent === 'codex')
      it('starts on a new Sink, with no provider and no login, so the user can log in', async () => {
        const fresh = createTestWorkspace();
        const codex = createCodexConnector({
          dataDir: fresh.dataDir,
          harnessesDir,
          litellm: () => defaultLiteLLMRuntime(),
        });
        try {
          assert.deepEqual(await codex.signIn!.read({ dataDir: fresh.dataDir }), {
            signedIn: false,
          });
        } finally {
          await codex.closeAllProcesses();
          fresh.cleanup();
        }
      });
  });
} else if (agent === 'dsh') {
  describe('Sink with the real dsh', () => {
    it('finds it, starts it with Sink’s providers, and its page answers', async () => {
      const dsh = createDshConnector({ dataDir: ws.dataDir, harnessesDir, litellm: runtime });
      try {
        const health = await dsh.checkHealth(runtime(), { dataDir: ws.dataDir, harnessesDir });
        assert.equal(health.installed, true);
        assert.equal(health.version, process.env.SINK_REAL_VERSION ?? health.version);
        assert.equal(health.connectionState, 'connected', health.disconnectReason);
        const at = await dsh.openWebUi('127.0.0.1:3080');
        // As a browser does: the first address holds a token, answers with a cookie and leads to the page.
        const address = new URL(at, `http://127.0.0.1:${dsh.webUiPort()}`);
        const door = await fetch(address, { redirect: 'manual' });
        const cookie = door.headers.getSetCookie().map((c) => c.split(';')[0]);
        const page = await fetch(new URL(door.headers.get('location') ?? at, address), {
          headers: { cookie: cookie.join('; ') },
        });
        assert.equal(page.status, 200);
        assert.match(await page.text(), /<html/i);
      } finally {
        await dsh.closeAllProcesses();
      }
    });
  });
} else {
  throw new Error(`SINK_REAL_AGENT: claude, codex, pi or dsh, not "${agent}"`);
}
