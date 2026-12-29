import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  launchAgentProgram,
  runAgentProgram,
  runAgentProgramBytes,
  type AgentProcess,
} from '../src/agents/launch.js';
import { setWorkspaceHost } from '../src/workspace/host.js';
import { LocalWorkspace } from '../src/workspace/local.js';

// M2b (M2-PLAN.md): every program Sink starts for agents runs in the workspace service, through a stand-in with the
// shape of a Node child process, so the harnesses, the Terminal, Run and Test stay as they were.

const ENV = { PATH: '/usr/local/bin:/usr/bin:/bin' };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function record(child: AgentProcess) {
  const events: string[] = [];
  let out = '';
  let err = '';
  child.stdout.on('data', (d: Buffer) => (out += d.toString()));
  child.stderr.on('data', (d: Buffer) => (err += d.toString()));
  for (const name of ['spawn', 'exit', 'close', 'error'])
    child.on(name, (...args: unknown[]) =>
      events.push(
        `${name}${args.length ? ` ${args.map((a) => (a instanceof Error ? (a as NodeJS.ErrnoException).code : String(a))).join(' ')}` : ''}`,
      ),
    );
  const closed = new Promise<void>((resolve) => child.once('close', () => resolve()));
  return { events, closed, out: () => out, err: () => err };
}

function groupAlive(pgid: number): boolean {
  return execFileSync('ps', ['-eo', 'pgid=,stat='], { encoding: 'utf8' })
    .split('\n')
    .some((line) => {
      const [g, stat] = line.trim().split(/\s+/);
      return Number(g) === pgid && !stat?.startsWith('Z');
    });
}

