import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { createSinkServer } from '../src/app.js';
import type { SinkConfig } from '../src/config.js';
import { createAcpConnector } from '../src/connectors/acp.js';
import { buildDshOverlay, createDshConnector, DSH_PACKAGE } from '../src/connectors/dsh.js';
import { framePolicy, withoutSinkCookie } from '../src/dsh-proxy.js';
import { withEnv } from './fake-harnesses.js';
import { freePort } from './free-port.js';
import {
  createMockConnector,
  createTestWorkspace,
  defaultLiteLLMRuntime,
  testProvider,
  type TestWorkspace,
} from './test-helpers.js';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Puts a fake dsh where Install puts the real one. */
function installFakeDsh(ws: TestWorkspace, version = '1.2.3'): void {
  const bin = path.join(ws.harnessesDir, 'node_modules', '.bin');
  const pkg = path.join(ws.harnessesDir, 'node_modules', ...DSH_PACKAGE.split('/'));
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(pkg, { recursive: true });
  fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: DSH_PACKAGE, version }));
  fs.writeFileSync(
    path.join(bin, 'dsh'),
    `#!/bin/sh\nexec "${process.execPath}" "${path.join(here, 'fake-dsh.mjs')}" "$@"\n`,
    { mode: 0o755 },
  );
}

interface Setup {
  ws: TestWorkspace;
  base: string;
  sinkHost: string;
  dshBase: string;
  cookie: string;
  api: (
    method: string,
    url: string,
    body?: unknown,
    headers?: Record<string, string>,
  ) => Promise<Response>;
}

