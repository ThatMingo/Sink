// "Stopped" is said only once a process has ended for good and holds nothing any more, above all not its port
// (docs/WORK/STOPPING-PROGRAMS.md). Linux shows two signs of an end too early: a program with several threads (Node has
// several) looks ended (`Z`) once its first thread is, and an ending process leaves its control group's list before it
// has closed its files and ports. Both last milliseconds as a rule; these tests hold them open.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { WorkspaceProgram } from '@sink/shared';
import { cgroupsHere, startService, type Running } from './helpers.js';

const linux = process.platform === 'linux';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Python, on one line each: the tests need a program that ends slowly, or in part, exactly when told. */
const PORT = `import ctypes, signal, socket, threading, time
s = socket.socket(); s.bind(("127.0.0.1", 0)); s.listen()
def say(): open("port", "w").write(str(s.getsockname()[1]) + "\\n")
`;
/** Its first thread ends at once; the other one keeps the port open. */
const FIRST_THREAD_ENDS = `${PORT}threading.Thread(target=lambda: (time.sleep(0.2), say(), time.sleep(1000))).start()
ctypes.CDLL(None).pthread_exit(None)
`;
/** Ends half a second after it is told to. */
const ENDS_SLOWLY = `${PORT}signal.signal(signal.SIGTERM, lambda *_: (time.sleep(0.5), exit(0)))
say()
while True: time.sleep(1000)
`;

async function start(
  ws: Running,
  script: string,
): Promise<{ program: WorkspaceProgram; port: number }> {
  const res = await ws.json('/v1/programs', {
    command: 'python3',
    args: ['-c', script],
    cwd: ws.root,
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
  });
  assert.equal(res.status, 200, await res.clone().text());
  const program = (await res.json()) as WorkspaceProgram;
  const file = path.join(ws.root, 'port');
  for (const until = Date.now() + 10_000; Date.now() < until; await sleep(20)) {
    const said = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    if (said.endsWith('\n')) return { program, port: Number(said) };
  }
  throw new Error('the program did not open its port');
}

/** Whether the port can be used again, as a program started right after the stop would. */
function free(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}

describe('Stopped means ended for good', { skip: !linux && 'Linux shows these signs' }, () => {
  for (const containment of ['cgroup', 'group'] as const) {
    const where = containment === 'cgroup' ? 'in a control group' : 'in a process group';
    const options = {
      skip: containment === 'cgroup' && !cgroupsHere && 'needs control groups',
    };

    it(
      `a program whose first thread ended still runs, and Stop ends it (${where})`,
      options,
      async () => {
        const ws = await startService({ containment });
        try {
          const { program, port } = await start(ws, FIRST_THREAD_ENDS);
          const stat = fs.readFileSync(`/proc/${program.pid}/stat`, 'utf8');
          assert.match(stat, /\) Z /, 'it looks ended');
          assert.equal(await free(port), false, 'and still holds its port');
          const family = (
            (await (await ws.call('/v1/programs/families')).json()) as {
              families: Array<{ id: string; processes: Array<{ pid: number }> }>;
            }
          ).families.find((f) => f.id === program.id);
          assert.ok(
            family?.processes.some((p) => p.pid === program.pid),
            'listed as running',
          );
          const res = await ws.json('/v1/programs/stop', { id: program.id, graceMs: 2000 });
          assert.equal(res.status, 200, await res.clone().text());
          assert.equal(await free(port), true, 'its port is free at that moment');
        } finally {
          await ws.close();
        }
      },
    );
  }

  for (const [what, body] of [
    ['one process', (p: WorkspaceProgram) => ({ id: p.id, pid: p.pid, graceMs: 5000 })],
    ['a whole program', (p: WorkspaceProgram) => ({ id: p.id, graceMs: 5000 })],
  ] as const)
    it(
      `stopping ${what} answers only once it ended, also when its control group no longer shows it`,
      { skip: !cgroupsHere && 'needs control groups' },
      async () => {
        const ws = await startService();
        const read = fs.readFileSync;
        try {
          const { program, port } = await start(ws, ENDS_SLOWLY);
          // As Linux does, only for longer: from the signal on, the group's files say nothing is in it.
          const kill = process.kill;
          let told = false;
          process.kill = ((pid: number, signal?: string | number) => {
            if (pid === program.pid && signal === 'SIGTERM') told = true;
            return kill.call(process, pid, signal);
          }) as typeof process.kill;
          fs.readFileSync = ((file: fs.PathOrFileDescriptor, ...rest: [BufferEncoding]) => {
            const inGroup = told && String(file).includes(`/p-${program.id}/`);
            if (inGroup && String(file).endsWith('cgroup.procs')) return '';
            if (inGroup && String(file).endsWith('cgroup.events')) return 'populated 0\nfrozen 0\n';
            return read(file, ...rest);
          }) as typeof fs.readFileSync;
          try {
            const res = await ws.json('/v1/programs/stop-process', body(program));
            assert.equal(res.status, 200, await res.clone().text());
            assert.equal(told, true);
            assert.equal(await free(port), true, 'its port is free at that moment');
          } finally {
            process.kill = kill;
          }
        } finally {
          fs.readFileSync = read;
          await ws.close();
        }
      },
    );
});
