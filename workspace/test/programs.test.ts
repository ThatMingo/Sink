import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import {
  WORKSPACE_CLOSE_REPLACED,
  WORKSPACE_PROGRAM_MESSAGE_MAX,
  WORKSPACE_PROTOCOL,
  WORKSPACE_PROTOCOL_HEADER,
  WORKSPACE_REPLAY_BYTES,
  type WorkspaceErrorBody,
  type WorkspaceFamilies,
  type WorkspaceProgram,
  type WorkspaceProgramServerMessage,
  type WorkspacePrograms,
  type WorkspaceRunResult,
} from '@sink/shared';
import { TOKEN, cgroupsHere, startService, type Running } from './helpers.js';

// M1 part 2 (SINK-ARCHITECTURE.md, sections 5.1, 5.3 and 5.5): programs that keep running, one live connection each,
// reconnecting without losing output, stopping whole process groups; and running a program to its end.

const PATH_ENV = { PATH: '/usr/local/bin:/usr/bin:/bin' };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Still running: a process that ended but wasn't collected yet (its parent is gone) doesn't count. */
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  try {
    if (process.platform !== 'linux')
      // A Mac has no /proc: ask `ps` (review M2, sixth check: an ended process whose parent keeps its number counted
      // as running there).
      return !/^Z/.test(
        execFileSync('/bin/ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).trim(),
      );
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    return !/^[ZX]/.test(stat.slice(stat.lastIndexOf(')') + 2));
  } catch {
    return false;
  }
};

interface Conn {
  ws: WebSocket;
  messages: WorkspaceProgramServerMessage[];
  /** Waits until a message matches. */
  until(test: (m: WorkspaceProgramServerMessage) => boolean, ms?: number): Promise<void>;
  closed: Promise<{ code: number; reason: string }>;
  output(stream?: 'stdout' | 'stderr'): string;
}

function wsUrl(ws: Running, id: string, from = 0): string {
  return `${ws.base.replace('http', 'ws')}/v1/programs/connect?id=${id}&from=${from}`;
}

function connect(ws: Running, id: string, from = 0): Promise<Conn> {
  const socket = new WebSocket(wsUrl(ws, id, from), {
    headers: {
      authorization: `Bearer ${TOKEN}`,
      [WORKSPACE_PROTOCOL_HEADER]: String(WORKSPACE_PROTOCOL),
    },
  });
  const messages: WorkspaceProgramServerMessage[] = [];
  const waiters: Array<() => void> = [];
  socket.on('message', (raw) => {
    messages.push(JSON.parse(String(raw)) as WorkspaceProgramServerMessage);
    for (const w of waiters.splice(0)) w();
  });
  const closed = new Promise<{ code: number; reason: string }>((resolve) =>
    socket.on('close', (code, reason) => {
      resolve({ code, reason: String(reason) });
      for (const w of waiters.splice(0)) w();
    }),
  );
  return new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.once('open', () =>
      resolve({
        ws: socket,
        messages,
        closed,
        async until(test, ms = 10_000) {
          const deadline = Date.now() + ms;
          while (!messages.some(test)) {
            if (Date.now() > deadline || socket.readyState === socket.CLOSED)
              throw new Error(`Gave up waiting; got ${JSON.stringify(messages.slice(-3))}`);
            await new Promise<void>((r) => {
              waiters.push(r);
              setTimeout(r, 100);
            });
          }
        },
        output(stream) {
          return Buffer.concat(
            messages.flatMap((m) =>
              m.type === 'output' && (!stream || m.stream === stream)
                ? [Buffer.from(m.data, 'base64')]
                : [],
            ),
          ).toString('utf8');
        },
      }),
    );
  });
}

/** The status code of a refused live connection, and its error body. */
function refusedConnect(
  url: string,
  headers: Record<string, string>,
): Promise<{ status: number; kind: string }> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, { headers });
    socket.on('open', () => reject(new Error('it opened')));
    socket.on('error', () => undefined);
    socket.on('unexpected-response', (_req, res) => {
      let text = '';
      res.on('data', (d: Buffer) => (text += d.toString()));
      res.on('end', () =>
        resolve({
          status: res.statusCode ?? 0,
          kind: (JSON.parse(text) as WorkspaceErrorBody).error.kind,
        }),
      );
    });
  });
}

