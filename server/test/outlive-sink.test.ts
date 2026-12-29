// Terminals, Run commands and test runs go on while Sink restarts, when the Workspace has its own box
// (docs/WORK/M4-PLAN.md). A real workspace service, and a Sink that stops or is killed and starts again.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { ProcessRunnerManager } from '../src/process-runner.js';
import { TerminalManager } from '../src/terminal.js';
import { setWorkspaceHost, workspaceHost } from '../src/workspace/host.js';
import type { WorkspaceHost } from '../src/workspace/host.js';
import { KeptPrograms } from '../src/workspace/kept-programs.js';
import type { RemoteWorkspace } from '../src/workspace/remote.js';
import { processAlive } from './test-helpers.js';
import { killSink, WorkspaceBox } from './workspace-box.js';

async function until(what: string, check: () => boolean): Promise<void> {
  for (const end = Date.now() + 15_000; Date.now() < end;) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.fail(`never happened: ${what}`);
}

interface OneSink {
  kept: KeptPrograms;
  host: RemoteWorkspace;
  terminal: TerminalManager;
  runner: ProcessRunnerManager;
}

describe('What goes on while Sink restarts', () => {
  let tmp: string;
  let data: string;
  let box: WorkspaceBox;
  let before_: WorkspaceHost;
  let sink: OneSink;

  /** Sink starts, as index.ts does it: the list, the connection, then picking up. */
  const start = (): OneSink => {
    const kept = new KeptPrograms(data, (problem) => assert.fail(problem));
    const host = box.connect({ keep: () => kept.ids() });
    setWorkspaceHost(host);
    const terminal = new TerminalManager({
      kept,
      getIdleMinutes: () => 0,
      getOutputLimitLines: () => 1000,
      onShellsUpdated: () => {},
      onOutput: () => {},
      onExited: () => {},
      pollIntervalMs: 100,
    });
    const runner = new ProcessRunnerManager({
      kept,
      dataDir: data,
      onRunUpdated: () => {},
      onRunOutput: () => {},
      onTestUpdated: () => {},
      onTestOutput: () => {},
    });
    terminal.pickUp();
    runner.pickUp();
    return { kept, host, terminal, runner };
  };
  const stop = async (one: OneSink) => {
    one.terminal.dispose();
    one.runner.dispose();
    await one.host.stop(one.kept.ids());
  };
  /** Killed: it does nothing for its programs and hears nothing more of them. */
  const kill = (one: OneSink) => {
    killSink(one.host);
    const { shells } = one.terminal as unknown as { shells: Map<string, { proc: unknown }> };
    const { runs, testsByProject } = one.runner as unknown as Record<
      string,
      Map<string, { proc: unknown }>
    >;
    for (const { proc } of [...shells.values(), ...runs!.values(), ...testsByProject!.values()])
      (proc as { conn: { close(): void } | null } | null)?.conn?.close();
  };
  const run = async (command: string) =>
    (await sink.runner.startRun({ projectId: 'p', cwd: tmp, command })).execution.id;
  const runInfo = (id: string) => sink.runner.listRuns().find((r) => r.id === id);

  before(async () => {
    before_ = await workspaceHost();
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sink-outlive-')));
    box = await WorkspaceBox.make(tmp);
    box.start();
  });
  beforeEach(() => {
    data = fs.mkdtempSync(path.join(tmp, 'data-'));
    sink = start();
  });
  afterEach(async () => {
    sink.kept.list().forEach((p) => sink.kept.remove(p.programId));
    await stop(sink);
  });
  after(async () => {
    setWorkspaceHost(before_);
    await box.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  for (const how of ['stops', 'is killed'] as const)
    it(`a Terminal goes on when Sink ${how}, with its text, and takes typing again`, async () => {
      const { id } = await sink.terminal.createShell({
        projectId: 'p',
        cwd: tmp,
        shellBinary: '/bin/bash',
      });
      sink.terminal.writeInput(id, 'KEEP=still; echo first-$KEEP\n');
      await until('the first answer', () =>
        sink.terminal.getShellBuffer(id).includes('first-still'),
      );
      const pid = sink.terminal.listShells()[0]!.pid!;

      if (how === 'stops') await stop(sink);
      else kill(sink);
      assert.ok(processAlive(pid), 'the shell goes on without Sink');

      sink = start();
      const again = sink.terminal.listShells();
      assert.deepEqual(
        [again.length, again[0]!.id, again[0]!.pid, again[0]!.state],
        [1, id, pid, 'running'],
      );
      await until('its earlier text', () =>
        sink.terminal.getShellBuffer(id).includes('first-still'),
      );
      sink.terminal.writeInput(id, 'echo second-$KEEP\n');
      await until('the second answer', () =>
        sink.terminal.getShellBuffer(id).includes('second-still'),
      );
      // The name of what runs in it is found again too.
      sink.terminal.writeInput(id, 'sleep 98\n');
      await until('sleep shown', () =>
        /sleep 98/.test(sink.terminal.listShells()[0]!.runningCommand ?? ''),
      );

      assert.ok(sink.terminal.closeShell(id));
      await until('closing ends it', () => !processAlive(pid));
      assert.deepEqual(sink.kept.list(), []);
    });

  it('a Run command and a test run go on, end with their own result, and Stop still works', async () => {
    const go = path.join(tmp, 'go');
    fs.rmSync(go, { force: true });
    const stopped = await run('echo server up; sleep 97');
    const ending = await run(`echo waiting; while [ ! -f ${go} ]; do sleep 0.05; done; exit 3`);
    await sink.runner.startTest({
      projectId: 'p',
      cwd: tmp,
      command: `echo testing; while [ ! -f ${go} ]; do sleep 0.05; done`,
    });
    await until('all three written down', () => sink.kept.list().length === 3);
    const pid = runInfo(stopped)!.pid!;

    await stop(sink);
    sink = start();
    assert.equal(runInfo(stopped)?.state, 'running');
    await until('their text', () => /\nserver up/.test(sink.runner.getRunOutput(stopped)));
    assert.equal(
      sink.runner.getRunOutput(stopped).match(/server up/g)!.length,
      2,
      'the command line and its text, once each',
    );

    fs.writeFileSync(go, '');
    await until('the result', () => runInfo(ending)?.state === 'failed');
    assert.equal(runInfo(ending)?.exitCode, 3);
    await until(
      'the test result',
      () => sink.runner.getTestExecution('p').execution?.state === 'passed',
    );

    assert.ok(sink.runner.stopRun(stopped));
    await until('stopped', () => runInfo(stopped)?.state === 'stopped');
    assert.equal(processAlive(pid), false);
    assert.deepEqual(sink.kept.list(), []);
  });

  it('a command that ended while Sink was away shows its result', async () => {
    const id = await run('sleep 0.5; echo done-now; exit 4');
    await until('written down', () => sink.kept.list().length === 1);
    kill(sink);
    await new Promise((resolve) => setTimeout(resolve, 900));
    sink = start();
    await until('its end', () => runInfo(id)?.state === 'failed');
    assert.equal(runInfo(id)?.exitCode, 4);
    assert.match(sink.runner.getRunOutput(id), /\ndone-now/);
  });

  it('what was being stopped when Sink died is ended, not picked up', async () => {
    const id = await run("trap '' TERM; echo stubborn; while :; do sleep 0.1; done");
    await until('it runs', () => /\nstubborn/.test(sink.runner.getRunOutput(id)));
    const pid = runInfo(id)!.pid!;
    sink.runner.stopRun(id);
    kill(sink);
    sink = start();
    assert.deepEqual(sink.runner.listRuns(), []);
    await sink.host.ready(20_000);
    await until('ended', () => !processAlive(pid));
  });

  it('says so when the Workspace restarted meanwhile', async () => {
    const id = await run('sleep 96');
    await until('written down', () => sink.kept.list().length === 1);
    kill(sink);
    await box.stop();
    sink = start();
    assert.equal(runInfo(id)?.state, 'running', 'not known yet');
    box.start();
    await until('its end', () => runInfo(id)?.state === 'failed');
    assert.match(sink.runner.getRunOutput(id), /ended while Sink was away/);
    assert.deepEqual(sink.kept.list(), []);
  });

  it('an unreadable list is said, and costs only the picking up', () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'bad-'));
    fs.writeFileSync(path.join(dir, 'workspace-programs.json'), '[{"kind":"run"');
    const said: string[] = [];
    assert.deepEqual(new KeptPrograms(dir, (m) => said.push(m)).list(), []);
    assert.equal(said.length, 1);
    fs.writeFileSync(path.join(dir, 'workspace-programs.json'), '[{"kind":"run"}, 3, null]');
    assert.deepEqual(new KeptPrograms(dir).list(), []);
  });
});
