import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { WebSocket } from 'ws';
import {
  WORKSPACE_PROTOCOL,
  WORKSPACE_PROTOCOL_HEADER,
  type WorkspaceProgram,
  type WorkspaceProgramServerMessage,
} from '@sink/shared';
import { TOKEN, cgroupsHere, startService, type Running } from './helpers.js';

// Review M3 (docs/WORK/REVIEW-M3.md), findings 6 and 11: a program's life has more moments than "running" and
// "ended", and a stop is something remembered, not an event that can be missed.
// - Finding 6: the program itself ending, its output closing and the last thing it started ending are three moments.
//   A harness's gateway pass ends at the first; a helper holding the output must not keep the program "running".
// - Finding 11: a run or a start stopped (or given up) while it starts never runs: the program steps into its group
//   and waits for "go", which a stop that came first means it never gets.

const PATH_ENV = { PATH: '/usr/local/bin:/usr/bin:/bin' };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const contained = {
  skip: !cgroupsHere && 'needs control groups (Linux, a group this user may change)',
};

interface Heard {
  messages: WorkspaceProgramServerMessage[];
  /** When each message came, in milliseconds since the connection opened. */
  at: number[];
  until(type: WorkspaceProgramServerMessage['type'], ms?: number): Promise<number>;
  close(): void;
}

function listen(ws: Running, id: string, from = 0): Promise<Heard> {
  const socket = new WebSocket(
    `${ws.base.replace('http', 'ws')}/v1/programs/connect?id=${id}&from=${from}`,
    {
      headers: {
        authorization: `Bearer ${TOKEN}`,
        [WORKSPACE_PROTOCOL_HEADER]: String(WORKSPACE_PROTOCOL),
      },
    },
  );
  const messages: WorkspaceProgramServerMessage[] = [];
  const at: number[] = [];
  const t0 = Date.now();
  socket.on('message', (raw) => {
    messages.push(JSON.parse(String(raw)) as WorkspaceProgramServerMessage);
    at.push(Date.now() - t0);
  });
  return new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.once('open', () =>
      resolve({
        messages,
        at,
        async until(type, ms = 10_000) {
          for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) {
            const i = messages.findIndex((m) => m.type === type);
            if (i >= 0) return at[i]!;
          }
          throw new Error(`no "${type}"; heard ${JSON.stringify(messages.map((m) => m.type))}`);
        },
        close: () => socket.close(),
      }),
    );
  });
}

async function startSh(ws: Running, script: string): Promise<WorkspaceProgram> {
  const res = await ws.json('/v1/programs', {
    command: 'sh',
    args: ['-c', script],
    cwd: ws.root,
    env: PATH_ENV,
  });
  assert.equal(res.status, 200, await res.clone().text());
  return (await res.json()) as WorkspaceProgram;
}

async function info(ws: Running, id: string): Promise<WorkspaceProgram | undefined> {
  const { programs } = (await (await ws.call('/v1/programs')).json()) as {
    programs: WorkspaceProgram[];
  };
  return programs.find((p) => p.id === id);
}

const ends = (heard: Heard) =>
  heard.messages
    .map((m) => m.type)
    .filter((type) => type === 'exited' || type === 'closed' || type === 'gone');

describe("A program's three ends (review M3, finding 6)", () => {
  it('a helper that holds the output: the program ends at once, its output and the rest only with the helper', async () => {
    const ws = await startService();
    try {
      // The shell ends at once; the helper it leaves keeps the output open for a second.
      const program = await startSh(ws, 'sleep 1 & echo started');
      const heard = await listen(ws, program.id);
      const exited = await heard.until('exited', 3000);
      assert.ok(exited < 700, `the program's end came at once (${exited} ms)`);
      const now = await info(ws, program.id);
      assert.equal(now?.running, false, 'the program itself no longer runs');
      assert.equal(now?.exitCode, 0);
      assert.equal(now?.closedAt, null, 'its output is still open');
      assert.equal(now?.gone, false, 'its helper still runs');
      const gone = await heard.until('gone', 5000);
      assert.ok(gone >= 800, `the rest ended with the helper (${gone} ms)`);
      assert.deepEqual(ends(heard), ['exited', 'closed', 'gone'], 'each end once, in order');
      const after = await info(ws, program.id);
      assert.equal(after?.gone, true);
      assert.ok(after?.closedAt);
      heard.close();
    } finally {
      await ws.close();
    }
  });

  it('a helper that let go of the output: the output closes at once, the rest ends with the helper', async () => {
    const ws = await startService();
    try {
      const program = await startSh(ws, 'sleep 1 >/dev/null 2>&1 & echo started');
      const heard = await listen(ws, program.id);
      const closed = await heard.until('closed', 3000);
      assert.ok(closed < 700, `its output closed at once (${closed} ms)`);
      assert.equal((await info(ws, program.id))?.gone, false, 'its helper still runs');
      const gone = await heard.until('gone', 5000);
      assert.ok(gone >= 800, `the rest ended with the helper (${gone} ms)`);
      assert.deepEqual(ends(heard), ['exited', 'closed', 'gone']);
      heard.close();
    } finally {
      await ws.close();
    }
  });

  it('a reconnect hears the ends that already happened, in order, after the output', async () => {
    const ws = await startService();
    try {
      const program = await startSh(ws, 'echo one; exit 4');
      const first = await listen(ws, program.id);
      await first.until('gone');
      first.close();
      const again = await listen(ws, program.id);
      await again.until('gone');
      assert.deepEqual(
        again.messages.map((m) => m.type),
        ['hello', 'output', 'exited', 'closed', 'gone'],
      );
      assert.deepEqual(again.messages[2], { type: 'exited', exitCode: 4, signal: null });
      again.close();
    } finally {
      await ws.close();
    }
  });

  it('Core can forget a program whose helper still runs: the helper stays kept and stoppable', async () => {
    const ws = await startService();
    try {
      const program = await startSh(ws, 'sleep 30 >/dev/null 2>&1 & echo started');
      const heard = await listen(ws, program.id);
      await heard.until('closed');
      heard.close();
      assert.equal((await ws.json('/v1/programs/forget', { id: program.id })).status, 200);
      assert.equal(await info(ws, program.id), undefined, 'no longer Core’s');
      const stop = await ws.json('/v1/programs/stop-process', { id: program.id, graceMs: 100 });
      assert.equal(stop.status, 200, 'still stopped by its id');
    } finally {
      await ws.close();
    }
  });
});

