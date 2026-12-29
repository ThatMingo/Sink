import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket as ServerSocket } from 'ws';
import {
  WORKSPACE_BUILD_HEADER,
  WORKSPACE_PROTOCOL,
  WORKSPACE_MTIME_HEADER,
  WORKSPACE_PROTOCOL_HEADER,
} from '@sink/shared';
import { WorkspaceClient } from '../src/workspace/client.js';
import { WorkspaceCallError } from '../src/workspace/errors.js';
import type { LiveState, ProgramConnection } from '../src/workspace/live.js';
import { LocalWorkspace } from '../src/workspace/local.js';
import { processAlive } from './test-helpers.js';

// M2a (M2-PLAN.md): Sink's side of the workspace service. Against a real service that Sink starts itself, and against
// a fake one that lies, sends too much or the wrong shape (SINK-ARCHITECTURE.md, section 5.7).

const PATH_ENV = { PATH: '/usr/local/bin:/usr/bin:/bin' };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const FAST = { reconnectDelaysMs: [50, 100, 200] };

async function until(test: () => boolean, ms = 5000, what = 'condition'): Promise<void> {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(20);
  }
}

async function rejectsKind(
  promise: Promise<unknown>,
  kind: string,
  message?: RegExp,
): Promise<void> {
  await assert.rejects(promise, (err: unknown) => {
    assert.ok(err instanceof WorkspaceCallError, `not a WorkspaceCallError: ${String(err)}`);
    assert.equal(err.kind, kind, err.message);
    if (message) assert.match(err.message, message);
    return true;
  });
}

/** The live connection's socket, to cut it as a network drop would. */
function cut(conn: ProgramConnection): void {
  (conn as unknown as { ws: { terminate(): void } | null }).ws?.terminate();
}

