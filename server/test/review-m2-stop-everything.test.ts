import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { ProcessRunnerManager } from '../src/process-runner.js';
import { TerminalManager } from '../src/terminal.js';
import { WorkspaceCallError } from '../src/workspace/errors.js';
import { workspaceHost } from '../src/workspace/host.js';
import { workspaceFamilies } from '../src/workspace/system.js';
import { createTestWorkspace, needsControlGroups, processAlive as alive } from './test-helpers.js';

// Review M2, third check: the Terminal's close and Run's and Test's Stop sent their signal only to the program's
// process group, so a background program that left the group (a server started with `setsid`, or one that does so
// itself) kept running. RUN.md: "Stop ends the command shown in the strip and everything the command started."
// Closing or restarting a harness program is not such a stop (HARNESSES.md: it never stops what agents started).
// Only control groups keep what left its group (docs/WORK/STOPPING-PROGRAMS.md): these tests need them.

const linuxOnly = { skip: process.platform !== 'linux' };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function pidIn(file: string): Promise<number> {
  for (const until = Date.now() + 8000; Date.now() < until; await sleep(40)) {
    const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '';
    if (/^\d+$/.test(text)) return Number(text);
  }
  throw new Error(`no process number in ${file}`);
}
/**
 * Waits for the Workspace's own word that the process is no longer in any program's family, then checks the process
 * itself. Not a fixed time: a Stop waits 1.2 to 1.5 s before it forces, and asks a Workspace it can't reach again
 * (about 3.5 s here); a busy machine adds to that (GPT's M3 re-check saw a fixed 5 s run out once in a full run). 20
 * s is above the longest a Stop can take by design. What is checked is that the Workspace's word is true.
 */
async function gone(pid: number): Promise<boolean> {
  for (const until = Date.now() + 20_000; Date.now() < until; await sleep(50)) {
    const families = await workspaceFamilies();
    if (families && !families.some((f) => f.processes.some((p) => p.pid === pid))) {
      // The kernel takes a process out of its group a moment before it becomes a zombie.
      for (const end = Date.now() + 1000; alive(pid) && Date.now() < end;) await sleep(20);
      return !alive(pid);
    }
  }
  return false;
}
// The background program writes its own number: an interactive shell's `setsid` may first start a copy of itself.
const escape = (marker: string) =>
  `setsid sh -c 'trap "" TERM; echo $$ > ${marker}; exec sleep 1000' >/dev/null 2>&1 &`;

describe('Stop ends everything a command started, also what left its group', () => {
  it('Run: Stop', needsControlGroups, async () => {
    const ws = createTestWorkspace();
    const proj = path.join(ws.projectsDir, 'stop-run');
    fs.mkdirSync(proj, { recursive: true });
    const marker = path.join(proj, 'pid');
    const runner = new ProcessRunnerManager({
      dataDir: ws.dataDir,
      onRunUpdated: () => {},
      onRunOutput: () => {},
      onTestUpdated: () => {},
      onTestOutput: () => {},
    });
    let pid = 0;
    try {
      const run = await runner.startRun({
        projectId: 'p1',
        cwd: proj,
        command: `${escape(marker)} sleep 1000`,
      });
      pid = await pidIn(marker);
      assert.ok(alive(pid));
      runner.stopRun(run.execution.id);
      assert.equal(await gone(pid), true, 'the background program is gone');
    } finally {
      if (pid && alive(pid)) process.kill(pid, 'SIGKILL');
      runner.dispose();
      ws.cleanup();
    }
  });

  it('Test: Stop', needsControlGroups, async () => {
    const ws = createTestWorkspace();
    const proj = path.join(ws.projectsDir, 'stop-test');
    fs.mkdirSync(proj, { recursive: true });
    const marker = path.join(proj, 'pid');
    const runner = new ProcessRunnerManager({
      dataDir: ws.dataDir,
      onRunUpdated: () => {},
      onRunOutput: () => {},
      onTestUpdated: () => {},
      onTestOutput: () => {},
    });
    let pid = 0;
    try {
      await runner.startTest({
        projectId: 'p1',
        cwd: proj,
        command: `${escape(marker)} sleep 1000`,
      });
      pid = await pidIn(marker);
      runner.stopTest('p1');
      assert.equal(await gone(pid), true, 'the background program is gone');
    } finally {
      if (pid && alive(pid)) process.kill(pid, 'SIGKILL');
      runner.dispose();
      ws.cleanup();
    }
  });

  for (const how of ['closed by the user', 'closed for being idle'] as const)
    it(`Terminal: a shell ${how}`, needsControlGroups, async () => {
      const ws = createTestWorkspace();
      const proj = path.join(ws.projectsDir, 'stop-shell');
      fs.mkdirSync(proj, { recursive: true });
      const marker = path.join(proj, 'pid');
      const mgr = new TerminalManager({
        getIdleMinutes: () => 10,
        getOutputLimitLines: () => 500,
        onShellsUpdated: () => {},
        onOutput: () => {},
        onExited: () => {},
        pollIntervalMs: 60_000,
        idleCheckIntervalMs: 60_000,
      });
      let pid = 0;
      try {
        const sh = await mgr.createShell({ projectId: 'p1', cwd: proj, shellBinary: '/bin/sh' });
        mgr.writeInput(sh.id, `${escape(marker)}\n`);
        pid = await pidIn(marker);
        if (how === 'closed by the user') mgr.closeShell(sh.id);
        else assert.equal(mgr.checkIdleShells(Date.now() + 11 * 60_000), 1);
        assert.equal(await gone(pid), true, 'the background program is gone');
      } finally {
        if (pid && alive(pid)) process.kill(pid, 'SIGKILL');
        mgr.dispose();
        ws.cleanup();
      }
    });
});