async function withDsh(
  run: (s: Setup) => Promise<void>,
  installed = true,
  configure: (config: SinkConfig) => void = () => undefined,
): Promise<void> {
  const ws = createTestWorkspace();
  configure(ws.config);
  if (installed) installFakeDsh(ws);
  const options = {
    dataDir: ws.dataDir,
    harnessesDir: ws.harnessesDir,
    litellm: () =>
      defaultLiteLLMRuntime({
        providers: [testProvider({ models: { openai: [{ name: 'demo' }] } })],
      }),
  };
  const sink = createSinkServer({
    config: ws.config,
    store: ws.store,
    litellm: ws.litellm,
    connectors: {
      pi: createMockConnector('pi'),
      dsh: createDshConnector({ ...options, port: await freePort() }),
    },
    createAcpConnector: (h) => createAcpConnector(h, options),
  });
  await new Promise<void>((r) => sink.server.listen(0, '127.0.0.1', r));
  await new Promise<void>((r) => sink.dshServer!.listen(0, '127.0.0.1', r));
  const port = (sink.server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  const dshBase = `http://127.0.0.1:${(sink.dshServer!.address() as AddressInfo).port}`;
  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'test-pass-secret-123' }),
  });
  const cookie = login.headers.get('set-cookie')!.split(';')[0];
  try {
    await run({
      ws,
      base,
      sinkHost: `127.0.0.1:${port}`,
      dshBase,
      cookie,
      api: (method, url, body, headers = {}) =>
        fetch(`${base}/api${url}`, {
          method,
          headers: { cookie, 'Content-Type': 'application/json', ...headers },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
    });
  } finally {
    await sink.sessionManager.stopAllRunningWork();
    await sink.close();
    ws.cleanup();
  }
}

const started = (ws: TestWorkspace) =>
  JSON.parse(fs.readFileSync(path.join(ws.dataDir, 'harness-home/dsh/started.json'), 'utf8'));

describe('Step 3: dsh', () => {
  it('shows as not installed until Sink installed it, and starts only when it is opened', async () => {
    await withDsh(async ({ api }) => {
      const { harnesses } = (await (await api('GET', '/harnesses')).json()) as any;
      const dsh = harnesses.find((h: any) => h.id === 'dsh');
      assert.equal(dsh.installed, false);
      assert.equal(dsh.connectionState, 'not_installed');
      const open = await api('POST', '/harnesses/dsh/open', {});
      assert.equal(open.status, 502);
      assert.match(((await open.json()) as any).error, /not installed/);
    }, false);
    await withDsh(async ({ ws, api }) => {
      const { harnesses } = (await (await api('GET', '/harnesses')).json()) as any;
      const dsh = harnesses.find((h: any) => h.id === 'dsh');
      assert.equal(dsh.version, '1.2.3');
      assert.ok(!fs.existsSync(path.join(ws.dataDir, 'harness-home/dsh')), 'nothing was started');
    });
  });

  it("runs its own web UI with its providers and none of Sink's secrets", async () => {
    await withEnv({ SINK_PASS: 'sink-own-secret', OTHER_TOKEN: 'o' }, () =>
      withDsh(async ({ ws, api, dshBase }) => {
        const { url, error } = (await (await api('POST', '/harnesses/dsh/open', {})).json()) as any;
        assert.equal(error, undefined);
        assert.equal(url, `${dshBase}/?token=launch-123`);
        const { args, env, pid } = started(ws);
        assert.deepEqual(args.slice(0, 3), ['--profile', 'web', '--patch']);
        assert.equal(args[4], '--no-open');
        assert.equal(args[args.indexOf('--host') + 1], '127.0.0.1');
        assert.equal(args[args.indexOf('--trusted-host') + 1], new URL(dshBase).host);
        assert.ok(!args.includes('--public-url'));
        assert.equal(env.SINK_PASS, undefined);
        assert.equal(env.OTHER_TOKEN, undefined);
        assert.equal(env.LITELLM_API_KEY, undefined);
        // Its model gateway pass, never the provider's key (M3).
        assert.match(env.SINK_PROVIDER_KEY_BOX_1, /^sink-pass-/);
        assert.ok(
          !JSON.stringify(env).includes('sk-box-test-key'),
          'no provider key in its environment',
        );
        const overlay = fs.readFileSync(args[3], 'utf8');
        assert.ok(!overlay.includes('sk-box-test-key'), 'nor in its files');
        assert.deepEqual(JSON.parse(overlay)[0].config.providers['sink-box-1'].models, [
          { id: 'demo' },
        ]);

        await api('POST', '/harnesses/dsh/open', {});
        assert.equal(started(ws).pid, pid);
        const work = (await (await api('GET', '/harnesses')).json()) as any;
        const dsh = work.harnesses.find((h: any) => h.id === 'dsh');
        assert.equal(dsh.runningProcesses.length, 1, 'one process serves every project');

        for (const [method, path] of [
          ['POST', 'update'],
          ['POST', 'uninstall'],
        ]) {
          const res = await api(method, `/harnesses/dsh/${path}`, {});
          assert.equal(res.status, 409, path);
        }
        const closed = await api(
          'POST',
          `/harnesses/processes/${dsh.runningProcesses[0].processId}/close`,
        );
        assert.equal(closed.status, 200);
        assert.throws(() => process.kill(started(ws).pid, 0));
      }),
    );
  });

  it("gets only its providers' models, with only what is known of them", () => {
    const gw = 'http://127.0.0.1:1';
    assert.equal(buildDshOverlay(defaultLiteLLMRuntime({ defaultPiModel: 'x' }), gw), null);
    const overlay = JSON.parse(
      buildDshOverlay(
        defaultLiteLLMRuntime({
          providers: [
            testProvider({
              models: {
                openai: [{ name: 'a', contextWindow: 1000, maxOutputTokens: 5 }, { name: 'b' }],
              },
            }),
          ],
        }),
        gw,
      )!,
    );
    const provider = overlay[0].config.providers['sink-box-1'];
    assert.equal(provider.baseURL, `${gw}/gw/p/box-1/openai`);
    assert.equal(provider.apiKeyEnv, 'SINK_PROVIDER_KEY_BOX_1');
    assert.deepEqual(provider.models, [
      { id: 'a', contextWindow: 1000, maxTokens: 5 },
      { id: 'b' },
    ]);
  });

  it('takes no messages through Sink', async () => {
    await withDsh(async ({ ws, api }) => {
      const project = await ws.store.createNewProject('demo');
      const res = await api('POST', '/sessions', {
        projectId: project.id,
        harnessId: 'dsh',
        text: 'hi',
      });
      assert.equal(res.status, 400);
      assert.equal(ws.store.listSessions().length, 0);
    });
  });
});

describe('Owner request: dsh in Project–Sessions', () => {
  it('adds and removes just one project row while dsh keeps running', async () => {
    await withDsh(async ({ api, base }) => {
      const first = (await (await api('POST', '/projects', { name: 'first' })).json()).project;
      const second = (await (await api('POST', '/projects', { name: 'second' })).json()).project;
      const route = `/projects/${first.id}/dsh`;
      assert.equal(first.dshOpened, undefined);
      assert.equal(second.dshOpened, undefined);
      assert.equal((await fetch(`${base}/api${route}`, { method: 'PATCH' })).status, 401);
      assert.equal((await api('PATCH', route, { opened: 'yes' })).status, 400);
      assert.equal((await api('PATCH', route, { opened: true })).status, 200);
      assert.equal((await api('PATCH', route, { opened: true })).status, 200);
      const opened = await (await api('GET', '/projects')).json();
      assert.deepEqual(
        opened.projects
          .filter((project: { dshOpened?: boolean }) => project.dshOpened)
          .map((project: { id: string }) => project.id),
        [first.id],
      );
      const { url } = await (await api('POST', '/harnesses/dsh/open', {})).json();
      assert.equal((await api('PATCH', route, { opened: false })).status, 200);
      const removed = await (await api('GET', '/projects')).json();
      assert.equal(
        removed.projects.some((project: { dshOpened?: boolean }) => project.dshOpened),
        false,
      );
      assert.equal((await fetch(url)).status, 401);
      assert.equal((await (await api('POST', '/harnesses/dsh/open', {})).json()).url, url);
    });
  });
});

describe("Step 3: dsh's page behind Sink's login", () => {
  it('needs the login for every request and connection', async () => {
    await withDsh(async ({ api, dshBase, cookie }) => {
      const { url } = (await (await api('POST', '/harnesses/dsh/open', {})).json()) as any;
      assert.equal((await fetch(url)).status, 401);
      assert.equal((await fetch(url, { headers: { cookie: 'sink_session=nope' } })).status, 401);
      assert.equal((await fetch(url, { headers: { cookie } })).status, 200);
      const refused = await new Promise<number>((resolve, reject) => {
        const socket = new WebSocket(`${dshBase.replace('http', 'ws')}/ws`);
        socket.on('unexpected-response', (_req, res) => resolve(res.statusCode!));
        socket.on('open', () => reject(new Error('opened')));
        socket.on('error', () => undefined);
      });
      assert.equal(refused, 401);
      const notOpen = await fetch(`${dshBase}/`, { headers: { cookie } });
      assert.equal(notOpen.status, 200);
    });
  });

  it("never passes Sink's login on, and takes none from dsh", async () => {
    await withDsh(async ({ api, dshBase, cookie, sinkHost }) => {
      const { url } = (await (await api('POST', '/harnesses/dsh/open', {})).json()) as any;
      const page = await fetch(url, { headers: { cookie } });
      assert.deepEqual(page.headers.getSetCookie(), ['dsh_session=abc; HttpOnly; Path=/']);
      assert.equal(page.headers.get('x-frame-options'), null);
      assert.equal(
        page.headers.get('content-security-policy'),
        `default-src 'self'; frame-ancestors 'self' http://${sinkHost}`,
      );
      assert.equal(page.headers.get('referrer-policy'), 'no-referrer');

      const res = await fetch(`${dshBase}/api/x?y=1`, {
        method: 'POST',
        headers: { cookie: `${cookie}; dsh_session=abc`, origin: dshBase },
        body: 'the body',
      });
      const seen = (await res.json()) as any;
      assert.equal(seen.headers.cookie, 'dsh_session=abc');
      assert.equal(seen.headers.host, new URL(dshBase).host, 'the address the browser shows');
      assert.equal(seen.url, '/api/x?y=1');
      assert.equal(seen.body, 'the body');

      const messages: string[] = [];
      await new Promise<void>((resolve, reject) => {
        const socket = new WebSocket(`${dshBase.replace('http', 'ws')}/ws`, {
          headers: { cookie: `${cookie}; dsh_session=abc`, origin: dshBase },
        });
        socket.on('message', (m) => {
          messages.push(String(m));
          if (messages.length === 1) socket.send('hi');
          else {
            socket.close();
            resolve();
          }
        });
        socket.on('error', reject);
      });
      assert.equal(JSON.parse(messages[0]).cookie, 'dsh_session=abc');
      assert.equal(messages[1], 'echo hi');
    });
  });

  it('refuses changes and connections from another page', async () => {
    await withDsh(async ({ api, dshBase, base, cookie }) => {
      await api('POST', '/harnesses/dsh/open', {});
      const post = await fetch(`${dshBase}/api/x`, {
        method: 'POST',
        headers: { cookie, origin: 'http://evil.test' },
      });
      assert.equal(post.status, 403);
      const fromSink = await fetch(`${dshBase}/api/x`, {
        method: 'POST',
        headers: { cookie, origin: base },
      });
      assert.equal(fromSink.status, 403);
    });
  });

  it('says so while dsh does not run', async () => {
    await withDsh(async ({ dshBase, cookie }) => {
      const res = await fetch(`${dshBase}/`, { headers: { cookie } });
      assert.equal(res.status, 503);
    });
  });

  it('keeps other cookies and policies as they are', () => {
    assert.equal(withoutSinkCookie('a=1; sink_session=x; b=2'), 'a=1; b=2');
    assert.equal(withoutSinkCookie('sink_session=x'), undefined);
    assert.equal(framePolicy(undefined, null), "frame-ancestors 'self'");
  });
});

describe("Step 3: Sink's own API", () => {
  it('refuses changes from another page, even one on the same machine', async () => {
    await withDsh(async ({ api, dshBase, base }) => {
      for (const origin of [dshBase, 'http://evil.test', 'null']) {
        const res = await api('PATCH', '/settings', { chat: { textSize: 20 } }, { origin });
        assert.equal(res.status, 403, origin);
      }
      assert.equal(
        (await api('PATCH', '/settings', { chat: { textSize: 20 } }, { origin: base })).status,
        200,
      );
      assert.equal((await api('GET', '/settings', undefined, { origin: dshBase })).status, 200);
    });
  });

  it('adds and deletes a harness', async () => {
    await withDsh(async ({ api, base }) => {
      for (const body of [
        {},
        { name: 'A' },
        { name: ' ', command: 'x' },
        { name: 'A', command: '"x' },
      ]) {
        assert.equal((await api('POST', '/harnesses/added', body)).status, 400);
      }
      const anonymous = await fetch(`${base}/api/harnesses/added`, { method: 'POST' });
      assert.equal(anonymous.status, 401);
      const added = (await (
        await api('POST', '/harnesses/added', { name: 'A', command: 'x' })
      ).json()) as any;
      assert.equal(added.harness.id, 'acp:a');
      assert.ok(added.harnesses.some((h: any) => h.id === 'acp:a'));
      assert.equal((await api('DELETE', '/harnesses/added/pi')).status, 404);
      assert.equal(
        (await api('DELETE', `/harnesses/added/${encodeURIComponent('acp:a')}`)).status,
        200,
      );
      const { harnesses } = (await (await api('GET', '/harnesses')).json()) as any;
      assert.ok(!harnesses.some((h: any) => h.id === 'acp:a'));
    });
  });
});

describe("dsh's page behind an HTTPS reverse proxy (going public, M0)", () => {
  it('opens at https:// on the port the proxy serves it at, framed only by Sink’s https:// page', async () => {
    await withDsh(
      async ({ base, dshBase }) => {
        const proxied = { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'sink.test:3443' };
        // Signed in through the proxy, the browser keeps Sink's cookie under its HTTPS name.
        const login = await fetch(`${base}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...proxied },
          body: JSON.stringify({ username: 'admin', password: 'test-pass-secret-123' }),
        });
        const cookie = login.headers.get('set-cookie')!.split(';')[0];
        assert.match(cookie, /^__Host-sink_session=/);
        const { url } = (await (
          await fetch(`${base}/api/harnesses/dsh/open`, {
            method: 'POST',
            headers: { cookie, 'Content-Type': 'application/json', ...proxied },
            body: '{}',
          })
        ).json()) as { url: string };
        const open = new URL(url);
        assert.equal(open.origin, 'https://sink.test:3444');
        // The proxy hands the request on to dsh's port here: only Sink's https:// page may frame the page.
        const page = await fetch(`${dshBase}${open.pathname}${open.search}`, {
          headers: { cookie, 'x-forwarded-proto': 'https', 'x-forwarded-host': 'sink.test:3444' },
        });
        assert.equal(page.status, 200);
        assert.match(
          page.headers.get('content-security-policy')!,
          /frame-ancestors 'self' https:\/\/sink\.test:3443$/,
        );
      },
      true,
      (config) => {
        config.trustProxy = true;
        config.allowedHosts = ['sink.test'];
        config.dshPublicPort = 3444;
      },
    );
  });
});
