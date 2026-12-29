import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { RunExecutionInfo } from '@sink/shared';
import { launchAgentProgram, type AgentProcess } from '../src/agents/launch.js';
import { ProcessRunnerManager } from '../src/process-runner.js';
import { WorkspaceCgroup } from '../src/workspace/cgroup.js';
import { setWorkspaceHost } from '../src/workspace/host.js';
import { LocalWorkspace } from '../src/workspace/local.js';
import { runningWorkPrograms, stopEveryProgram } from '../src/workspace/system.js';
import { needsControlGroups, processAlive as alive } from './test-helpers.js';

// Review M3 (docs/WORK/REVIEW-M3.md), Sink's side of the one record of a program's life:
// - Finding 6: the program's end (Node's `exit`) comes when the program itself ends, also while a helper it started
//   holds its output open; its model gateway pass ends right then.
// - Finding 1: Run's Stop and Stop all reach what a command left running after it ended, and say what they couldn't.
// - Finding 12: a Workspace control group belongs to whoever holds its lock, which the system ends with its holder,
//   never to a process number; one nobody holds is cleared by the next Sink, and what can't be cleared is said.

const ENV = { PATH: '/usr/local/bin:/usr/bin:/bin' };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function pidIn(file: string): Promise<number> {
  for (const until = Date.now() + 8000; Date.now() < until; await sleep(40)) {
    const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '';
    if (/^\d+$/.test(text)) return Number(text);
  }
  throw new Error(`no process number in ${file}`);
}
async function until(check: () => boolean, what: string, ms = 8000): Promise<void> {
  for (const end = Date.now() + ms; !check(); await sleep(20))
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
}