describe('Workspace service: programs', () => {
  let ws: Running;
  before(async () => {
    ws = await startService();
  });
  after(async () => ws.close());

  async function start(
    command: string,
    args: string[],
    extra: Record<string, unknown> = {},
  ): Promise<WorkspaceProgram> {
    const res = await ws.json('/v1/programs', {
      command,
      args,
      cwd: ws.root,
      env: PATH_ENV,
      ...extra,
    });
    assert.equal(res.status, 200, await res.clone().text());
    return (await res.json()) as WorkspaceProgram;
  }

  async function info(id: string): Promise<WorkspaceProgram | undefined> {
    const { programs } = (await (await ws.call('/v1/programs')).json()) as WorkspacePrograms;
    return programs.find((p) => p.id === id);
  }

  it('says which files its user can run, anywhere in the box, links followed', async () => {
    const runnable = path.join(ws.outside, 'tool');
    fs.writeFileSync(runnable, '#!/bin/sh\n');
    fs.chmodSync(runnable, 0o755);
    const plain = path.join(ws.root, 'plain.sh');
    fs.writeFileSync(plain, '#!/bin/sh\n');
    fs.chmodSync(plain, 0o644);
    const linkToRunnable = path.join(ws.root, 'link-to-tool');
    fs.symlinkSync(runnable, linkToRunnable);
    // A link is "runnable" only by what it leads to: its own bits are always 777.
    const linkToPlain = path.join(ws.root, 'link-to-plain');
    fs.symlinkSync(plain, linkToPlain);
    const res = await ws.json('/v1/programs/runnable', {
      paths: [
        '/bin/sh',
        runnable,
        plain,
        linkToRunnable,
        linkToPlain,
        ws.root,
        path.join(ws.root, 'missing'),
      ],
    });
    assert.equal(res.status, 200);
    assert.deepEqual(((await res.json()) as { runnable: boolean[] }).runnable, [
      true,
      true,
      false,
      true,
      false,
      false,
      false,
    ]);
    const relative = await ws.json('/v1/programs/runnable', { paths: ['bin/sh'] });
    assert.equal(relative.status, 400);
  });

  it('starts a program and sends hello, its output, then its end', async () => {
    const program = await start('sh', ['-c', 'echo hi; echo oops >&2; exit 3'], {
      label: 'term-1',
    });
    assert.ok(program.pid > 0);
    assert.equal(program.label, 'term-1');
    const conn = await connect(ws, program.id);
    await conn.until((m) => m.type === 'closed');
    const hello = conn.messages[0]!;
    assert.equal(hello.type, 'hello');
    assert.equal(hello.type === 'hello' && hello.protocol, WORKSPACE_PROTOCOL);
    assert.equal(hello.type === 'hello' && hello.build, 'test-build');
    assert.equal(conn.output('stdout'), 'hi\n');
    assert.equal(conn.output('stderr'), 'oops\n');
    assert.deepEqual(
      conn.messages.find((m) => m.type === 'exited'),
      { type: 'exited', exitCode: 3, signal: null },
    );
    const after = await info(program.id);
    assert.equal(after?.running, false);
    assert.equal(after?.exitCode, 3);
    assert.equal(after?.outputEnd, 8);
    conn.ws.close();
  });

  it('passes input to the program, and the end of input', async () => {
    const program = await start('cat', []);
    const conn = await connect(ws, program.id);
    conn.ws.send(JSON.stringify({ type: 'stdin', data: Buffer.from('abc\n').toString('base64') }));
    await conn.until((m) => m.type === 'output');
    assert.equal(conn.output(), 'abc\n');
    conn.ws.send(JSON.stringify({ type: 'stdin_end' }));
    await conn.until((m) => m.type === 'closed');
    assert.deepEqual(
      conn.messages.find((m) => m.type === 'exited'),
      { type: 'exited', exitCode: 0, signal: null },
    );
    conn.ws.close();
  });

  it('gives the program exactly the environment Core sent, nothing of its own', async () => {
    process.env.SINK_WORKSPACE_TOKEN = TOKEN;
    try {
      const program = await start('/usr/bin/env', [], { env: { ONLY: 'this' } });
      const conn = await connect(ws, program.id);
      await conn.until((m) => m.type === 'closed');
      assert.equal(conn.output(), `ONLY=this\n`);
      conn.ws.close();
    } finally {
      delete process.env.SINK_WORKSPACE_TOKEN;
    }
  });

  it('loses nothing when the live connection is cut mid-output and comes back', async () => {
    const program = await start('sh', [
      '-c',
      'i=1; while [ $i -le 3000 ]; do echo "line $i"; [ $((i % 300)) -eq 0 ] && sleep 0.1; i=$((i+1)); done',
    ]);
    const first = await connect(ws, program.id);
    await first.until((m) => m.type === 'output');
    // Cut it hard, as a dropped network would, while the program keeps writing.
    first.ws.terminate();
    const got = first.output();
    const lastByte = first.messages.reduce(
      (end, m) =>
        m.type === 'output' ? Math.max(end, m.at + Buffer.from(m.data, 'base64').length) : end,
      0,
    );
    assert.equal(
      Buffer.byteLength(got),
      lastByte,
      'the first connection saw every byte up to its last',
    );
    await sleep(100);
    assert.equal(
      (await info(program.id))?.running,
      true,
      'the cut came while it was still writing',
    );
    const second = await connect(ws, program.id, lastByte);
    await second.until((m) => m.type === 'closed');
    assert.equal(
      second.messages.some((m) => m.type === 'lost'),
      false,
    );
    const all = got + second.output();
    const expected = Array.from({ length: 3000 }, (_, i) => `line ${i + 1}\n`).join('');
    assert.equal(all, expected);
    second.ws.close();
  });

  it('says which output is lost when more than 4 MB came while nobody listened', async () => {
    const total = WORKSPACE_REPLAY_BYTES + 1_000_000;
    const program = await start('sh', ['-c', `head -c ${total} /dev/zero | tr '\\0' 'a'`]);
    for (let i = 0; i < 100 && (await info(program.id))?.running; i++) await sleep(50);
    const conn = await connect(ws, program.id, 0);
    await conn.until((m) => m.type === 'closed');
    const lost = conn.messages.find((m) => m.type === 'lost');
    assert.deepEqual(lost, { type: 'lost', from: 0, to: total - WORKSPACE_REPLAY_BYTES });
    assert.equal(Buffer.byteLength(conn.output()), WORKSPACE_REPLAY_BYTES);
    conn.ws.close();
  });

  it('lets a new connection take over from an old one', async () => {
    const program = await start('cat', []);
    const old = await connect(ws, program.id);
    const fresh = await connect(ws, program.id);
    const closed = await old.closed;
    assert.equal(closed.code, WORKSPACE_CLOSE_REPLACED);
    fresh.ws.send(JSON.stringify({ type: 'stdin', data: Buffer.from('x').toString('base64') }));
    await fresh.until((m) => m.type === 'output');
    await ws.json('/v1/programs/stop', { id: program.id });
    await fresh.until((m) => m.type === 'closed');
    fresh.ws.close();
  });

  it('stops the whole process group: politely, then by force', async () => {
    // The shell and its two children ignore the polite stop, so only the forced one ends them.
    const program = await start('sh', ['-c', 'trap "" TERM; sleep 1000 & sleep 1000 & wait']);
    await sleep(200);
    // A process of the group that still runs. Finished ones that wait to be collected ("zombies") don't count: in
    // the Workspace box `init` collects them, in this test machine nobody may.
    const groupAlive = () =>
      execFileSync('ps', ['-eo', 'pgid=,stat='], { encoding: 'utf8' })
        .split('\n')
        .some((line) => {
          const [pgid, stat] = line.trim().split(/\s+/);
          return Number(pgid) === program.pid && !stat?.startsWith('Z');
        });
    assert.equal(groupAlive(), true);
    const conn = await connect(ws, program.id);
    const t0 = Date.now();
    assert.equal(
      (await ws.json('/v1/programs/stop', { id: program.id, graceMs: 300 })).status,
      200,
    );
    await conn.until((m) => m.type === 'closed');
    assert.ok(Date.now() - t0 >= 250, 'waited for the polite stop first');
    assert.equal(
      (conn.messages.find((m) => m.type === 'exited') as { signal: string }).signal,
      'SIGKILL',
    );
    await sleep(100);
    assert.equal(groupAlive(), false, 'no process of the group is left');
    conn.ws.close();
  });

  it('sends a signal to the group', async () => {
    const program = await start('sleep', ['1000']);
    const conn = await connect(ws, program.id);
    assert.equal(
      (await ws.json('/v1/programs/signal', { id: program.id, signal: 'SIGINT' })).status,
      200,
    );
    await conn.until((m) => m.type === 'closed');
    assert.deepEqual(
      conn.messages.find((m) => m.type === 'exited'),
      { type: 'exited', exitCode: null, signal: 'SIGINT' },
    );
    assert.equal(
      (await ws.json('/v1/programs/signal', { id: program.id, signal: 'SIGSTOPX' })).status,
      400,
    );
    conn.ws.close();
  });

  it('forgets an ended program when asked, never a running one', async () => {
    const running = await start('sleep', ['1000']);
    assert.equal((await ws.json('/v1/programs/forget', { id: running.id })).status, 400);
    await ws.json('/v1/programs/stop', { id: running.id, graceMs: 100 });
    for (let i = 0; i < 40 && (await info(running.id))?.running; i++) await sleep(50);
    assert.equal((await ws.json('/v1/programs/forget', { id: running.id })).status, 200);
    assert.equal(await info(running.id), undefined);
    assert.equal((await ws.json('/v1/programs/stop', { id: running.id })).status, 404);
  });

  it('refuses wrong starts', async () => {
    const base = { command: 'true', args: [], cwd: ws.root, env: PATH_ENV };
    const cases: Array<[Record<string, unknown>, number]> = [
      [{ ...base, cwd: ws.outside }, 403],
      [{ ...base, cwd: path.join(ws.root, 'missing') }, 404],
      [{ ...base, command: 'no-such-program-here' }, 404],
      [{ ...base, env: { A: 1 } }, 400],
      [{ ...base, env: { 'A=B': 'x' } }, 400],
      [{ ...base, args: 'not a list' }, 400],
      [{ ...base, label: 'x'.repeat(201) }, 400],
    ];
    fs.writeFileSync(path.join(ws.root, 'a-file'), '');
    cases.push([{ ...base, cwd: path.join(ws.root, 'a-file') }, 400]);
    for (const [body, status] of cases) {
      const res = await ws.json('/v1/programs', body);
      assert.equal(res.status, status, JSON.stringify(body).slice(0, 120));
    }
  });

  it('refuses a live connection without the token, with another protocol, or to a wrong place', async () => {
    const program = await start('true', []);
    const good = {
      authorization: `Bearer ${TOKEN}`,
      [WORKSPACE_PROTOCOL_HEADER]: String(WORKSPACE_PROTOCOL),
    };
    assert.deepEqual(
      await refusedConnect(wsUrl(ws, program.id), { ...good, authorization: 'Bearer nope' }),
      {
        status: 401,
        kind: 'bad_token',
      },
    );
    assert.deepEqual(
      await refusedConnect(wsUrl(ws, program.id), {
        ...good,
        [WORKSPACE_PROTOCOL_HEADER]: String(WORKSPACE_PROTOCOL + 1),
      }),
      {
        status: 409,
        kind: 'version_mismatch',
      },
    );
    assert.deepEqual(await refusedConnect(wsUrl(ws, 'nope'), good), {
      status: 404,
      kind: 'not_found',
    });
    assert.deepEqual(await refusedConnect(wsUrl(ws, program.id, 999_999), good), {
      status: 400,
      kind: 'bad_request',
    });
    assert.deepEqual(await refusedConnect(`${ws.base.replace('http', 'ws')}/v1/elsewhere`, good), {
      status: 404,
      kind: 'not_found',
    });
  });

  it('closes a live connection that sends something else than JSON messages', async () => {
    const program = await start('cat', []);
    const conn = await connect(ws, program.id);
    conn.ws.send('not json');
    assert.equal((await conn.closed).code, 1003);
    await ws.json('/v1/programs/stop', { id: program.id, graceMs: 100 });
  });

  // Review M2 recheck: a message over the limit ended the whole service (no error listener), and every program
  // with it. Now it ends that one connection; the service and its other programs carry on.
  it('a message over the size limit ends only that connection, never the service', async () => {
    const program = await start('cat', []);
    const other = await start('cat', []);
    // Review M2, third check: on the owner's Mac this close came as an abrupt end (1006), 4 runs of 4. So: many
    // times, with messages up to 32 times the limit, so the sender is often still sending when it is refused.
    for (let round = 0; round < 20; round++) {
      const conn = await connect(ws, program.id);
      const big = Buffer.alloc(
        WORKSPACE_PROGRAM_MESSAGE_MAX * [1, 2, 8, 32][round % 4]!,
        'x',
      ).toString('base64');
      // The service must close properly, never cut the connection: a Mac drops what already arrived (the "too big"
      // close) when the other side cuts it, so there the close showed up as an abrupt end (1006).
      const socket = (conn.ws as unknown as { _socket: import('node:net').Socket })._socket;
      const cut: string[] = [];
      socket.on('error', (err: NodeJS.ErrnoException) => cut.push(err.code ?? err.message));
      conn.ws.send(JSON.stringify({ type: 'stdin', data: big }));
      assert.equal((await conn.closed).code, 1009, `round ${round}: closed as too big`);
      await new Promise((resolve) =>
        socket.destroyed ? resolve(null) : socket.once('close', resolve),
      );
      assert.deepEqual(cut, [], `round ${round}: the service closed the connection properly`);
    }
    assert.equal((await info(program.id))?.running, true, 'its program still runs');
    const second = await connect(ws, other.id);
    second.ws.send(JSON.stringify({ type: 'stdin', data: Buffer.from('ok\n').toString('base64') }));
    await second.until((m) => m.type === 'output');
    assert.equal(second.output(), 'ok\n');
    second.ws.close();
    for (const id of [program.id, other.id])
      await ws.json('/v1/programs/stop', { id, graceMs: 100 });
  });
});