describe('A stop that comes while a program starts is never missed (review M3, finding 11)', () => {
  it('a run stopped while it starts never runs', contained, async () => {
    const ws = await startService();
    try {
      for (let round = 0; round < 10; round++) {
        const marker = path.join(ws.root, `ran-${round}`);
        const gone = new AbortController();
        const run = ws.service.programs.runToEnd({
          command: 'sh',
          args: ['-c', `echo yes > ${marker}`],
          cwd: ws.root,
          env: PATH_ENV,
          timeoutMs: 10_000,
          maxBytes: 1000,
          signal: gone.signal,
        });
        // Core goes away at once, without waiting for the start.
        gone.abort();
        const result = await run;
        assert.notEqual(result.exitCode, 0, `round ${round}: it did not run to its end`);
      }
      await sleep(200);
      const ran = fs.readdirSync(ws.root).filter((name) => name.startsWith('ran-'));
      assert.deepEqual(ran, [], 'no run ran');
    } finally {
      await ws.close();
    }
  });

  // The time limit counts from the start: one that ends while the program starts must still end it (the old stop
  // found its group empty, and the program then ran with no limit at all).
  it(
    'a run whose time limit ends while it starts is still ended, and says it timed out',
    contained,
    async () => {
      const ws = await startService();
      try {
        for (let round = 0; round < 5; round++) {
          const marker = path.join(ws.root, `late-${round}`);
          const t0 = Date.now();
          const result = await ws.service.programs.runToEnd({
            command: 'sh',
            args: ['-c', `sleep 3; echo yes > ${marker}`],
            cwd: ws.root,
            env: PATH_ENV,
            timeoutMs: 1,
            maxBytes: 1000,
          });
          assert.equal(result.timedOut, true, `round ${round}`);
          assert.ok(Date.now() - t0 < 2000, `round ${round}: ended at its limit, not after it ran`);
        }
        await sleep(3500);
        assert.deepEqual(
          fs.readdirSync(ws.root).filter((name) => name.startsWith('late-')),
          [],
          'none ran past its limit',
        );
      } finally {
        await ws.close();
      }
    },
  );

  it('a start Core gives up on while it starts never runs', contained, async () => {
    const ws = await startService();
    try {
      for (let round = 0; round < 10; round++) {
        const marker = path.join(ws.root, `started-${round}`);
        const startId = `give-up-while-starting-${round}-0123`;
        const start = ws.service.programs.start({
          command: 'sh',
          args: ['-c', `echo yes > ${marker}; exec sleep 1000`],
          cwd: ws.root,
          env: PATH_ENV,
          startId,
        });
        ws.service.programs.abandon(startId);
        await assert.rejects(start, /gave up/);
      }
      // And a start whose caller went away (its request was cut) while it starts.
      const waiting = new AbortController();
      const start = ws.service.programs.start(
        {
          command: 'sh',
          args: ['-c', `echo yes > ${path.join(ws.root, 'started-cut')}; exec sleep 1000`],
          cwd: ws.root,
          env: PATH_ENV,
        },
        waiting.signal,
      );
      waiting.abort();
      await assert.rejects(start, /stopped waiting/);
      await sleep(200);
      assert.deepEqual(
        fs.readdirSync(ws.root).filter((name) => name.startsWith('started-')),
        [],
        'none of them ran',
      );
      assert.equal(ws.service.programs.list().length, 0, 'none is kept');
    } finally {
      await ws.close();
    }
  });
});