// Review M2, fourth check: a Stop the Workspace couldn't carry out (it couldn't be reached, or it couldn't read its
// list of processes) was reported as done and never tried again. Now Sink asks again while the Workspace can't be
// reached, and a Stop that may not have ended everything says so: in the command's output and to the person.
describe('A Stop that may not have ended everything is tried again, then told', () => {
  /**
   * Makes the Workspace's stop answer with `fail(n)` (the n-th call) while it returns an error; restore after. With
   * `stopsAnyway`, the stop is carried out before the error comes (the group stopped, the rest not surely).
   */
  async function stopAnswers(
    fail: (call: number) => Error | null,
    stopsAnyway = false,
  ): Promise<() => void> {
    const host = await workspaceHost();
    const client = host.client as unknown as {
      stopProcess: (...args: unknown[]) => Promise<void>;
    };
    const real = client.stopProcess;
    let call = 0;
    client.stopProcess = async (...args: unknown[]) => {
      const err = fail(++call);
      if (err && stopsAnyway) await real.apply(host.client, args);
      if (err) throw err;
      return real.apply(host.client, args);
    };
    return () => {
      client.stopProcess = real;
    };
  }

  it(
    "Run: a Workspace that can't be reached for a moment is asked again",
    needsControlGroups,
    async () => {
      const ws = createTestWorkspace();
      const proj = path.join(ws.projectsDir, 'stop-again');
      fs.mkdirSync(proj, { recursive: true });
      const marker = path.join(proj, 'pid');
      const problems: string[] = [];
      const runner = new ProcessRunnerManager({
        dataDir: ws.dataDir,
        onRunUpdated: () => {},
        onRunOutput: () => {},
        onTestUpdated: () => {},
        onTestOutput: () => {},
        onStopProblem: (message) => problems.push(message),
      });
      let pid = 0;
      const restore = await stopAnswers((call) =>
        call <= 2 ? new WorkspaceCallError('workspace_down', 'The Workspace is away') : null,
      );
      try {
        const run = await runner.startRun({
          projectId: 'p1',
          cwd: proj,
          command: `${escape(marker)} sleep 1000`,
        });
        pid = await pidIn(marker);
        runner.stopRun(run.execution.id);
        assert.equal(await gone(pid), true, 'the background program is gone');
        assert.deepEqual(problems, []);
      } finally {
        restore();
        if (pid && alive(pid)) process.kill(pid, 'SIGKILL');
        runner.dispose();
        ws.cleanup();
      }
    },
  );

  it(
    'Run and Test: a Stop the Workspace says it could not finish is shown, never a quiet success',
    linuxOnly,
    async () => {
      const ws = createTestWorkspace();
      const proj = path.join(ws.projectsDir, 'stop-told');
      fs.mkdirSync(proj, { recursive: true });
      const problems: string[] = [];
      const output: string[] = [];
      const runner = new ProcessRunnerManager({
        dataDir: ws.dataDir,
        onRunUpdated: () => {},
        onRunOutput: (_id, chunk) => output.push(chunk),
        onTestUpdated: () => {},
        onTestOutput: (_p, _id, chunk) => output.push(chunk),
        onStopProblem: (message) => problems.push(message),
      });
      let calls = 0;
      const restore = await stopAnswers(() => {
        calls++;
        return new WorkspaceCallError('failed', 'the list of processes could not be read');
      }, true);
      try {
        const run = await runner.startRun({ projectId: 'p1', cwd: proj, command: 'sleep 1000' });
        await runner.startTest({ projectId: 'p1', cwd: proj, command: 'sleep 1001' });
        await sleep(300);
        runner.stopRun(run.execution.id);
        runner.stopTest('p1');
        for (const until = Date.now() + 5000; problems.length < 2 && Date.now() < until;)
          await sleep(40);
        assert.equal(problems.length, 2, 'the person is told, once for each');
        for (const p of problems)
          assert.match(p, /may not have ended everything.*could not be read/);
        assert.equal(output.filter((o) => o.includes('[Sink] Stop may not')).length, 2);
        assert.equal(calls, 2, 'an answer from the Workspace is not asked again');
      } finally {
        restore();
        runner.dispose();
        ws.cleanup();
      }
    },
  );

  it('Terminal: closing a shell the Workspace could not stop is told', linuxOnly, async () => {
    const ws = createTestWorkspace();
    const proj = path.join(ws.projectsDir, 'close-told');
    fs.mkdirSync(proj, { recursive: true });
    const problems: string[] = [];
    const mgr = new TerminalManager({
      getIdleMinutes: () => 10,
      getOutputLimitLines: () => 500,
      onShellsUpdated: () => {},
      onOutput: () => {},
      onExited: () => {},
      onStopProblem: (message) => problems.push(message),
      pollIntervalMs: 60_000,
      idleCheckIntervalMs: 60_000,
    });
    let restore = () => {};
    try {
      const sh = await mgr.createShell({ projectId: 'p1', cwd: proj, shellBinary: '/bin/sh' });
      restore = await stopAnswers(
        () => new WorkspaceCallError('failed', 'the list of processes could not be read'),
        true,
      );
      mgr.closeShell(sh.id);
      for (const until = Date.now() + 5000; problems.length < 1 && Date.now() < until;)
        await sleep(40);
      assert.equal(problems.length, 1);
      assert.match(problems[0]!, /closed: Stop may not have ended everything/);
    } finally {
      restore();
      mgr.dispose();
      ws.cleanup();
    }
  });
});