describe('Workspace service: ended programs and shutting down', () => {
  it('forgets an ended program by itself after a while', async () => {
    const ws = await startService({ keepEndedMs: 200 });
    try {
      const res = await ws.json('/v1/programs', {
        command: 'true',
        args: [],
        cwd: ws.root,
        env: PATH_ENV,
      });
      const program = (await res.json()) as WorkspaceProgram;
      await sleep(600);
      const { programs } = (await (await ws.call('/v1/programs')).json()) as WorkspacePrograms;
      assert.equal(
        programs.some((p) => p.id === program.id),
        false,
      );
    } finally {
      await ws.close();
    }
  });

  it('stops every program when the service stops', async () => {
    const ws = await startService();
    const res = await ws.json('/v1/programs', {
      command: 'sleep',
      args: ['1000'],
      cwd: ws.root,
      env: PATH_ENV,
    });
    const program = (await res.json()) as WorkspaceProgram;
    await ws.close();
    await sleep(100);
    const left = execFileSync('ps', ['-eo', 'pgid=,stat='], { encoding: 'utf8' })
      .split('\n')
      .filter((line) => {
        const [pgid, stat] = line.trim().split(/\s+/);
        return Number(pgid) === program.pid && !stat?.startsWith('Z');
      });
    assert.deepEqual(left, []);
  });
});