describe('programs run in the workspace service', () => {
  let tmp: string;
  let local: LocalWorkspace;

  before(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-child-'));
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

  it('output, then exit, then close, in Node order; the pid is known from spawn on', async () => {
    const child = launchAgentProgram('sh', ['-c', 'echo out; echo err >&2; exit 3'], {
      cwd: tmp,
      env: ENV,
    });
    assert.equal(child.pid, undefined);
    let pidAtSpawn: number | undefined;
    child.once('spawn', () => (pidAtSpawn = child.pid));
    const r = record(child);
    await r.closed;
    assert.deepEqual(r.events, ['spawn', 'exit 3 null', 'close 3 null']);
    assert.ok(pidAtSpawn && pidAtSpawn > 0);
    assert.equal(r.out(), 'out\n');
    assert.equal(r.err(), 'err\n');
    assert.equal(child.exitCode, 3);
    assert.equal((await local.client.programs()).length, 0, 'the service forgot it');
  });

  it('input reaches the program, written before and after it started', async () => {
    const child = launchAgentProgram('cat', [], { cwd: tmp, env: ENV });
    const r = record(child);
    child.stdin.write('early\n');
    await new Promise((resolve) => child.once('spawn', resolve));
    child.stdin.write('late\n');
    child.stdin.end();
    await r.closed;
    assert.equal(r.out(), 'early\nlate\n');
  });

  it('no input: the program reads end-of-file at once', async () => {
    const child = launchAgentProgram('cat', [], {
      cwd: tmp,
      env: ENV,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const r = record(child);
    await r.closed;
    assert.equal(child.exitCode, 0);
  });

  it('gets exactly the environment given, and runs in the folder given', async () => {
    const child = launchAgentProgram('sh', ['-c', 'pwd; env | sort'], {
      cwd: tmp,
      env: { ...ENV, ONLY_THIS: 'yes', DROPPED: undefined },
    });
    const r = record(child);
    await r.closed;
    const [cwd, ...env] = r.out().trim().split('\n');
    assert.equal(fs.realpathSync(cwd!), fs.realpathSync(tmp));
    assert.ok(env.includes('ONLY_THIS=yes'));
    // No Sink setting or secret, and nothing the service adds of its own.
    assert.ok(!env.some((line) => line.startsWith('SINK_')), env.join(','));
  });

  it('a missing program: error ENOENT, then close, as Node says it', async () => {
    const child = launchAgentProgram('no-such-program-anywhere', [], { cwd: tmp, env: ENV });
    const r = record(child);
    await r.closed;
    assert.deepEqual(r.events, ['error ENOENT', 'close -2 null']);
    assert.equal(child.pid, undefined);
  });

  it('kill reaches the whole process group, also when asked before the program started', async () => {
    const marker = path.join(tmp, 'pgid');
    const child = launchAgentProgram('sh', ['-c', `echo $$ > ${marker}; sleep 30 & sleep 30`], {
      cwd: tmp,
      env: ENV,
    });
    const r = record(child);
    while (!fs.existsSync(marker) || !fs.readFileSync(marker, 'utf8').trim()) await sleep(20);
    const pgid = Number(fs.readFileSync(marker, 'utf8'));
    assert.ok(groupAlive(pgid));
    assert.equal(child.kill('SIGTERM'), true);
    await r.closed;
    assert.equal(child.signalCode, 'SIGTERM');
    assert.equal(child.killed, true);
    const until = Date.now() + 3000;
    while (groupAlive(pgid)) {
      assert.ok(Date.now() < until, 'the background sleep went too');
      await sleep(50);
    }
    const early = launchAgentProgram('sleep', ['30'], { cwd: tmp, env: ENV });
    const e = record(early);
    early.kill('SIGKILL');
    await e.closed;
    assert.deepEqual(e.events.slice(-2), ['exit null SIGKILL', 'close null SIGKILL']);
  });

  it("an abort signal stops it and gives Node's AbortError", async () => {
    const stop = new AbortController();
    const child = launchAgentProgram('sleep', ['30'], { cwd: tmp, env: ENV, signal: stop.signal });
    const r = record(child);
    await new Promise((resolve) => child.once('spawn', resolve));
    stop.abort();
    await r.closed;
    assert.ok(r.events.includes('error ABORT_ERR'), r.events.join(','));
    assert.equal(child.signalCode, 'SIGTERM');
  });

  it('a program the service lost (it restarted) counts as ended, with the reason', async () => {
    const child = launchAgentProgram('sleep', ['30'], { cwd: tmp, env: ENV });
    const r = record(child);
    await new Promise((resolve) => child.once('spawn', resolve));
    process.kill(local.pid!, 'SIGKILL');
    await r.closed;
    assert.equal(child.signalCode, 'SIGKILL');
    assert.ok(child.lostReason, 'says why');
    await local.ready(30_000);
    // The next program runs in the restarted service.
    const next = launchAgentProgram('true', [], { cwd: tmp, env: ENV });
    const n = record(next);
    await n.closed;
    assert.equal(next.exitCode, 0);
  });

  it("running to the end: output, and failures shaped like Node's execFile", async () => {
    assert.deepEqual(
      await runAgentProgram('sh', ['-c', 'cat; echo e >&2'], { cwd: tmp, env: ENV, input: 'in' }),
      {
        stdout: 'in',
        stderr: 'e\n',
      },
    );
    await assert.rejects(
      runAgentProgram('sh', ['-c', 'echo why >&2; exit 2'], { cwd: tmp, env: ENV }),
      (err: NodeJS.ErrnoException & { stderr: string; killed: boolean }) => {
        assert.equal(err.code, 2);
        assert.equal(err.stderr, 'why\n');
        assert.equal(err.killed, false);
        return true;
      },
    );
    await assert.rejects(runAgentProgram('no-such-program-anywhere', [], { cwd: tmp, env: ENV }), {
      code: 'ENOENT',
    });
    await assert.rejects(runAgentProgram('sleep', ['30'], { cwd: tmp, env: ENV, timeout: 200 }), {
      killed: true,
    });
    const bytes = await runAgentProgramBytes('printf', ['\\000\\001'], { cwd: tmp, env: ENV });
    assert.deepEqual([...bytes.stdout], [0, 1]);
  });
});

describe('without a workspace service', () => {
  it('a program says plainly that the Workspace is not reachable', async () => {
    setWorkspaceHost({
      client: null as never,
      roots: ['/'],
      problem: 'it would not start',
      ready: () => Promise.reject(new Error('no')),
    });
    const child = launchAgentProgram('true', [], { env: ENV });
    const errors: Error[] = [];
    child.on('error', (err: Error) => errors.push(err));
    await new Promise((resolve) => child.once('close', resolve));
    assert.match(errors[0]!.message, /Workspace not reachable \(it would not start\)/);
    setWorkspaceHost(null);
  });
});
