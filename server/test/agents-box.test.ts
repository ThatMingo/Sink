import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { AgentsBoxStatus } from '@sink/shared';
import { AgentsBox } from '../src/agents-box.js';
import { startInWorkspace } from '../src/workspace/child.js';
import { setWorkspaceHost, type BoxLooks } from '../src/workspace/host.js';
import { PROGRAM_ENV, WorkspaceBox } from './workspace-box.js';

// M5 part 2 (docs/WORK/M5-PLAN.md): what Sink says of the agents' box, and Restart Workspace.

const MINUTE = 60_000;

describe('The agents’ box, as the screen shows it', () => {
  let dir: string;
  let now: number;
  let looks: BoxLooks;
  let said: AgentsBoxStatus[];
  let hasPackages: boolean;
  let box: AgentsBox;

  /** What Sink sees at the next look, `after` ms later. */
  const see = (what: 'answers' | 'gone' | 'silent' | 'wrong', after = 1000) => {
    now += after;
    const trouble = {
      answers: null,
      gone: 'workspace_down' as const,
      silent: 'timed_out' as const,
      wrong: 'version_mismatch' as const,
    }[what];
    Object.assign(looks, {
      trouble,
      problem: trouble && 'why not',
      awaySince: trouble ? (looks.awaySince ?? now) : null,
    });
    looks.onLook!();
    return box.status();
  };
  const request = () =>
    (JSON.parse(fs.readFileSync(path.join(dir, 'restart.json'), 'utf8')) as { id: string }).id;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-box-'));
    now = 1_000_000;
    said = [];
    hasPackages = false;
    looks = {
      problem: 'starting',
      trouble: 'workspace_down',
      awaySince: now,
      instance: null,
      restarting: false,
      onLook: null,
    };
    box = new AgentsBox({
      looks,
      configDir: dir,
      hasPackages: () => hasPackages,
      onLog: () => {},
      now: () => now,
    });
    box.onChange = (status) => said.push(status);
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('is starting until it answers, and says what may take long', () => {
    assert.deepEqual(box.status(), { state: 'starting', message: null });
    hasPackages = true;
    assert.match(see('gone').message!, /installs the programs on your list/);
    assert.match(see('gone', 13 * MINUTE).message!, /more than 12 minutes/);
    looks.instance = 'a';
    assert.deepEqual(see('answers'), { state: 'ready', message: null });
    see('answers');
    assert.equal(said.length, 3, 'only changes are told');
  });

  it('says plainly when it doesn’t come at all, and what to do', () => {
    assert.equal(see('gone', 5 * MINUTE).state, 'starting', 'a slow start is still a start');
    const status = see('gone', 2 * MINUTE);
    assert.equal(status.state, 'not_started');
    assert.match(status.message!, /more than 6 minutes\. Restart the box “workspace” in Docker/);
    looks.instance = 'a';
    assert.deepEqual(see('answers'), { state: 'ready', message: null });
  });

  it('tells at every look that it answers, so what waited for it is asked again', () => {
    let answers = 0;
    box.onAnswer = () => (answers += 1);
    see('gone');
    see('silent');
    assert.equal(answers, 0);
    looks.instance = 'a';
    see('answers');
    // Silent so shortly that no line was shown, and the same one again.
    see('silent');
    see('answers');
    assert.equal(answers, 2);
  });

  it('tells when another start of the box answers, since a new box can have none of the old harnesses', () => {
    let others = 0;
    box.onOtherBox = () => (others += 1);
    looks.instance = 'a';
    see('answers');
    see('answers');
    assert.equal(others, 0, 'the first box: Sink asks it by itself at its start');
    see('gone');
    assert.equal(others, 0);
    looks.instance = 'b';
    see('answers');
    see('answers');
    assert.equal(others, 1);
  });

  it('tells of a first box that came too late for the check at Sink’s start', () => {
    let others = 0;
    box.onOtherBox = () => (others += 1);
    see('gone', 5 * MINUTE);
    looks.instance = 'a';
    see('answers');
    assert.equal(others, 1);
  });

  it('one slow answer is no line on the screen, a silent box is', () => {
    looks.instance = 'a';
    see('answers');
    said = [];
    see('silent');
    see('answers');
    assert.deepEqual(said, []);
    see('silent');
    assert.equal(see('silent', 9000).state, 'no_answer');
    assert.equal(see('answers').state, 'ready');
  });

  it('says why it can’t work with one that answers', () => {
    assert.deepEqual(see('wrong'), { state: 'problem', message: 'why not' });
  });

  it('restarts: from asking until another start of the service answers', () => {
    looks.instance = 'a';
    see('answers');
    box.restart();
    assert.ok(looks.restarting);
    const first = request();
    assert.equal(fs.statSync(path.join(dir, 'restart.json')).mode & 0o444, 0o444);
    // It still answers while its programs get their stop.
    assert.equal(see('answers').state, 'restarting');
    assert.equal(see('gone').state, 'starting');
    looks.instance = 'b';
    assert.deepEqual(see('answers'), { state: 'ready', message: null });
    assert.equal(looks.restarting, false);
    box.restart();
    assert.notEqual(request(), first, 'every request is a new one');
    // Back so soon that nobody saw it gone.
    looks.instance = 'c';
    assert.equal(see('answers').state, 'ready');
  });

  it('says when a restart didn’t happen, and what helps', () => {
    looks.instance = 'a';
    see('answers');
    see('silent');
    see('silent', 9000);
    box.restart();
    assert.equal(see('silent').state, 'restarting');
    const status = see('silent', MINUTE);
    assert.equal(status.state, 'no_answer');
    assert.match(status.message!, /didn’t work.*in Docker/);
    assert.equal(looks.restarting, false);
    // The same one answers again: still not restarted.
    assert.match(see('answers').message!, /didn’t work/);
    box.restart();
    assert.deepEqual(box.status(), { state: 'restarting', message: null });
  });

  it('a slow start after a restart is no failed restart', () => {
    looks.instance = 'a';
    see('answers');
    box.restart();
    see('gone');
    assert.deepEqual(see('gone', 5 * MINUTE), { state: 'starting', message: null });
    looks.instance = 'b';
    assert.deepEqual(see('answers'), { state: 'ready', message: null });
  });
});