// docs/WORK/STOPPING-PROGRAMS.md. Everything a program starts is kept with it, whatever it does to get away: start a
// new session or process group, end its parent at once, clear its environment, keep starting new processes. Stop and
// a shutdown end all of it and answer only once it ended. This needs control groups (the Docker image); where this
// machine has none these tests are skipped. GitHub's Checks run them in a container that has them.
describe('Workspace service: everything a program starts is stopped with it', () => {
  const contained = {
    skip: !cgroupsHere && 'needs control groups (Linux, a group this user may change)',
  };
  const gone = async (pids: number[], ms = 3000) => {
    for (const until = Date.now() + ms; Date.now() < until; await sleep(20))
      if (pids.every((pid) => !alive(pid))) return true;
    return pids.every((pid) => !alive(pid));
  };
  const startSh = async (ws: Running, script: string) => {
    const res = await ws.json('/v1/programs', {
      command: 'sh',
      args: ['-c', script],
      cwd: ws.root,
      env: PATH_ENV,
    });
    assert.equal(res.status, 200, await res.clone().text());
    return (await res.json()) as WorkspaceProgram;
  };
  /** Waits for a file the program writes the numbers of its helpers into, one per line, and gives them. */
  const pidsIn = async (file: string, count: number): Promise<number[]> => {
    for (const until = Date.now() + 5000; Date.now() < until; await sleep(20)) {
      const pids = fs.existsSync(file)
        ? fs.readFileSync(file, 'utf8').split(/\s+/).filter(Boolean).map(Number)
        : [];
      if (pids.length >= count) return pids;
    }
    throw new Error(`no ${count} numbers in ${file}`);
  };
  const families = async (ws: Running) =>
    ((await (await ws.call('/v1/programs/families')).json()) as WorkspaceFamilies).families;
  /**
   * Helpers that each get away in a different way: one starts a new session (it leaves the process group), one is
   * started by a parent that ends at once (it has no parent left to be found by), one has an empty environment, one
   * keeps starting new processes. Each writes its number into `file`.
   */
  const runaways = (file: string) =>
    [
      `setsid sh -c 'echo $$ >> ${file}; exec sleep 1000' >/dev/null 2>&1 &`,
      `sh -c "setsid sh -c 'echo \\$\\$ >> ${file}; exec sleep 1000' >/dev/null 2>&1 &" &`,
      `env -i /bin/sh -c 'echo $$ >> ${file}; exec /bin/sleep 1000' >/dev/null 2>&1 &`,
      `setsid sh -c 'echo $$ >> ${file}; while :; do sleep 1000 & sleep 0.01; done' >/dev/null 2>&1 &`,
    ].join(' ');

  it(
    'Stop ends everything the program started, also what got away, and only then answers',
    contained,
    async () => {
      const ws = await startService();
      try {
        const file = path.join(ws.root, 'runaways');
        const program = await startSh(ws, `trap "" TERM; ${runaways(file)} sleep 1000`);
        const pids = await pidsIn(file, 4);
        assert.ok(pids.every(alive));
        // They are all listed as the program's.
        const listed = (await families(ws)).find((f) => f.id === program.id)!;
        for (const pid of pids)
          assert.ok(
            listed.processes.some((p) => p.pid === pid),
            `${pid} listed`,
          );
        const res = await ws.json('/v1/programs/stop', { id: program.id, graceMs: 200 });
        assert.equal(res.status, 200, await res.clone().text());
        // Answered after the end: nothing of it runs at that moment (not "soon").
        assert.equal(
          await gone([program.pid, ...pids], 0),
          true,
          'everything ended before Stop answered',
        );
        assert.equal(fs.existsSync(path.join(ws.cgroup!, `p-${program.id}`, 'cgroup.procs')), true);
      } finally {
        await ws.close();
      }
    },
  );

  it(
    'a program that ended at once leaves nothing behind once stopped, also after Core forgot it',
    contained,
    async () => {
      const ws = await startService();
      try {
        const file = path.join(ws.root, 'left-behind');
        const program = await startSh(ws, runaways(file));
        const pids = await pidsIn(file, 4);
        const conn = await connect(ws, program.id);
        await conn.until((m) => m.type === 'closed');
        conn.ws.close();
        assert.ok(pids.every(alive), 'its helpers outlived it');
        assert.equal((await ws.json('/v1/programs/forget', { id: program.id })).status, 200);
        const family = (await families(ws)).find((f) => f.id === program.id);
        assert.equal(family?.known, false, 'still kept, though Core forgot it');
        const res = await ws.json('/v1/programs/stop-process', { id: program.id, graceMs: 100 });
        assert.equal(res.status, 200, await res.clone().text());
        assert.equal(await gone(pids, 0), true);
      } finally {
        await ws.close();
      }
    },
  );

  it(
    'a shutdown ends what every program and every run to its end started, and says it is clean',
    contained,
    async () => {
      const ws = await startService({ keepCgroup: true });
      const all: number[] = [];
      try {
        const a = path.join(ws.root, 'a');
        const b = path.join(ws.root, 'b');
        await startSh(ws, `${runaways(a)} sleep 1000`);
        const run = await ws.json('/v1/run', {
          command: 'sh',
          args: ['-c', runaways(b)],
          cwd: ws.root,
          env: PATH_ENV,
        });
        assert.equal(run.status, 200);
        all.push(...(await pidsIn(a, 4)), ...(await pidsIn(b, 4)));
        const left = await ws.service.shutdown(200);
        assert.deepEqual(left, []);
        assert.equal(await gone(all, 0), true);
        // Nothing is left of the programs' control groups either.
        assert.deepEqual(
          fs.readdirSync(ws.cgroup!).filter((name) => name.startsWith('p-')),
          [],
        );
      } finally {
        for (const pid of all) if (alive(pid)) process.kill(pid, 'SIGKILL');
        await ws.close();
      }
    },
  );

  it(
    'a run to its end that times out, or that Core gives up on, ends everything it started',
    contained,
    async () => {
      const ws = await startService();
      try {
        const file = path.join(ws.root, 'timed-out');
        const res = await ws.json('/v1/run', {
          command: 'sh',
          args: ['-c', `${runaways(file)} sleep 1000`],
          cwd: ws.root,
          env: PATH_ENV,
          timeoutMs: 500,
        });
        const result = (await res.json()) as WorkspaceRunResult;
        assert.equal(result.timedOut, true);
        assert.equal(await gone(await pidsIn(file, 4)), true);

        const cut = path.join(ws.root, 'cut');
        const controller = new AbortController();
        const call = ws
          .call('/v1/run', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              command: 'sh',
              args: ['-c', `${runaways(cut)} sleep 1000`],
              cwd: ws.root,
              env: PATH_ENV,
            }),
            signal: controller.signal,
          })
          .catch(() => undefined);
        const pids = await pidsIn(cut, 4);
        controller.abort();
        await call;
        assert.equal(await gone(pids), true);
      } finally {
        await ws.close();
      }
    },
  );

  it(
    'a program that keeps starting new processes as fast as it can is still stopped at once',
    contained,
    async () => {
      const ws = await startService();
      try {
        const program = await startSh(ws, 'trap "" TERM; while :; do (sleep 1000 &) ; done');
        // Waits for the many processes instead of a fixed time, which a busy machine may not fill.
        let before = 0;
        for (const until = Date.now() + 8000; before <= 10 && Date.now() < until; await sleep(50))
          before = (await families(ws)).find((f) => f.id === program.id)?.processes.length ?? 0;
        assert.ok(before > 10, `${before} processes`);
        const t0 = Date.now();
        const res = await ws.json('/v1/programs/stop', { id: program.id, graceMs: 100 });
        assert.equal(res.status, 200, await res.clone().text());
        assert.ok(Date.now() - t0 < 3000, 'no race against new processes');
        assert.equal(
          (await families(ws)).some((f) => f.id === program.id),
          false,
        );
      } finally {
        await ws.close();
      }
    },
  );

  it(
    "one process of a program is stopped only while it is one of the program's",
    contained,
    async () => {
      const ws = await startService();
      try {
        const file = path.join(ws.root, 'one');
        const program = await startSh(ws, `${runaways(file)} sleep 1000`);
        const [first, ...others] = await pidsIn(file, 4);
        const stop = (body: unknown) => ws.json('/v1/programs/stop-process', body);
        assert.equal((await stop({ id: program.id, pid: process.pid })).status, 404);
        assert.equal((await stop({ id: program.id, pid: first, graceMs: 100 })).status, 200);
        assert.equal(alive(first!), false, 'ended before the answer');
        assert.ok(others.every(alive), 'the others run on');
        assert.equal(
          (await stop({ id: program.id, pid: first })).status,
          404,
          'no longer one of them',
        );
      } finally {
        await ws.close();
      }
    },
  );

  it(
    'a program whose control group can not be made is refused, and nothing of it runs',
    contained,
    async () => {
      const ws = await startService();
      try {
        // The group's name is taken: the start can't make it.
        const program = await startSh(ws, 'sleep 1000');
        const taken = path.join(ws.cgroup!, 'blocker');
        fs.mkdirSync(taken);
        const real = fs.mkdirSync;
        fs.mkdirSync = ((p: fs.PathLike, o?: fs.MakeDirectoryOptions) => {
          if (String(p).startsWith(path.join(ws.cgroup!, 'p-')))
            throw Object.assign(new Error('mkdir EACCES'), { code: 'EACCES' });
          return real(p, o);
        }) as typeof fs.mkdirSync;
        let res: Response;
        try {
          res = await ws.json('/v1/programs', {
            command: 'sleep',
            args: ['1001'],
            cwd: ws.root,
            env: PATH_ENV,
          });
        } finally {
          fs.mkdirSync = real;
          fs.rmdirSync(taken);
        }
        assert.equal(res.status, 500);
        assert.match(((await res.json()) as WorkspaceErrorBody).error.message, /control group/);
        const running = execFileSync('ps', ['-eo', 'args='], { encoding: 'utf8' });
        assert.doesNotMatch(running, /^sleep 1001$/m);
        assert.equal(
          (await ws.json('/v1/programs/stop', { id: program.id, graceMs: 100 })).status,
          200,
        );
      } finally {
        await ws.close();
      }
    },
  );

  it(
    'a program that is not there, or may not be run, is refused as before',
    contained,
    async () => {
      const ws = await startService();
      try {
        const missing = await ws.json('/v1/programs', {
          command: 'no-such-program-x',
          args: [],
          cwd: ws.root,
          env: PATH_ENV,
        });
        assert.equal(missing.status, 404);
        const file = path.join(ws.root, 'not-runnable');
        fs.writeFileSync(file, 'echo hi', { mode: 0o644 });
        const refused = await ws.json('/v1/programs', {
          command: file,
          args: [],
          cwd: ws.root,
          env: PATH_ENV,
        });
        assert.equal(refused.status, 403);
        assert.deepEqual(
          fs.readdirSync(ws.cgroup!).filter((n) => n.startsWith('p-')),
          [],
        );
      } finally {
        await ws.close();
      }
    },
  );

  it('the program keeps its name, folder, environment and input', contained, async () => {
    const ws = await startService();
    try {
      const res = await ws.json('/v1/programs', {
        command: 'sh',
        args: ['-c', 'read line; echo "$line|$(pwd -P)|$0"; exec env'],
        cwd: ws.root,
        env: { ...PATH_ENV, ONLY: 'this' },
      });
      const program = (await res.json()) as WorkspaceProgram;
      const conn = await connect(ws, program.id);
      conn.ws.send(
        JSON.stringify({ type: 'stdin', data: Buffer.from('hello\n').toString('base64') }),
      );
      await conn.until((m) => m.type === 'closed');
      const [first] = conn.output().trim().split('\n');
      // Its own name is the full path of the file the name was found as.
      assert.match(first!, new RegExp(`^hello\\|${fs.realpathSync(ws.root)}\\|/.*/sh$`));
      conn.ws.close();
      // Exactly the environment given: the step into the control group adds nothing, and a PWD given stays as given.
      for (const env of [{ ONLY: 'this' }, { ONLY: 'this', PWD: '/given' }]) {
        const started = await ws.json('/v1/programs', {
          command: '/usr/bin/env',
          args: [],
          cwd: ws.root,
          env,
        });
        const id = ((await started.json()) as WorkspaceProgram).id;
        const out = await connect(ws, id);
        await out.until((m) => m.type === 'closed');
        assert.deepEqual(
          out.output().trim().split('\n').sort(),
          Object.entries(env).map(([k, v]) => `${k}=${v}`),
        );
        out.ws.close();
      }
    } finally {
      await ws.close();
    }
  });
});