describe('Sink hears each end of a program (review M3, findings 1 and 6)', () => {
  let tmp: string;
  let local: LocalWorkspace;

  before(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-life-'));
    local = await LocalWorkspace.start({
      roots: [tmp],
      build: 'test',
      onLog: () => {},
      restartDelaysMs: [100],
    });
    setWorkspaceHost(local);
  });
  after(async () => {
    setWorkspaceHost(null);
    await local.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('exit comes when the program ends, close when its helper lets go of the output; the pass ends at exit', async () => {
    let revokedAt = 0;
    const t0 = Date.now();
    const child: AgentProcess = launchAgentProgram('sh', ['-c', 'sleep 3 & echo started'], {
      cwd: tmp,
      env: ENV,
      passes: [{ revoke: () => (revokedAt ||= Date.now() - t0) }],
      followFamily: true,
    });
    const events: Array<[string, number]> = [];
    for (const name of ['spawn', 'exit', 'close', 'gone'])
      child.on(name, () => events.push([name, Date.now() - t0]));
    child.stdout.resume();
    await until(() => events.some(([name]) => name === 'gone'), 'gone');
    const when = Object.fromEntries(events);
    assert.deepEqual(
      events.map(([name]) => name),
      ['spawn', 'exit', 'close', 'gone'],
    );
    // Compared with each other, not with fixed times (GPT's second re-check): a busy machine only moves both later.
    assert.ok(when.close! >= 2800, `close waited for the helper (${when.close} ms)`);
    assert.ok(
      when.close! - when.exit! >= 1000,
      `exit came when the shell ended, well before the helper (${when.exit} ms, close ${when.close} ms)`,
    );
    assert.ok(
      revokedAt > 0 && revokedAt <= when.exit! + 50,
      `the pass ended at exit (${revokedAt})`,
    );
    assert.equal(child.exitCode, 0);
  });

  it('a pass ends also when the program never starts', async () => {
    let revoked = false;
    const child = launchAgentProgram(path.join(tmp, 'no-such-program'), [], {
      cwd: tmp,
      env: ENV,
      passes: [{ revoke: () => (revoked = true) }],
    });
    child.on('error', () => undefined);
    await new Promise((resolve) => child.once('close', resolve));
    assert.equal(revoked, true);
  });

  it('Run: an entry stays running while what the command left runs, and its Stop ends it', async () => {
    const proj = path.join(tmp, 'run-left');
    fs.mkdirSync(proj, { recursive: true });
    const marker = path.join(proj, 'pid');
    let latest: RunExecutionInfo[] = [];
    const runner = new ProcessRunnerManager({
      dataDir: tmp,
      onRunUpdated: (runs) => (latest = runs),
      onRunOutput: () => {},
      onTestUpdated: () => {},
      onTestOutput: () => {},
    });
    let pid = 0;
    try {
      // The finding's own case: a helper with its input and output let go, then the shell says "ready" and ends.
      const { execution } = await runner.startRun({
        projectId: 'p1',
        cwd: proj,
        command: `sh -c 'echo $$ > ${marker}; exec sleep 30' </dev/null >/dev/null 2>&1 & echo ready`,
      });
      pid = await pidIn(marker);
      // GPT's second re-check: wait for the command's own result to arrive (with a deadline), not a fixed pause.
      // The command's result is kept on the entry (not sent to the screen, which shows "running" until all ends).
      const kept = () => runner.listRuns().find((r) => r.id === execution.id);
      await until(() => kept()?.exitCode === 0, 'the command itself to end');
      assert.equal(kept()?.state, 'running', 'something it started still runs');
      const state = () => latest.find((r) => r.id === execution.id)?.state;
      assert.equal(state(), 'running', 'something it started still runs');
      assert.ok(alive(pid));
      runner.stopRun(execution.id);
      await until(() => !alive(pid), 'the helper to end');
      await until(() => state() === 'stopped', 'the entry to show stopped');
    } finally {
      if (pid && alive(pid)) process.kill(pid, 'SIGKILL');
      runner.dispose();
    }
  });

  it('Run: an entry whose command and helper both end by themselves ends with the command’s result', async () => {
    const proj = path.join(tmp, 'run-ends');
    fs.mkdirSync(proj, { recursive: true });
    let latest: RunExecutionInfo[] = [];
    const runner = new ProcessRunnerManager({
      dataDir: tmp,
      onRunUpdated: (runs) => (latest = runs),
      onRunOutput: () => {},
      onTestUpdated: () => {},
      onTestOutput: () => {},
    });
    try {
      const { execution } = await runner.startRun({
        projectId: 'p1',
        cwd: proj,
        command: `sleep 2 >/dev/null 2>&1 & exit 3`,
      });
      const entry = () => latest.find((r) => r.id === execution.id);
      // The command's result arrives first (no fixed pause), while its helper still runs.
      const kept = () => runner.listRuns().find((r) => r.id === execution.id);
      await until(() => kept()?.exitCode === 3, "the command's result");
      assert.equal(kept()?.state, 'running');
      assert.equal(entry()?.state, 'running');
      await until(() => entry()?.state === 'failed', 'the entry to end');
      assert.equal(entry()?.exitCode, 3);
    } finally {
      runner.dispose();
    }
  });

  it('Stop all: lists and stops what a program left running after Sink was done with it', async () => {
    const marker = path.join(tmp, 'left-pid');
    const child = launchAgentProgram(
      'sh',
      ['-c', `sh -c 'echo $$ > ${marker}; exec sleep 30' </dev/null >/dev/null 2>&1 & echo ready`],
      { cwd: tmp, env: ENV },
    );
    child.stdout.resume();
    await new Promise((resolve) => child.once('close', resolve));
    const pid = await pidIn(marker);
    try {
      const listed = await runningWorkPrograms();
      assert.ok(listed, 'the Workspace was asked');
      assert.ok(
        listed.some((p) => p.processCount >= 1 && p.name.includes('sleep 30')),
        `the leftover is listed: ${JSON.stringify(listed)}`,
      );
      assert.deepEqual(await stopEveryProgram(), [], 'nothing it could not stop');
      assert.equal(alive(pid), false, 'the leftover ended before Stop all answered');
      assert.deepEqual(await runningWorkPrograms(), []);
    } finally {
      if (alive(pid)) process.kill(pid, 'SIGKILL');
    }
  });
});

describe('Workspace control groups are owned by a lock, not a process number (review M3, finding 12)', () => {
  /** A program in its own process that holds a Workspace group's lock until it is killed. */
  function holdLock(name: string): Promise<ReturnType<typeof spawn>> {
    const holder = spawn(
      process.execPath,
      [
        '-e',
        `require('net').createServer().listen(${JSON.stringify(`\0sink-workspace-${name}`)}, () => console.log('held'))`,
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    );
    return new Promise((resolve, reject) => {
      holder.stdout!.once('data', () => resolve(holder));
      holder.once('exit', () => reject(new Error('the lock holder ended')));
    });
  }
  /** Makes a group in Sink's own group, as a Sink would, with a process in it. */
  function groupWithWork(own: string, name: string): { dir: string; pid: number } {
    const dir = path.join(own, `sink-workspace-${name}`);
    fs.mkdirSync(dir);
    const sleeper = spawn('sleep', ['60'], { stdio: 'ignore', detached: true });
    sleeper.unref();
    fs.writeFileSync(path.join(dir, 'cgroup.procs'), String(sleeper.pid));
    return { dir, pid: sleeper.pid! };
  }

  it(
    'leaves a group whose lock is held, clears it once its holder is gone, and never reuses a name',
    needsControlGroups,
    async () => {
      const first = await WorkspaceCgroup.open();
      assert.ok(first instanceof WorkspaceCgroup);
      const own = path.dirname(first.dir);
      assert.match(path.basename(first.dir), /^sink-workspace-[0-9a-f]{24}$/);
      const held = crypto.randomBytes(12).toString('hex');
      const holder = await holdLock(held);
      const work = groupWithWork(own, held);
      try {
        // Its owner runs: a second Sink leaves it alone, and its own group is another.
        const second = await WorkspaceCgroup.open();
        assert.ok(second instanceof WorkspaceCgroup);
        assert.notEqual(second.dir, first.dir);
        assert.equal(alive(work.pid), true, 'work of a running Sink is left alone');
        assert.ok(fs.existsSync(work.dir));
        assert.ok(fs.existsSync(first.dir), 'nor is the first Sink’s group touched');
        await second.close();
        // Its owner is killed: the system lets go of the lock, and the next Sink ends what the group holds.
        holder.kill('SIGKILL');
        await new Promise((resolve) => holder.once('exit', resolve));
        const third = await WorkspaceCgroup.open();
        assert.ok(third instanceof WorkspaceCgroup);
        assert.deepEqual(third.leftProblems, []);
        await until(() => !alive(work.pid), 'the orphan’s work to end', 3000);
        assert.equal(fs.existsSync(work.dir), false, 'the orphan group is removed');
        assert.ok(fs.existsSync(first.dir), 'the first Sink’s group is still left alone');
        await third.close();
      } finally {
        holder.kill('SIGKILL');
        if (alive(work.pid)) process.kill(work.pid, 'SIGKILL');
        await first.close();
      }
    },
  );
});
