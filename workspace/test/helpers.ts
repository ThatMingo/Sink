import fs from 'node:fs';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { WORKSPACE_PROTOCOL, WORKSPACE_PROTOCOL_HEADER } from '@sink/shared';
import { makeRoots } from '../src/paths.js';
import {
  CgroupContainment,
  GroupContainment,
  populated,
  type Containment,
} from '../src/programs/containment.js';
import { createWorkspaceService, type WorkspaceService } from '../src/server.js';

export const TOKEN = 'test-workspace-token-0123456789abcdef-0123456789';

export interface Running {
  base: string;
  /** The first root (a fresh folder); the second one is `other`. */
  root: string;
  other: string;
  /** A folder outside both roots. */
  outside: string;
  server: http.Server;
  service: WorkspaceService;
  /** A request with the token and the protocol number, unless `headers` says otherwise. */
  call(pathAndQuery: string, init?: RequestInit & { raw?: boolean }): Promise<Response>;
  json(pathAndQuery: string, body: unknown): Promise<Response>;
  /** The service's control group, when its programs get control groups. */
  cgroup: string | null;
  close(): Promise<void>;
}

/**
 * A control group for one test service, inside the test's own (Linux with control groups version 2 that this user
 * may change, such as root in a container). Null elsewhere: those tests are skipped there. GitHub's Checks run them in
 * a container that has control groups (.github/ci/in-cgroup-box.sh).
 */
export function testCgroup(): { dir: string; remove(): Promise<void> } | null {
  if (process.platform !== 'linux') return null;
  try {
    const rel = /^0::(\/.*)$/m.exec(fs.readFileSync('/proc/self/cgroup', 'utf8'))?.[1];
    const mount = fs
      .readFileSync('/proc/self/mountinfo', 'utf8')
      .split('\n')
      .map((line) => line.split(' - '))
      .find(([, after]) => after?.startsWith('cgroup2 '))?.[0]
      ?.split(' ');
    if (rel === undefined || !mount || mount[3] !== '/') return null;
    const dir = path.join(
      mount[4]!,
      rel,
      `sink-test-${process.pid}-${Math.random().toString(36).slice(2)}`,
    );
    fs.mkdirSync(dir);
    if (!fs.existsSync(path.join(dir, 'cgroup.kill'))) {
      fs.rmdirSync(dir);
      return null;
    }
    return {
      dir,
      async remove() {
        if (!fs.existsSync(dir)) return;
        if (populated(dir)) fs.writeFileSync(path.join(dir, 'cgroup.kill'), '1');
        for (let i = 0; i < 250 && populated(dir); i++) await new Promise((r) => setTimeout(r, 20));
        const rm = (d: string) => {
          for (const e of fs.readdirSync(d, { withFileTypes: true }))
            if (e.isDirectory()) rm(path.join(d, e.name));
          fs.rmdirSync(d);
        };
        rm(dir);
      },
    };
  } catch {
    return null;
  }
}

/**
 * Whether this machine can run the control group tests (see `testCgroup`). `SINK_WORKSPACE_CONTAINMENT=required`
 * (GitHub's Checks) makes a machine without them an error, never a skip.
 */
export const cgroupsHere = (() => {
  const probe = testCgroup();
  if (probe) fs.rmdirSync(probe.dir);
  else if (process.env.SINK_WORKSPACE_CONTAINMENT === 'required')
    throw new Error('The tests need control groups here, but this machine has none Sink may use');
  return probe !== null;
})();

/**
 * A service for a test. Its programs get control groups where this machine allows (`cgroupsHere`), as in the Docker
 * image; `containment: 'group'` asks for process groups only, as on a Mac without Docker.
 */
export async function startService(
  opts: {
    keepEndedMs?: number;
    containment?: 'cgroup' | 'group';
    /** The control group stays after a shutdown, until `close` (to look at what the service left in it). */
    keepCgroup?: boolean;
  } = {},
): Promise<Running> {
  const want = opts.containment ?? (cgroupsHere ? 'cgroup' : 'group');
  const cgroup = want === 'cgroup' ? testCgroup() : null;
  if (want === 'cgroup' && !cgroup) throw new Error('No control groups on this machine');
  const containment: Containment = cgroup
    ? CgroupContainment.open(cgroup.dir)
    : new GroupContainment();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-ws-'));
  const root = path.join(tmp, 'projects');
  const other = path.join(tmp, 'storage');
  const outside = path.join(tmp, 'outside');
  for (const dir of [root, other, outside]) fs.mkdirSync(dir);
  const service = createWorkspaceService({
    token: TOKEN,
    roots: makeRoots([root, other]),
    build: 'test-build',
    keepEndedMs: opts.keepEndedMs,
    containment,
  });
  // Whichever way a test ends its service, its control group goes with it.
  const shutdown = service.shutdown.bind(service);
  service.shutdown = async (graceMs) => {
    const left = await shutdown(graceMs);
    if (!opts.keepCgroup) await cgroup?.remove();
    return left;
  };
  const { server } = service;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call: Running['call'] = (pathAndQuery, init = {}) =>
    fetch(`${base}${pathAndQuery}`, {
      ...init,
      headers: {
        authorization: `Bearer ${TOKEN}`,
        [WORKSPACE_PROTOCOL_HEADER]: String(WORKSPACE_PROTOCOL),
        ...(init.headers as Record<string, string> | undefined),
      },
    });
  return {
    base,
    root,
    other,
    outside,
    server,
    service,
    call,
    json: (pathAndQuery, body) =>
      call(pathAndQuery, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    cgroup: cgroup?.dir ?? null,
    close: async () => {
      await service.shutdown(500);
      await cgroup?.remove();
      fs.rmSync(tmp, { recursive: true, force: true });
    },
  };
}

export const q = (p: string) => encodeURIComponent(p);