// On a Mac without Docker there are no control groups: each program is its own process group, and Stop ends the
// group. These run everywhere, with process groups only.
describe('Workspace service: process groups only', () => {
  it('Stop ends the whole group, also what ignores the polite stop, and answers once it ended', async () => {
    const ws = await startService({ containment: 'group' });
    try {
      const res = await ws.json('/v1/programs', {
        command: 'sh',
        args: ['-c', 'trap "" TERM; sleep 1000 & sleep 1000 & echo $!; wait'],
        cwd: ws.root,
        env: PATH_ENV,
      });
      const program = (await res.json()) as WorkspaceProgram;
      const conn = await connect(ws, program.id);
      await conn.until((m) => m.type === 'output');
      const child = Number(conn.output().trim());
      const stop = await ws.json('/v1/programs/stop', { id: program.id, graceMs: 200 });
      assert.equal(stop.status, 200, await stop.clone().text());
      assert.equal(alive(child), false);
      assert.equal(alive(program.pid), false);
      conn.ws.close();
    } finally {
      await ws.close();
    }
  });

  it('a background program still running after its shell ended is stopped at shutdown', async () => {
    const ws = await startService({ containment: 'group' });
    const res = await ws.json('/v1/run', {
      command: 'sh',
      args: ['-c', 'sleep 1000 >/dev/null 2>&1 & echo $!'],
      cwd: ws.root,
      env: PATH_ENV,
    });
    const result = (await res.json()) as WorkspaceRunResult;
    const bg = Number(Buffer.from(result.stdout, 'base64').toString().trim());
    assert.ok(bg > 0 && alive(bg));
    const left = await ws.service.shutdown(2000);
    assert.deepEqual(left, []);
    assert.equal(alive(bg), false);
    await ws.close();
  });

  it('a short command is listed in Running Processes while it runs', async () => {
    const ws = await startService({ containment: 'group' });
    try {
      const marker = path.join(ws.root, 'short-listed');
      const done = ws.json('/v1/run', {
        command: 'sh',
        args: ['-c', `echo $$ > ${marker}; sleep 2`],
        cwd: ws.root,
        env: PATH_ENV,
      });
      let pid = 0;
      for (const until = Date.now() + 5000; !pid && Date.now() < until; await sleep(20))
        pid = Number(fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').trim() : 0);
      const { families } = (await (
        await ws.call('/v1/programs/families')
      ).json()) as WorkspaceFamilies;
      const listed = families.find((f) => f.pid === pid);
      assert.ok(listed, 'listed while it runs');
      assert.equal(listed.running, true);
      assert.equal((await done).status, 200);
    } finally {
      await ws.close();
    }
  });
});

// Review M2 recheck: a start Core gave up on, or one asked for during a shutdown, left a program nobody watched.
describe('Workspace service: no program is left unattended by a start', () => {
  const running = (arg: string) =>
    execFileSync('ps', ['-eo', 'stat=,args='], { encoding: 'utf8' })
      .split('\n')
      .filter((line) => !line.trim().startsWith('Z') && line.includes(`sleep ${arg}`));

  it('a start whose caller already went away is stopped at once', async () => {
    const ws = await startService();
    try {
      const url = new URL(`${ws.base}/v1/programs`);
      for (let round = 0; round < 5; round++) {
        const arg = String(4000 + round);
        const body = JSON.stringify({ command: 'sleep', args: [arg], cwd: ws.root, env: PATH_ENV });
        // The whole request, then the caller hangs up before any answer (as Core does at its time limit).
        await new Promise<void>((resolve) => {
          const req = http.request(url, {
            method: 'POST',
            headers: {
              authorization: `Bearer ${TOKEN}`,
              [WORKSPACE_PROTOCOL_HEADER]: String(WORKSPACE_PROTOCOL),
              'content-type': 'application/json',
              'content-length': Buffer.byteLength(body),
            },
          });
          req.on('error', () => resolve());
          req.on('close', () => resolve());
          req.end(body, () => setImmediate(() => req.destroy()));
        });
        for (let i = 0; i < 100 && running(arg).length > 0; i++) await sleep(20);
        // Give a late start the time it would need, then look again.
        await sleep(200);
        assert.deepEqual(running(arg), [], `round ${round}: nothing left running`);
      }
      const { programs } = (await (await ws.call('/v1/programs')).json()) as WorkspacePrograms;
      assert.equal(programs.filter((p) => p.running).length, 0);
    } finally {
      await ws.close();
    }
  });

  // Review M2, third check: Core takes back a start it gave up waiting for, by the name it gave that start.
  it('a start taken back is stopped if it happened, and refused if it comes later', async () => {
    const ws = await startService();
    try {
      const start = (startId: string, arg: string) =>
        ws.json('/v1/programs', {
          command: 'sleep',
          args: [arg],
          cwd: ws.root,
          env: PATH_ENV,
          startId,
        });
      // Started, its answer lost: taken back, it stops with everything it started and is forgotten.
      const late = 'late-answer-0123456789';
      const res = await start(late, '4101');
      assert.equal(res.status, 200);
      const program = (await res.json()) as WorkspaceProgram;
      assert.equal((await ws.json('/v1/programs/abandon', { startId: late })).status, 200);
      for (let i = 0; i < 100 && running('4101').length > 0; i++) await sleep(20);
      assert.deepEqual(running('4101'), []);
      await sleep(100);
      const { programs } = (await (await ws.call('/v1/programs')).json()) as WorkspacePrograms;
      assert.ok(!programs.some((p) => p.id === program.id), 'forgotten');
      // Taken back before it came: refused when it does, and nothing runs.
      const early = 'early-giveup-0123456789';
      assert.equal((await ws.json('/v1/programs/abandon', { startId: early })).status, 200);
      const refused = await start(early, '4102');
      assert.equal(refused.status, 500);
      assert.deepEqual(running('4102'), []);
      // Another start is not touched; a wrong name is refused.
      const other = await start('another-start-0123456789', '4103');
      assert.equal(other.status, 200);
      assert.equal(running('4103').length, 1);
      assert.equal((await ws.json('/v1/programs/abandon', { startId: 'short' })).status, 400);
      assert.equal((await start('bad name with spaces 123', '4104')).status, 400);
    } finally {
      await ws.close();
    }
  });

  it('refuses to start anything once the shutdown began', async () => {
    const ws = await startService();
    const stopping = ws.service.shutdown(200);
    await assert.rejects(
      async () =>
        ws.service.programs.start({
          command: 'sleep',
          args: ['1000'],
          cwd: ws.root,
          env: PATH_ENV,
        }),
      (err: Error & { kind?: string }) => err.kind === 'workspace_down',
    );
    await assert.rejects(
      async () =>
        ws.service.programs.runToEnd({
          command: 'true',
          args: [],
          cwd: ws.root,
          env: PATH_ENV,
          timeoutMs: 1000,
          maxBytes: 1000,
        }),
      (err: Error & { kind?: string }) => err.kind === 'workspace_down',
    );
    await stopping;
  });
});

// Issue 217: Running Processes lists each process a program started, and stops one of them.
describe('Workspace service: a program family, listed and stopped one process at a time', () => {
  it('lists every process of a family, and stops one only if it is of that family', async () => {
    const ws = await startService();
    try {
      const res = await ws.json('/v1/programs', {
        command: 'sh',
        args: ['-c', 'sleep 1001 & sleep 1002 & wait'],
        cwd: ws.root,
        env: PATH_ENV,
        label: 'two sleeps',
      });
      const program = (await res.json()) as WorkspaceProgram;
      // Waits for what is checked below, both sleeps under their own names: a count alone can include a child that
      // is still a copy of `sh` before it becomes `sleep` (GPT's M3 re-check saw one sleep instead of two).
      const sleepsOf = (f: WorkspaceFamilies['families'][number] | undefined) =>
        f?.processes.filter((p) => /^sleep 100[12]$/.test(p.command)) ?? [];
      let family: WorkspaceFamilies['families'][number] | undefined;
      for (const until = Date.now() + 8000; Date.now() < until; await sleep(20)) {
        const { families } = (await (
          await ws.call('/v1/programs/families')
        ).json()) as WorkspaceFamilies;
        family = families.find((f) => f.id === program.id);
        if (sleepsOf(family).length === 2) break;
      }
      assert.ok(family, 'the program is listed');
      assert.equal(family.label, 'two sleeps');
      assert.equal(family.known, true);
      const sleeps = sleepsOf(family);
      assert.equal(sleeps.length, 2);
      assert.ok(sleeps.every((p) => p.ppid === program.pid));
      const stop = (body: unknown) => ws.json('/v1/programs/stop-process', body);
      // A process that is not of this family (the test itself) is refused.
      assert.equal((await stop({ id: program.id, pid: process.pid })).status, 404);
      assert.equal((await stop({ id: 'nope', pid: sleeps[0]!.pid })).status, 404);
      assert.equal((await stop({ id: program.id, pid: sleeps[0]!.pid, graceMs: 100 })).status, 200);
      for (let i = 0; i < 100 && alive(sleeps[0]!.pid); i++) await sleep(20);
      assert.equal(alive(sleeps[0]!.pid), false, 'that one stopped');
      assert.equal(alive(sleeps[1]!.pid), true, 'the other runs on');
      // No pid: the whole family.
      assert.equal((await stop({ id: program.id, graceMs: 100 })).status, 200);
      for (let i = 0; i < 100 && alive(sleeps[1]!.pid); i++) await sleep(20);
      assert.equal(alive(sleeps[1]!.pid), false);
    } finally {
      await ws.close();
    }
  });
});

// With process groups the system's refusals reach Sink as they are; with control groups the forced stop is the
// kernel's own and no single refusal stops it.
describe('Workspace service: one refused stop never stops the shutdown (review M2, finding 9)', () => {
  const start = async (ws: Running) => {
    const res = await ws.json('/v1/programs', {
      command: 'sleep',
      args: ['1000'],
      cwd: ws.root,
      env: PATH_ENV,
    });
    return (await res.json()) as WorkspaceProgram;
  };
  const groupRuns = (pgid: number) =>
    execFileSync('ps', ['-eo', 'pgid=,stat='], { encoding: 'utf8' })
      .split('\n')
      .some((line) => {
        const [g, stat] = line.trim().split(/\s+/);
        return Number(g) === pgid && !stat?.startsWith('Z');
      });
  /** The system refuses every signal to `refused` (the group and the program), as macOS did in the review. */
  const refusing = (refused: Set<number>) => {
    const real = process.kill.bind(process);
    process.kill = ((pid: number, signal?: string | number) => {
      if (refused.has(Math.abs(pid)))
        throw Object.assign(new Error(`kill EPERM`), { code: 'EPERM', syscall: 'kill' });
      return real(pid, signal);
    }) as typeof process.kill;
    return () => {
      process.kill = real;
    };
  };

  it('stops the others, and names the one still running', async () => {
    const ws = await startService({ containment: 'group' });
    const [first, second, third] = [await start(ws), await start(ws), await start(ws)];
    const restore = refusing(new Set([first.pid]));
    let left;
    try {
      left = await ws.service.shutdown(200);
    } finally {
      restore();
      process.kill(-first.pid, 'SIGKILL');
      fs.rmSync(path.dirname(ws.root), { recursive: true, force: true });
    }
    await sleep(100);
    assert.ok(!groupRuns(second.pid) && !groupRuns(third.pid), 'the others stopped');
    assert.equal(left.length, 1);
    assert.equal(left[0]!.id, first.id);
    assert.equal(left[0]!.pid, first.pid);
    assert.match(left[0]!.problem ?? '', /EPERM/);
  });

  it('when the system refuses only the group, the program itself gets the signal', async () => {
    const ws = await startService({ containment: 'group' });
    const program = await start(ws);
    const real = process.kill.bind(process);
    process.kill = ((pid: number, signal?: string | number) => {
      // A real signal to the group is refused; asking whether the group still exists is not.
      if (pid === -program.pid && signal !== 0)
        throw Object.assign(new Error('kill EPERM'), { code: 'EPERM', syscall: 'kill' });
      return real(pid, signal);
    }) as typeof process.kill;
    let left;
    try {
      left = await ws.service.shutdown(200);
    } finally {
      process.kill = real;
      fs.rmSync(path.dirname(ws.root), { recursive: true, force: true });
    }
    assert.deepEqual(left, []);
  });

  it('a stop request the system refuses is answered with the reason', async () => {
    const ws = await startService({ containment: 'group' });
    const program = await start(ws);
    const restore = refusing(new Set([program.pid]));
    try {
      const res = await ws.json('/v1/programs/stop', { id: program.id, graceMs: 100 });
      assert.equal(res.status >= 400, true);
      const body = (await res.json()) as WorkspaceErrorBody;
      assert.match(body.error.message, /could not be stopped.*EPERM/);
    } finally {
      restore();
      await ws.close();
    }
  });
});

describe('Workspace service: running a program to its end', () => {
  let ws: Running;
  before(async () => {
    ws = await startService();
  });
  after(async () => ws.close());

  const run = async (body: Record<string, unknown>) => {
    const res = await ws.json('/v1/run', { cwd: ws.root, env: PATH_ENV, args: [], ...body });
    assert.equal(res.status, 200, await res.clone().text());
    const result = (await res.json()) as WorkspaceRunResult;
    return {
      ...result,
      out: Buffer.from(result.stdout, 'base64').toString(),
      err: Buffer.from(result.stderr, 'base64').toString(),
    };
  };

  it('gives back the output, the exit code, and takes input', async () => {
    const r = await run({
      command: 'sh',
      args: ['-c', 'cat; echo bad >&2; exit 4'],
      stdin: Buffer.from('in').toString('base64'),
    });
    assert.equal(r.out, 'in');
    assert.equal(r.err, 'bad\n');
    assert.equal(r.exitCode, 4);
    assert.equal(r.timedOut, false);
    assert.equal(r.tooBig, false);
  });

  // A program that ends at once can close its output before the service is told it runs in its control group: its
  // output was listened to only then, and Node had thrown it away (a Git panel showed no remotes, found by GitHub's
  // Checks). Many at the same time make that moment likely.
  it('never loses the output of a program that ends at once', async () => {
    for (let round = 0; round < 10; round++) {
      const results = await Promise.all(
        Array.from({ length: 30 }, (_, i) =>
          run({ command: 'sh', args: ['-c', `echo out${i}; echo err${i} >&2`] }),
        ),
      );
      results.forEach((r, i) => {
        assert.equal(r.out, `out${i}\n`, `round ${round}, run ${i}: output`);
        assert.equal(r.err, `err${i}\n`, `round ${round}, run ${i}: error output`);
        assert.equal(r.exitCode, 0);
      });
    }
  });

  it('runs in the given folder', async () => {
    fs.mkdirSync(path.join(ws.root, 'here'));
    const r = await run({ command: 'pwd', cwd: path.join(ws.root, 'here') });
    assert.equal(fs.realpathSync(r.out.trim()), fs.realpathSync(path.join(ws.root, 'here')));
  });

  it('stops the whole group at the time limit', async () => {
    const t0 = Date.now();
    const r = await run({
      command: 'sh',
      args: ['-c', 'sleep 30 & sleep 30; echo never'],
      timeoutMs: 300,
    });
    assert.ok(Date.now() - t0 < 5000);
    assert.equal(r.timedOut, true);
    assert.equal(r.signal, 'SIGKILL');
    assert.equal(r.out, '');
  });

  it('stops a program that says too much', async () => {
    const r = await run({
      command: 'sh',
      args: ['-c', 'head -c 100000 /dev/zero'],
      maxBytes: 1000,
    });
    assert.equal(r.tooBig, true);
    assert.ok(Buffer.from(r.stdout, 'base64').length <= 1000);
  });

  it('stops the whole group when Core gives up waiting (its request is cut)', async () => {
    const marker = path.join(ws.root, `cut-${Date.now()}`);
    const gone = new AbortController();
    const asked = fetch(`${ws.base}/v1/run`, {
      method: 'POST',
      signal: gone.signal,
      headers: {
        authorization: `Bearer ${TOKEN}`,
        [WORKSPACE_PROTOCOL_HEADER]: String(WORKSPACE_PROTOCOL),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        command: 'sh',
        args: ['-c', `sleep 30 & echo $$ > ${marker}; sleep 30`],
        cwd: ws.root,
        env: PATH_ENV,
      }),
    }).catch(() => 'cut');
    const until = Date.now() + 5000;
    while (!fs.existsSync(marker) || !fs.readFileSync(marker, 'utf8').trim()) {
      assert.ok(Date.now() < until, 'the program started');
      await sleep(20);
    }
    const pgid = fs.readFileSync(marker, 'utf8').trim();
    gone.abort();
    assert.equal(await asked, 'cut');
    const groupAlive = () =>
      execFileSync('ps', ['-eo', 'pgid=,stat='], { encoding: 'utf8' })
        .split('\n')
        .some((line) => {
          const [g, stat] = line.trim().split(/\s+/);
          return g === pgid && !stat?.startsWith('Z');
        });
    const deadline = Date.now() + 5000;
    while (groupAlive()) {
      assert.ok(Date.now() < deadline, 'no process of the group is left');
      await sleep(50);
    }
  });

  it('refuses a wrong request', async () => {
    const bad = async (body: Record<string, unknown>, status: number) => {
      const res = await ws.json('/v1/run', {
        command: 'true',
        args: [],
        cwd: ws.root,
        env: PATH_ENV,
        ...body,
      });
      assert.equal(res.status, status, JSON.stringify(body));
    };
    await bad({ stdin: 'not base64!' }, 400);
    await bad({ timeoutMs: 0 }, 400);
    await bad({ maxBytes: 'lots' }, 400);
    await bad({ command: 'no-such-program-here' }, 404);
    await bad({ cwd: '/' }, 403);
  });
});