describe('The agents’ box with a real workspace service', () => {
  it('sees it frozen, and sees that another one answers; a program says why it ended', async () => {
    const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sink-box-real-')));
    const service = await WorkspaceBox.make(tmp);
    service.start();
    const sink = service.connect({ helloMs: 300 });
    try {
      await sink.ready(20_000);
      setWorkspaceHost(sink);
      const box = new AgentsBox({
        looks: sink,
        configDir: tmp,
        hasPackages: () => false,
        onLog: () => {},
      });
      const until = async (what: string, check: () => boolean) => {
        for (let i = 0; i < 400 && !check(); i += 1) await new Promise((r) => setTimeout(r, 50));
        assert.ok(check(), what);
      };
      await until('ready', () => box.status().state === 'ready');
      const before = sink.instance;
      const child = startInWorkspace({
        command: 'sleep',
        args: ['300'],
        cwd: tmp,
        env: PROGRAM_ENV,
      });
      await new Promise((resolve) => child.once('spawn', resolve));
      let closed = false;
      child.once('close', () => (closed = true));

      process.kill(service.pid!, 'SIGSTOP');
      await until('no answer', () => sink.trouble === 'timed_out');
      process.kill(service.pid!, 'SIGCONT');
      await until('answers again', () => sink.trouble === null);
      assert.equal(sink.instance, before);

      box.restart();
      // As the helper does it (workspace/src/restart.ts).
      await service.stop();
      service.start();
      // Only now: the ending service's last word can get lost on the way, and Sink then hears it from the next one.
      await until('the program ended', () => closed);
      assert.match(child.lostReason ?? '', /the Workspace restarted/);
      await until('back', () => box.status().state === 'ready');
      assert.notEqual(sink.instance, before);
    } finally {
      setWorkspaceHost(null);
      await sink.stop();
      await service.stop();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
