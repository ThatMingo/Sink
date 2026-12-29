import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createCodexConnector } from '../src/connectors/codex.js';
import { createPiConnector } from '../src/connectors/pi.js';
import type { ConnectorTurnEvent } from '../src/connectors/types.js';
import { launchAgentProgram } from '../src/agents/launch.js';
import { ProcessRunnerManager } from '../src/process-runner.js';
import { TerminalManager } from '../src/terminal.js';
import { setWorkspaceHost } from '../src/workspace/host.js';
import { LocalWorkspace } from '../src/workspace/local.js';
import { turnContext, withEnv, writeFakeCodex, writeFakePi } from './fake-harnesses.js';
import {
  createTestWorkspace,
  defaultLiteLLMRuntime,
  needsControlGroups,
  processAlive as alive,
} from './test-helpers.js';

// M2e's restart drill (M2-PLAN.md): the workspace service restarts while an agent works. The turn stops cleanly and
// says why in plain words, and the chat goes on in the restarted service. Before M2e the reason was only
// "signal SIGKILL" (or "No program <id>").

const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** True while a process exists (a finished one that nobody collected yet counts as gone). */
const RESTARTED = /the Workspace restarted, and the program stopped with it/;

describe('the workspace service restarts mid-turn', () => {
  let local: LocalWorkspace;
  before(async () => {
    local = await LocalWorkspace.start({
      roots: ['/'],
      build: 'test',
      onLog: () => {},
      restartDelaysMs: [100],
    });
    setWorkspaceHost(local);
  });
  after(async () => {
    setWorkspaceHost(null);
    await local.stop();
  });

  const restart = async () => {
    process.kill(local.pid!, 'SIGKILL');
    await tick(50);
    await local.ready(30_000);
  };

  it('a program says why it ended', async () => {
    const child = launchAgentProgram('sleep', ['30'], {
      cwd: '/tmp',
      env: { PATH: process.env.PATH },
    });
    await new Promise((resolve) => child.once('spawn', resolve));
    const closed = new Promise((resolve) => child.once('close', resolve));
    await restart();
    await closed;
    assert.match(child.lostReason ?? '', RESTARTED);
  });

  // Review M2, finding 4: the old service's programs (and what they started in the background) must really be gone
  // once the restarted service answers, not only said to be. Only control groups keep a program when the service that
  // started it is gone (docs/WORK/STOPPING-PROGRAMS.md).
  it(
    'the program and its background child are gone once the Workspace answers again',
    needsControlGroups,
    async () => {
      const child = launchAgentProgram('sh', ['-c', 'sleep 30 & echo $!; wait'], {
        cwd: '/tmp',
        env: { PATH: process.env.PATH },
      });
      let out = '';
      child.stdout!.on('data', (d: Buffer) => (out += d.toString()));
      await new Promise((resolve) => child.once('spawn', resolve));
      for (let i = 0; i < 300 && !/\d+\n/.test(out); i += 1) await tick(10);
      const pids = [child.pid!, Number(out.trim())];
      assert.ok(
        pids.every((pid) => alive(pid)),
        'both programs run before the restart',
      );
      const closed = new Promise((resolve) => child.once('close', resolve));
      await restart();
      assert.deepEqual(
        pids.filter((pid) => alive(pid)),
        [],
        'no program of the old service still runs once the new one answers',
      );
      await closed;
      assert.match(child.lostReason ?? '', RESTARTED);
    },
  );

  it('a Pi turn ends as failed with the reason, and the chat goes on', async () => {
    const ws = createTestWorkspace();
    try {
      const fake = writeFakePi(ws, { hold: true });
      await withEnv({ SINK_PI_BIN: fake.bin }, async () => {
        const pi = createPiConnector({
          dataDir: ws.dataDir,
          harnessesDir: ws.harnessesDir,
          litellm: () => defaultLiteLLMRuntime(),
        });
        try {
          const project = await ws.store.createNewProject('drill');
          const allow = { permissionModes: { piPermissions: 'allow' } };
          const events: ConnectorTurnEvent[] = [];
          const turn = pi.sendTurn(
            turnContext(ws, project, { ...allow, onEvent: (e) => events.push(e) }),
          );
          for (let i = 0; i < 300 && !fake.sent().some((m) => m.type === 'prompt'); i += 1)
            await tick(10);
          await restart();
          await turn;
          const error = events.find((e) => e.type === 'error');
          assert.ok(error && error.type === 'error');
          assert.match(error.message, RESTARTED);
          const end = events.at(-1);
          assert.ok(end?.type === 'completed' && end.status === 'failed', JSON.stringify(end));
          assert.equal(pi.listRunningProcesses().length, 0, 'no Pi is left as if it still ran');

          // The next message goes to a new Pi in the restarted service, in the same chat.
          writeFakePi(ws);
          const next: ConnectorTurnEvent[] = [];
          await pi.sendTurn(
            turnContext(ws, project, {
              ...allow,
              externalSessionId: 'ext',
              externalSessionPath: '/tmp/ext.jsonl',
              onEvent: (e) => next.push(e),
            }),
          );
          const done = next.at(-1);
          assert.ok(
            done?.type === 'completed' && done.status === 'completed',
            JSON.stringify(done),
          );
        } finally {
          await pi.closeAllProcesses();
        }
      });
    } finally {
      ws.cleanup();
    }
  });

  it('a Codex turn ends as failed with the reason, and the next one starts a new Codex', async () => {
    const ws = createTestWorkspace();
    try {
      // This Codex never ends a turn by itself: it stays at work until the service goes.
      const fake = writeFakeCodex(ws, {
        results: {
          'thread/start': { thread: { id: 'thread-1' } },
          'turn/start': { turn: { id: 'turn-1' } },
        },
      });
      await withEnv({ CODEX_BIN: fake.bin }, async () => {
        const codex = createCodexConnector({
          dataDir: ws.dataDir,
          harnessesDir: ws.harnessesDir,
          litellm: () => defaultLiteLLMRuntime(),
        });
        try {
          const project = await ws.store.createNewProject('drill-codex');
          const events: ConnectorTurnEvent[] = [];
          const turn = codex.sendTurn(turnContext(ws, project, { onEvent: (e) => events.push(e) }));
          for (let i = 0; i < 500 && !fake.sent().some((m) => m.method === 'turn/start'); i += 1)
            await tick(10);
          assert.ok(
            fake.sent().some((m) => m.method === 'turn/start'),
            'the turn started',
          );
          const first = codex.listRunningProcesses().map((p) => p.processId);
          await restart();
          await turn.catch(() => undefined);
          const error = events.find((e) => e.type === 'error');
          assert.ok(error && error.type === 'error', JSON.stringify(events.slice(-3)));
          assert.match(error.message, RESTARTED);
          const end = events.at(-1);
          assert.ok(end?.type === 'completed' && end.status === 'failed', JSON.stringify(end));

          const before = fake.sent().filter((m) => m.method === 'turn/start').length;
          const next = codex.sendTurn(turnContext(ws, project, { onEvent: () => undefined }));
          for (
            let i = 0;
            i < 500 && fake.sent().filter((m) => m.method === 'turn/start').length === before;
            i += 1
          )
            await tick(10);
          const now = codex.listRunningProcesses().map((p) => p.processId);
          assert.ok(now.length === 1 && !first.includes(now[0]), 'a new Codex runs the next turn');
          await codex.closeAllProcesses();
          await next.catch(() => undefined);
        } finally {
          await codex.closeAllProcesses();
        }
      });
    } finally {
      ws.cleanup();
    }
  });

  it('Run and the Terminal say why their program ended', async () => {
    const ws = createTestWorkspace();
    const proj = path.join(ws.projectsDir, 'drill-run');
    fs.mkdirSync(proj, { recursive: true });
    const runner = new ProcessRunnerManager({
      dataDir: ws.dataDir,
      onRunUpdated: () => {},
      onRunOutput: () => {},
      onTestUpdated: () => {},
      onTestOutput: () => {},
    });
    const exited: string[] = [];
    const terminal = new TerminalManager({
      getIdleMinutes: () => 10,
      getOutputLimitLines: () => 500,
      onShellsUpdated: () => {},
      onOutput: () => {},
      onExited: (shellId) => exited.push(shellId),
      pollIntervalMs: 60_000,
      idleCheckIntervalMs: 60_000,
    });
    try {
      const run = await runner.startRun({ projectId: 'p1', cwd: proj, command: 'sleep 30' });
      const shell = await terminal.createShell({
        projectId: 'p1',
        cwd: proj,
        shellBinary: '/bin/sh',
      });
      for (let i = 0; i < 300 && runner.listRuns()[0]?.state !== 'running'; i += 1) await tick(10);
      terminal.writeInput(shell.id, 'echo SHELL_READY\n');
      for (let i = 0; i < 300 && !terminal.getShellBuffer(shell.id).includes('SHELL_READY'); i += 1)
        await tick(10);
      await restart();
      for (let i = 0; i < 300 && !exited.includes(shell.id); i += 1) await tick(10);
      for (let i = 0; i < 300 && runner.listRuns()[0]?.state === 'running'; i += 1) await tick(10);
      assert.equal(runner.listRuns()[0]?.state, 'failed');
      assert.match(runner.getRunOutput(run.execution.id), RESTARTED);
      assert.ok(exited.includes(shell.id), 'the shell counts as ended');
      assert.match(terminal.getShellBuffer(shell.id), RESTARTED);
    } finally {
      runner.dispose();
      terminal.dispose();
      ws.cleanup();
    }
  });
});
