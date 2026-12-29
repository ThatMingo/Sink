// GPT's review of Stop and M3, finding 17: Docker's health check asked only whether the web page answers, so Sink said
// "healthy" while its Workspace could not start (an old compose file, a Docker older than 29, no usable control
// groups). Now /api/health says yes only while the Workspace runs, without a sign-in and without saying why not.
import assert from 'node:assert/strict';
import { createServer as createHttpServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { createSinkServer } from '../src/app.js';
import { WorkspaceClient } from '../src/workspace/client.js';
import {
  setWorkspaceHost,
  setWorkspaceHealthLog,
  setWorkspaceHostFactory,
  workspaceHost,
  workspaceRunning,
} from '../src/workspace/host.js';
import type { WorkspaceHost } from '../src/workspace/host.js';
import { createMockConnector, createTestWorkspace } from './test-helpers.js';

async function health(): Promise<{ status: number; body: unknown; cache: string | null }> {
  const ws = createTestWorkspace();
  const sink = createSinkServer({
    config: ws.config,
    store: ws.store,
    litellm: ws.litellm,
    connectors: {
      claude: createMockConnector('claude'),
      codex: createMockConnector('codex'),
      pi: createMockConnector('pi'),
    },
  });
  await new Promise<void>((resolve) => sink.server.listen(0, '127.0.0.1', resolve));
  try {
    const port = (sink.server.address() as AddressInfo).port;
    const res = await fetch(`http://127.0.0.1:${port}/api/health`);
    return { status: res.status, body: await res.json(), cache: res.headers.get('cache-control') };
  } finally {
    await sink.close();
    ws.cleanup();
  }
}

describe('The health check follows the Workspace (finding 17)', () => {
  it('healthy while the Workspace runs, with no sign-in', async () => {
    await workspaceHost();
    const res = await health();
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { ok: true });
    assert.equal(res.cache, 'no-store');
  });

  it('unhealthy while the Workspace is down or not started, and says no more than that', async () => {
    const host = await workspaceHost();
    setWorkspaceHostFactory(null);
    const down: WorkspaceHost = {
      client: host.client,
      roots: host.roots,
      problem: 'each program needs its own control group here, but /secret/path',
      ready: () => Promise.reject(new Error('down')),
    };
    try {
      setWorkspaceHost(down);
      const res = await health();
      assert.equal(res.status, 503);
      assert.deepEqual(res.body, { ok: false, workspace: 'not running' });
      setWorkspaceHost(null);
      assert.equal((await health()).status, 503);
    } finally {
      setWorkspaceHost(host);
    }
  });
});

// GPT's re-check of M3: a Workspace that started but froze (its process suspended) still gave 200, because the check
// only remembered the start. Now the check asks the Workspace itself, and a silent one is "unhealthy" within 3 s.
describe('The health check asks the Workspace itself (GPT re-check)', () => {
  it('unhealthy while the real Workspace is frozen, healthy again once it runs', async () => {
    const host = await workspaceHost();
    const pid = (host as { pid?: number | null }).pid;
    assert.ok(pid, 'the tests run a real Workspace service with its own process');
    const log: string[] = [];
    setWorkspaceHealthLog((level, message) => log.push(`${level}: ${message}`));
    assert.equal((await health()).status, 200);
    process.kill(pid, 'SIGSTOP');
    try {
      const started = Date.now();
      const res = await health();
      assert.equal(res.status, 503, 'a suspended Workspace cannot answer anything');
      assert.deepEqual(res.body, { ok: false, workspace: 'not running' });
      assert.ok(Date.now() - started < 4_500, "answered inside Docker's 5 s limit");
    } finally {
      process.kill(pid, 'SIGCONT');
    }
    assert.equal((await health()).status, 200, 'healthy again by itself');
    setWorkspaceHealthLog(null);
    // Sink's log says why it was unhealthy, once, and when it is over.
    assert.deepEqual(log, [
      "warn: The Workspace stopped answering the health check: The Workspace didn't answer within 3 s",
      'info: The Workspace answers the health check again',
    ]);
  });

  it('a Workspace that takes the call but never answers is unhealthy; overlapping checks ask it once', async () => {
    const host = await workspaceHost();
    // GPT's second re-check: count what Sink asked and what the Workspace received, not connections (a platform may
    // open or reuse connections in its own way, which says nothing about how often Sink asked).
    // GPT's third re-check: while this stand-in is the Workspace, other work in the same test run may call it too (on a
    // Mac with Codex installed, Codex's model list asks it to run a program). Only health questions are counted at
    // both ends; anything else is turned away at once, so it neither counts nor waits.
    const hellos: string[] = [];
    const held: ServerResponse[] = [];
    const silent = createHttpServer((req, res) => {
      if (req.url !== '/v1/hello') {
        res.writeHead(503).end();
        return;
      }
      hellos.push(`${req.method} ${req.url}`);
      held.push(res);
    });
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
    const port = (silent.address() as AddressInfo).port;
    const client = new WorkspaceClient({ url: `http://127.0.0.1:${port}`, token: 'x'.repeat(32) });
    let asked = 0;
    const hello = client.hello.bind(client);
    client.hello = (opts) => {
      asked += 1;
      return hello(opts);
    };
    const stuck: WorkspaceHost = {
      client,
      roots: host.roots,
      problem: null,
      ready: () => Promise.resolve(),
    };
    try {
      setWorkspaceHost(stuck);
      // Other work using the Workspace at the same moment (GPT's Mac run: Codex's model list).
      const other = fetch(`http://127.0.0.1:${port}/v1/run`, { method: 'POST' }).then(
        (r) => r.status,
        () => 0,
      );
      const answers = await Promise.all([
        workspaceRunning(),
        workspaceRunning(),
        workspaceRunning(),
      ]);
      assert.deepEqual(answers, [false, false, false]);
      assert.equal(asked, 1, 'Sink asked once for checks that overlap');
      assert.deepEqual(hellos, ['GET /v1/hello'], 'the Workspace received one health question');
      assert.equal(await other, 503, 'the other work was turned away, not counted');
    } finally {
      setWorkspaceHost(host);
      for (const res of held) res.destroy();
      silent.closeAllConnections();
      await new Promise<void>((resolve) => silent.close(() => resolve()));
    }
  });
});