describe('workspace client against a real service Sink starts itself', () => {
  let tmp: string;
  let projects: string;
  let local: LocalWorkspace;
  let client: WorkspaceClient;
  const logs: string[] = [];

  before(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-wsc-'));
    projects = path.join(tmp, 'projects');
    local = await LocalWorkspace.start({
      roots: [projects, path.join(tmp, 'storage')],
      build: 'test-build',
      onLog: (_level, message) => logs.push(message),
      restartDelaysMs: [100, 200],
    });
    client = local.client;
  });
  after(async () => {
    await local.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('starts it on 127.0.0.1 with the folders asked for, and greets with the same protocol', async () => {
    assert.match(client.url, /^http:\/\/127\.0\.0\.1:\d+$/);
    const hello = await client.hello();
    assert.equal(hello.protocol, WORKSPACE_PROTOCOL);
    assert.equal(hello.build, 'test-build');
    assert.deepEqual(hello.roots, [projects, path.join(tmp, 'storage')]);
    assert.ok(fs.existsSync(path.join(tmp, 'storage')), 'missing folders are made');
    assert.ok(logs.some((l) => l.includes('Workspace service ready')));
  });

  it('files: save, read, read a part, details, list, rename, copy, delete', async () => {
    const file = path.join(projects, 'a', 'hello.txt');
    const written = await client.write(file, 'hello world', { mkdirs: true });
    assert.equal(written.size, 11);
    const whole = await client.readBytes(file, 1024);
    assert.equal(whole.data.toString(), 'hello world');
    const part = await client.read(file, { range: { start: 6 } });
    assert.equal(part.status, 206);
    assert.equal(part.size, 11);
    let text = '';
    for await (const chunk of part.body) text += String(chunk);
    assert.equal(text, 'world');
    const past = await client.read(file, { range: { start: 50 } });
    assert.equal(past.size, 11);
    assert.equal((await client.stat(file)).type, 'file');
    assert.deepEqual(
      (await client.list(path.join(projects, 'a'))).entries.map((e) => e.name),
      ['hello.txt'],
    );
    await client.rename({ from: file, to: path.join(projects, 'a', 'b.txt') });
    await client.copy({ from: path.join(projects, 'a'), to: path.join(projects, 'c') });
    assert.equal(fs.readFileSync(path.join(projects, 'c', 'b.txt'), 'utf8'), 'hello world');
    await client.delete({ path: path.join(projects, 'c'), recursive: true });
    assert.ok(!fs.existsSync(path.join(projects, 'c')));
    await rejectsKind(client.readBytes(path.join(projects, 'a', 'b.txt'), 5), 'too_big');
    await rejectsKind(client.stat(path.join(projects, 'nope')), 'not_found');
    await rejectsKind(client.stat('/etc/passwd'), 'not_allowed');
    assert.ok((await client.du(projects)) >= 0);
    assert.ok((await client.disk(projects)).totalBytes > 0);
  });

  it('runs a program to its end', async () => {
    const result = await client.run({
      command: 'sh',
      args: ['-c', 'cat; echo err >&2; exit 3'],
      cwd: projects,
      env: PATH_ENV,
      stdin: Buffer.from('in').toString('base64'),
    });
    assert.equal(result.exitCode, 3);
    assert.equal(Buffer.from(result.stdout, 'base64').toString(), 'in');
    assert.equal(Buffer.from(result.stderr, 'base64').toString(), 'err\n');
  });

  it('a program: input, output, exit; a cut connection comes back without losing or doubling output', async () => {
    const program = await client.start({
      command: 'sh',
      args: [
        '-c',
        'read line; echo "got $line"; for i in $(seq 1 40); do echo "line $i"; sleep 0.02; done',
      ],
      cwd: projects,
      env: PATH_ENV,
    });
    let out = '';
    const states: LiveState[] = [];
    let exit: number | null | undefined;
    const conn = client.connect(program.id, {
      ...FAST,
      onOutput: (_stream, data) => (out += data.toString()),
      onExited: (code) => (exit = code),
      onClosed: () => {},
      onState: (state) => states.push(state),
    });
    await until(() => conn.state === 'open', 5000, 'open');
    conn.write('ping\n');
    await until(() => out.includes('line 5'), 5000, 'line 5');
    cut(conn);
    await until(() => exit !== undefined, 10_000, 'exit');
    assert.equal(exit, 0);
    const expected = ['got ping', ...Array.from({ length: 40 }, (_, i) => `line ${i + 1}`)];
    assert.deepEqual(out.trim().split('\n'), expected);
    assert.ok(states.includes('reconnecting'), `states: ${states.join(',')}`);
    // The connection ends after the program's news, in order (exit, output closed, gone): it may still be open the
    // moment the exit arrives (CI on ARM, 2026-12-20).
    await until(() => conn.state === 'ended', 5000, 'ended');
    assert.equal(conn.error, null);
  });

  it('input typed while reconnecting is sent once it is back, in order', async () => {
    const program = await client.start({ command: 'cat', args: [], cwd: projects, env: PATH_ENV });
    let out = '';
    let exited = false;
    const conn = client.connect(program.id, {
      reconnectDelaysMs: [300],
      onOutput: (_s, data) => (out += data.toString()),
      onExited: () => {},
      onClosed: () => (exited = true),
    });
    await until(() => conn.state === 'open');
    conn.write('one\n');
    await until(() => out === 'one\n');
    cut(conn);
    await until(() => conn.state === 'reconnecting');
    conn.write('two\n');
    conn.write('three\n');
    conn.end();
    await until(() => exited, 5000, 'cat ends after end of input');
    assert.equal(out, 'one\ntwo\nthree\n');
  });

  // Review M2 recheck: a Chat image is written to a harness as one long line. Sent as one message it went over the
  // service's limit for a message (1 MB), which ended the connection (and, with no error listener, the service).
  it('big input (a 5 MB Chat image in one line) reaches the program whole, in pieces the service accepts', async () => {
    const program = await client.start({
      command: 'sh',
      args: ['-c', 'wc -c; echo done'],
      cwd: projects,
      env: PATH_ENV,
    });
    let out = '';
    let exit: number | null | undefined;
    const conn = client.connect(program.id, {
      onOutput: (_s, data) => (out += data.toString()),
      onExited: (code) => (exit = code),
      onClosed: () => {},
    });
    await until(() => conn.state === 'open');
    const big = Buffer.alloc(5 * 1024 * 1024 + 7, 'x');
    conn.write(big);
    conn.write('\n');
    conn.end();
    await until(() => exit !== undefined, 15_000, 'the program ends');
    assert.equal(exit, 0);
    assert.deepEqual(out.trim().split(/\s+/), [String(big.length + 1), 'done']);
  });

  it('watches a folder; after a reconnect it says "something changed"', async () => {
    const dir = path.join(projects, 'watched');
    fs.mkdirSync(dir);
    const seen: string[][] = [];
    const w = client.watch(dir, {
      recursive: true,
      ...FAST,
      onChanges: (names) => seen.push(names),
    });
    await until(() => w.state === 'open');
    fs.writeFileSync(path.join(dir, 'x.txt'), 'x');
    await until(() => seen.flat().includes('x.txt'), 5000, 'x.txt');
    (w as unknown as { ws: { terminate(): void } }).ws.terminate();
    await until(() => seen.some((names) => names.length === 1 && names[0] === ''), 5000, 'unknown');
    w.close();
    let gone = '';
    const g = client.watch(path.join(projects, 'missing'), {
      onChanges: () => {},
      onGone: (m) => (gone = m),
    });
    await until(() => g.state === 'ended');
    assert.equal(g.error?.kind, 'not_found');
    assert.match(gone, /no such file/);
  });

  it('a wrong token and a stopped service answer in plain words', async () => {
    const wrong = new WorkspaceClient({ url: client.url, token: 'x'.repeat(40) });
    await rejectsKind(wrong.hello(), 'bad_token');
    const nowhere = new WorkspaceClient({ url: 'http://127.0.0.1:9', token: 'x'.repeat(40) });
    await rejectsKind(nowhere.hello(), 'workspace_down', /^Workspace not reachable/);
  });

  it('starts the service again when it stops by itself; a program connection to the old one ends', async () => {
    const program = await client.start({
      command: 'sleep',
      args: ['30'],
      cwd: projects,
      env: PATH_ENV,
    });
    const conn = client.connect(program.id, {
      ...FAST,
      onOutput: () => {},
      onExited: () => {},
      onClosed: () => {},
    });
    await until(() => conn.state === 'open');
    const before = client.url;
    process.kill(local.pid!, 'SIGKILL');
    await until(() => local.problem !== null, 5000, 'noticed');
    await local.ready(30_000);
    assert.notEqual(client.url, before, 'a new port');
    assert.equal((await client.hello()).protocol, WORKSPACE_PROTOCOL);
    await until(() => conn.state === 'ended', 10_000, 'connection ended');
    assert.equal(conn.error?.kind, 'not_found');
  });

  // Review M2 recheck: Sink kept the same secret across restarts, and live connections tried the old port again
  // while the service was down. Another program listening there could have learnt a secret that still worked.
  it('a restarted service gets a new secret; while it is down, nothing goes to the old port or with the old secret', async () => {
    const program = await client.start({
      command: 'sleep',
      args: ['30'],
      cwd: projects,
      env: PATH_ENV,
    });
    const conn = client.connect(program.id, {
      reconnectDelaysMs: [20],
      onOutput: () => {},
      onExited: () => {},
      onClosed: () => {},
    });
    await until(() => conn.state === 'open');
    const oldUrl = client.url;
    const oldSecret = client.headers().authorization;
    const oldPort = Number(new URL(oldUrl).port);
    process.kill(local.pid!, 'SIGKILL');
    await until(() => local.problem !== null, 5000, 'noticed');
    // Something else takes the old port at once and notes every request that reaches it.
    const seen: string[] = [];
    const impostor = http.createServer((req, res) => {
      seen.push(String(req.headers.authorization));
      res.writeHead(503).end();
    });
    impostor.on('upgrade', (req, socket) => {
      seen.push(String(req.headers.authorization));
      socket.destroy();
    });
    await new Promise<void>((resolve, reject) => {
      impostor.once('error', reject);
      impostor.listen(oldPort, '127.0.0.1', () => resolve());
    });
    try {
      assert.notEqual(client.url, oldUrl, 'calls no longer go to the old port');
      await client.hello({ timeoutMs: 500 }).catch(() => undefined);
      await sleep(300); // The live connection tries again meanwhile.
      await local.ready(30_000);
      assert.deepEqual(seen, [], 'nothing reached the old port');
      assert.notEqual(client.headers().authorization, oldSecret, 'a new secret');
      assert.equal((await client.hello()).protocol, WORKSPACE_PROTOCOL);
    } finally {
      conn.close();
      await new Promise<void>((resolve) => impostor.close(() => resolve()));
    }
  });
});

describe('the self-started service goes when Sink goes', () => {
  it('stops itself (and its programs) when the Sink that started it is killed', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-wsp-'));
    const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'workspace-parent.ts');
    const parent = spawn(process.execPath, ['--import', 'tsx', script, tmp], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let out = '';
    parent.stdout.on('data', (d: Buffer) => (out += d.toString()));
    const pids: number[] = [];
    try {
      await until(() => /pids \d+ \d+/.test(out), 30_000, 'parent ready');
      const [, servicePid, programPid] = /pids (\d+) (\d+)/.exec(out)!.map(Number);
      pids.push(servicePid!, programPid!);
      assert.ok(processAlive(servicePid!), 'service running');
      assert.ok(processAlive(programPid!), 'program running');
      parent.kill('SIGKILL');
      await until(
        () => !processAlive(servicePid!) && !processAlive(programPid!),
        15_000,
        'service and program gone',
      );
    } finally {
      // A failed check never leaves the stand-in, the service or its program running (review M2, finding 10).
      parent.kill('SIGKILL');
      for (const pid of pids.filter(processAlive)) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // gone meanwhile
        }
      }
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

// ---- A fake service that lies -----------------------------------------------------------------------------------

describe('workspace client against a lying service', () => {
  let server: http.Server;
  let wss: WebSocketServer;
  let url: string;
  let handler: (req: http.IncomingMessage, res: http.ServerResponse) => void;
  let onSocket: (ws: ServerSocket, req: http.IncomingMessage) => void;
  let onUpgrade:
    ((req: http.IncomingMessage, socket: import('node:stream').Duplex) => boolean) | null;
  const TOKEN = 't'.repeat(40);
  const good = { [WORKSPACE_PROTOCOL_HEADER]: String(WORKSPACE_PROTOCOL) };
  const sendJson = (res: http.ServerResponse, body: unknown, status = 200) => {
    res.writeHead(status, { ...good, 'content-type': 'application/json' });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };

  before(async () => {
    server = http.createServer((req, res) => handler(req, res));
    wss = new WebSocketServer({ noServer: true });
    server.on('upgrade', (req, socket, head) => {
      if (onUpgrade?.(req, socket)) return;
      wss.handleUpgrade(req, socket, head, (ws) => onSocket(ws, req));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => {
    for (const ws of wss.clients) ws.terminate();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const client = () => new WorkspaceClient({ url, token: TOKEN }, { timeoutMs: 1000 });

  it('another protocol, or none, is a version mismatch in plain words', async () => {
    handler = (_req, res) => {
      res.writeHead(200, { [WORKSPACE_PROTOCOL_HEADER]: '7', [WORKSPACE_BUILD_HEADER]: 'abc' });
      res.end('{}');
    };
    await rejectsKind(
      client().hello(),
      'version_mismatch',
      new RegExp(
        `speaks protocol 7 \\(build abc\\); this Sink needs protocol ${WORKSPACE_PROTOCOL}\\. Update both images`,
      ),
    );
    handler = (_req, res) => res.end('<html>not a workspace</html>');
    await rejectsKind(client().hello(), 'version_mismatch', /unknown version/);
  });

  it('where paths lead: one full path or nothing for each path asked, or the answer is refused', async () => {
    handler = (_req, res) => sendJson(res, { real: ['/a'] });
    await rejectsKind(client().realpaths(['/x', '/y']), 'failed', /not one for each/);
    handler = (_req, res) => sendJson(res, { real: ['relative/a'] });
    await rejectsKind(client().realpaths(['/x']), 'failed', /not a full path/);
    handler = (_req, res) => sendJson(res, { real: [42] });
    await rejectsKind(client().realpaths(['/x']), 'failed');
    handler = (_req, res) => sendJson(res, { real: ['/a', null] });
    assert.deepEqual(await client().realpaths(['/x', '/y']), ['/a', null]);
  });

  it('answers of the wrong shape are refused, with nothing passed through', async () => {
    handler = (_req, res) => sendJson(res, { type: 'weird', size: 1, mtimeMs: 1, mode: 1 });
    await rejectsKind(client().stat('/x'), 'failed', /can't read/);
    handler = (_req, res) =>
      sendJson(res, { entries: [{ name: '../../etc', type: 'file', size: 1, mtimeMs: 1 }] });
    await rejectsKind(client().list('/x'), 'failed', /not a file name/);
    handler = (_req, res) =>
      sendJson(res, { entries: [{ name: 'a', type: 'file', size: -1, mtimeMs: 1 }] });
    await rejectsKind(client().list('/x'), 'failed');
    handler = (_req, res) => sendJson(res, '{"entries":[], "x": ');
    await rejectsKind(client().list('/x'), 'failed', /not JSON/);
    handler = (_req, res) =>
      sendJson(
        res,
        '{"type":"file","size":1,"mtimeMs":1,"mode":420,"__proto__":{"admin":true},"extra":"<script>"}',
      );
    const stat = await client().stat('/x');
    assert.deepEqual(Object.keys(stat), ['type', 'size', 'mtimeMs', 'mode']);
    assert.equal((stat as unknown as { admin?: boolean }).admin, undefined);
  });

  it('too big answers are refused while reading, with or without a size given', async () => {
    handler = (_req, res) => {
      res.writeHead(200, { ...good, 'content-type': 'application/json' });
      const piece = Buffer.alloc(64 * 1024, 0x20);
      let sent = 0;
      const more = () => {
        while (sent < 4 * 1024 * 1024) {
          sent += piece.length;
          if (!res.write(piece)) return void res.once('drain', more);
        }
        res.end('{}');
      };
      more();
    };
    await rejectsKind(client().hello(), 'too_big');
    handler = (_req, res) => {
      res.writeHead(200, { ...good, 'content-length': String(50 * 1024 * 1024) });
      res.end();
    };
    await rejectsKind(client().hello(), 'too_big');
  });

  it('a slow service is a time-out, not a wait without end', async () => {
    handler = () => {}; // never answers
    const started = Date.now();
    await rejectsKind(client().hello(), 'timed_out', /within 1 s/);
    assert.ok(Date.now() - started < 3000);
    handler = (_req, res) => {
      res.writeHead(200, { ...good, 'content-type': 'application/json' });
      res.write('{"protocol":1,'); // and then nothing more
    };
    await rejectsKind(client().hello(), 'timed_out');
  });

  it("what the service says in a refusal is cleaned and cut, and an unknown kind isn't trusted", async () => {
    handler = (_req, res) =>
      sendJson(
        res,
        { error: { kind: 'not_allowed', message: `bad\u001b[31m\nthing ${'x'.repeat(5000)}` } },
        403,
      );
    await assert.rejects(client().stat('/x'), (err: WorkspaceCallError) => {
      assert.equal(err.kind, 'not_allowed');
      // eslint-disable-next-line no-control-regex -- checking that no control character is left
      assert.ok(!/[\u0000-\u001f]/.test(err.message));
      assert.ok(err.message.length <= 501);
      return true;
    });
    handler = (_req, res) =>
      sendJson(res, { error: { kind: 'root_now', message: 'trust me' } }, 500);
    await rejectsKind(client().stat('/x'), 'failed', /answered 500/);
  });

  it('a file read that gives no change time or more bytes than it said is refused', async () => {
    handler = (_req, res) => {
      res.writeHead(200, { ...good, 'content-length': '3' });
      res.end('abc');
    };
    await rejectsKind(client().read('/x'), 'failed', /change time/);
  });

  // Review M2, finding 7: a save counts what Sink sent and refuses an answer that kept less (or more).
  it('a save the Workspace kept only part of is refused, with or without a declared length', async () => {
    handler = (req, res) => {
      req.resume();
      req.on('end', () => sendJson(res, { size: 3, mtimeMs: 1 }));
    };
    await rejectsKind(client().write('/x', Buffer.from('abcdef')), 'failed', /kept 3 of 6 bytes/);
    await rejectsKind(
      client().write('/x', Readable.from([Buffer.from('abc'), Buffer.from('def')])),
      'failed',
      /kept 3 of 6 bytes/,
    );
    await client().write('/x', Readable.from([Buffer.from('a'), Buffer.from('bc')]));
  });

  // Review M2, finding 3: what a read gives is checked against what was asked, counted here, and timed while it comes.
  it('a read gets the part asked for, counted here, or nothing', async () => {
    const mtime = { [WORKSPACE_MTIME_HEADER]: '1' };
    const drain = async (body: NodeJS.ReadableStream) => {
      const chunks: Buffer[] = [];
      for await (const c of body) chunks.push(c as Buffer);
      return Buffer.concat(chunks);
    };
    // Another part than the one asked for.
    handler = (_req, res) => {
      res.writeHead(206, { ...good, ...mtime, 'content-range': 'bytes 5-10/20' });
      res.end('abcdef');
    };
    await rejectsKind(
      client().read('/x', { range: { start: 0, end: 0 } }),
      'failed',
      /another part/,
    );
    // A longer part than asked for.
    handler = (_req, res) => {
      res.writeHead(206, { ...good, ...mtime, 'content-range': 'bytes 0-5/20' });
      res.end('abcdef');
    };
    await rejectsKind(
      client().read('/x', { range: { start: 0, end: 0 } }),
      'failed',
      /another part/,
    );
    // More bytes than its own word, with no length given.
    handler = (_req, res) => {
      res.writeHead(206, { ...good, ...mtime, 'content-range': 'bytes 0-0/20' });
      res.end('abcdef');
    };
    const one = await client().read('/x', { range: { start: 0, end: 0 } });
    await assert.rejects(drain(one.body), /more bytes than asked/);
    // A whole file cut short, with no length given.
    handler = (_req, res) => {
      res.writeHead(206, { ...good, ...mtime, 'content-range': 'bytes 0-9/20' });
      res.end('abc');
    };
    const short = await client().read('/x', { range: { start: 0, end: 9 } });
    await assert.rejects(drain(short.body), /cut off/);
    // Too big for memory: refused before reading.
    handler = (_req, res) => {
      res.writeHead(200, { ...good, ...mtime, 'content-length': '20' });
      res.end('a'.repeat(20));
    };
    await rejectsKind(client().read('/x', { maxBytes: 10 }), 'too_big');
  });

  it('a read whose bytes stop coming ends with a time-out', async () => {
    handler = (_req, res) => {
      res.writeHead(200, { ...good, [WORKSPACE_MTIME_HEADER]: '1', 'content-length': '10' });
      res.write('abc'); // then nothing more
    };
    const file = await new WorkspaceClient({ url, token: TOKEN }, { timeoutMs: 200 }).read('/x');
    const started = Date.now();
    await assert.rejects(
      (async () => {
        for await (const _ of file.body) void _;
      })(),
      /stopped sending/,
    );
    assert.ok(Date.now() - started < 2000);
  });

  it('a live connection that sends output before its greeting, or bad JSON, is ended, not believed', async () => {
    onUpgrade = null;
    onSocket = (ws) =>
      ws.send(JSON.stringify({ type: 'output', stream: 'stdout', at: 0, data: 'aGk=' }));
    let out = '';
    const a = client().connect('p1', {
      ...FAST,
      onOutput: (_s, d) => (out += d),
      onExited: () => {},
      onClosed: () => {},
    });
    await until(() => a.state === 'ended');
    assert.equal(out, '');
    assert.match(a.error!.message, /no greeting first/);
    onSocket = (ws) => ws.send('{not json');
    const b = client().watch('/x', { ...FAST, onChanges: () => {} });
    await until(() => b.state === 'ended');
    assert.match(b.error!.message, /not JSON/);
  });

  it('a connection that answers pings but never greets is dropped and tried again (review M2, finding 8)', async () => {
    let dials = 0;
    // The ws library answers pings by itself: this service looks alive but never says hello.
    onSocket = () => {
      dials += 1;
    };
    const states: string[] = [];
    const c = client().connect('p9', {
      reconnectDelaysMs: [50],
      pingMs: 50,
      greetingMs: 200,
      onOutput: () => {},
      onExited: () => {},
      onClosed: () => {},
      onState: (state) => states.push(state),
    });
    await until(() => dials >= 2, 5000, 'a second try');
    assert.ok(states.includes('reconnecting'), states.join(','));
    assert.match(c.error?.message ?? '', /never greeted/);
    assert.notEqual(c.state, 'open');
    c.close();
  });

  it('a gap in the output is said as lost, never hidden; old output is not given twice', async () => {
    const program = {
      id: 'p2',
      pid: 1,
      label: '',
      command: 'x',
      args: [],
      cwd: '/',
      startedAt: 1,
      running: true,
      exitCode: null,
      signal: null,
      exitedAt: null,
      closedAt: null,
      gone: false,
      outputEnd: 0,
    };
    onSocket = (ws) => {
      const send = (m: unknown) => ws.send(JSON.stringify(m));
      send({ type: 'hello', protocol: WORKSPACE_PROTOCOL, build: 'x', program });
      send({
        type: 'output',
        stream: 'stdout',
        at: 0,
        data: Buffer.from('abc').toString('base64'),
      });
      send({
        type: 'output',
        stream: 'stdout',
        at: 1,
        data: Buffer.from('bcd').toString('base64'),
      });
      send({ type: 'output', stream: 'stdout', at: 10, data: Buffer.from('k').toString('base64') });
      send({ type: 'exited', exitCode: 0, signal: null });
      send({ type: 'closed' });
    };
    let out = '';
    const lost: Array<[number, number]> = [];
    let done = false;
    const c = client().connect('p2', {
      ...FAST,
      onOutput: (_s, d) => (out += d.toString()),
      onLost: (from, to) => lost.push([from, to]),
      onExited: () => {},
      onClosed: () => (done = true),
    });
    await until(() => done);
    assert.equal(out, 'abcdk');
    assert.deepEqual(lost, [[4, 10]]);
    assert.equal(c.position, 11);
  });

  it('a refused live connection: final kinds end it, a passing trouble retries', async () => {
    let tries = 0;
    onUpgrade = (_req, socket) => {
      tries += 1;
      const body = JSON.stringify(
        tries < 3
          ? { error: { kind: 'failed', message: 'busy' } }
          : { error: { kind: 'version_mismatch', message: 'old', protocol: 9, build: 'b' } },
      );
      socket.end(
        `HTTP/1.1 ${tries < 3 ? 500 : 409} X\r\n${WORKSPACE_PROTOCOL_HEADER}: ${WORKSPACE_PROTOCOL}\r\n` +
          `content-length: ${Buffer.byteLength(body)}\r\nconnection: close\r\n\r\n${body}`,
      );
      return true;
    };
    const states: LiveState[] = [];
    const c = client().connect('p3', {
      ...FAST,
      onOutput: () => {},
      onExited: () => {},
      onClosed: () => {},
      onState: (s) => states.push(s),
    });
    await until(() => c.state === 'ended', 5000);
    assert.equal(tries, 3);
    assert.equal(c.error?.kind, 'version_mismatch');
    assert.match(c.error!.message, /protocol 9 \(build b\)/);
    assert.deepEqual(states, ['reconnecting', 'reconnecting', 'ended']);
    onUpgrade = null;
  });

  it('a connection that stops answering pings is treated as dropped', async () => {
    const program = {
      id: 'p4',
      pid: 1,
      label: '',
      command: 'x',
      args: [],
      cwd: '/',
      startedAt: 1,
      running: true,
      exitCode: null,
      signal: null,
      exitedAt: null,
      closedAt: null,
      gone: false,
      outputEnd: 0,
    };
    let opened = 0;
    onSocket = (ws) => {
      opened += 1;
      ws.send(JSON.stringify({ type: 'hello', protocol: WORKSPACE_PROTOCOL, build: 'x', program }));
      // Stop answering pings, as a half-open connection would.
      (ws as unknown as { _socket: { pause(): void } })._socket.pause();
    };
    const states: LiveState[] = [];
    const c = client().connect('p4', {
      ...FAST,
      pingMs: 100,
      onOutput: () => {},
      onExited: () => {},
      onClosed: () => {},
      onState: (s) => states.push(s),
    });
    await until(() => opened >= 2, 5000, 'reconnected');
    c.close();
    assert.ok(states.includes('reconnecting'));
  });
});
