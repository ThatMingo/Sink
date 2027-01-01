// Removing a project stops what still runs in it: its Terminal shells, Run commands and test run
// (PROJECTS-SESSIONS.md, "Projects"). Other projects, and the shells of no project, go on.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import type { Project, RunExecutionInfo, TerminalShellInfo } from '@sink/shared';
import { createSinkServer } from '../src/app.js';
import { createMockConnector, createTestWorkspace, type TestWorkspace } from './test-helpers.js';

let ws: TestWorkspace;
let sink: ReturnType<typeof createSinkServer>;
let base: string;
let headers: Record<string, string>;

before(async () => {
  ws = createTestWorkspace();
  sink = createSinkServer({
    config: ws.config,
    store: ws.store,
    litellm: ws.litellm,
    connectors: { pi: createMockConnector('pi') },
  });
  await new Promise<void>((resolve) => sink.server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(sink.server.address() as AddressInfo).port}/api`;
  const login = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'test-pass-secret-123' }),
  });
  headers = {
    Cookie: login.headers.get('set-cookie')!.split(';')[0]!,
    Origin: new URL(base).origin,
    'Content-Type': 'application/json',
  };
});

after(async () => {
  await sink.close();
  ws.cleanup();
});

async function call<T>(method: string, address: string, body?: object): Promise<T> {
  const answer = await fetch(base + address, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  assert.ok(answer.ok, `${method} ${address}: ${answer.status} ${await answer.clone().text()}`);
  return (await answer.json()) as T;
}

const lives = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function until(what: string, done: () => boolean | Promise<boolean>): Promise<void> {
  const end = Date.now() + 10_000;
  while (!(await done())) {
    assert.ok(Date.now() < end, what);
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** A project with a shell, a Run command and a test run, all going; and the numbers of their programs. */
async function busyProject(name: string) {
  const { project } = await call<{ project: Project }>('POST', '/projects', { mode: 'new', name });
  const projectId = project.id;
  const { shell } = await call<{ shell: TerminalShellInfo }>('POST', '/terminal/shells', {
    projectId,
  });
  await call('POST', '/run/start', { projectId, command: 'sleep 300' });
  await call('POST', `/projects/${projectId}/test/start`, { command: 'sleep 301' });
  const pids: number[] = [];
  await until('everything started', async () => {
    const { executions } = await call<{ executions: RunExecutionInfo[] }>(
      'GET',
      `/run/executions?projectId=${projectId}`,
    );
    const { execution } = await call<{ execution: { pid?: number } }>(
      'GET',
      `/projects/${projectId}/test`,
    );
    // A shell gets its number a moment after it is made.
    const { shells } = await call<{ shells: TerminalShellInfo[] }>('GET', '/terminal/shells');
    const found = [shells.find((s) => s.id === shell.id)?.pid, executions[0]?.pid, execution.pid];
    if (!found.every((pid) => pid)) return false;
    pids.push(...(found as number[]));
    return true;
  });
  return { projectId, shellId: shell.id, pids };
}

const shellIds = async () =>
  (await call<{ shells: TerminalShellInfo[] }>('GET', '/terminal/shells')).shells.map((s) => s.id);
const runsOf = async () =>
  (await call<{ executions: RunExecutionInfo[] }>('GET', '/run/executions')).executions.map(
    (r) => r.projectId,
  );

describe('Removing a project', () => {
  it('stops its shells, commands and test run, and nothing else', async () => {
    const gone = await busyProject('goes-away');
    const stays = await busyProject('stays');
    const { shell: free } = await call<{ shell: TerminalShellInfo }>(
      'POST',
      '/terminal/shells',
      {},
    );
    assert.ok([...gone.pids, ...stays.pids].every(lives));

    await call('DELETE', `/projects/${gone.projectId}?deleteSinkData=false`);

    await until('its programs ended', () => !gone.pids.some(lives));
    assert.deepEqual((await shellIds()).sort(), [stays.shellId, free.id].sort());
    assert.deepEqual(await runsOf(), [stays.projectId]);
    assert.ok(stays.pids.every(lives), 'the others go on');
  });

  it('stops nothing when the removal is refused', async () => {
    const busy = await busyProject('agent-at-work');
    const { sessionManager } = sink;
    const really = sessionManager.hasActiveWorkInProject;
    sessionManager.hasActiveWorkInProject = () => true;
    try {
      const answer = await fetch(`${base}/projects/${busy.projectId}`, {
        method: 'DELETE',
        headers,
      });
      assert.equal(answer.status, 409);
    } finally {
      sessionManager.hasActiveWorkInProject = really;
    }
    assert.ok((await shellIds()).includes(busy.shellId));
    assert.ok((await runsOf()).includes(busy.projectId));
    assert.ok(busy.pids.every(lives));
  });
});
