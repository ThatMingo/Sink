import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { WebSocket, WebSocketServer } from 'ws';
import { createSinkServer } from '../src/app.js';
import type { SinkConfig } from '../src/config.js';
import {
  PREVIEW_GRANT_MS,
  isPreviewGrant,
  previewGrant,
  rewritePreviewLocation,
  safePreviewPath,
} from '../src/preview-proxy.js';
import { setWorkspaceHost, setWorkspaceHostFactory, workspaceHost } from '../src/workspace/host.js';
import { createMockConnector, createTestWorkspace } from './test-helpers.js';

// PREVIEW.md "Web pages": Preview shows the web app being built at its local address. Sink runs on
// a server, so "localhost" is the server's: its pages come through Sink, behind Sink's login.

interface Setup {
  base: string;
  previewBase: string;
  sinkPort: number;
  devPort: number;
  cookie: string;
  seen: http.IncomingHttpHeaders[];
}

async function withPreview(
  run: (s: Setup) => Promise<void>,
  configure: (config: SinkConfig) => void = () => undefined,
): Promise<void> {
  const ws = createTestWorkspace();
  configure(ws.config);
  const seen: http.IncomingHttpHeaders[] = [];
  // A dev server like Vite: absolute paths, a redirect to its own address, a cookie, live reload.
  const dev = http.createServer((req, res) => {
    seen.push(req.headers);
    if (req.url === '/cookies') {
      // A hostile dev server tries to set or replace Sink's own cookies (spike S4's gap was the second).
      res.writeHead(200, {
        'Set-Cookie': [
          'sink_session=stolen; Path=/',
          '__Host-sink_session=stolen; Path=/; Secure',
          'sink_preview_port=1; Path=/',
          ' __Host-sink_preview_port=1; Path=/; Secure',
          'app2=ok; Path=/',
        ],
      });
      res.end('cookies');
      return;
    }
    if (req.url === '/old') {
      res.writeHead(302, { Location: `http://localhost:${devPort}/new?x=1` });
      res.end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/html',
      'X-Frame-Options': 'DENY',
      'Set-Cookie': 'app=1; Domain=localhost; Path=/',
    });
    res.end(`<h1>dev page ${req.url}</h1><script src="/@vite/client"></script>`);
  });
  const wss = new WebSocketServer({ server: dev });
  wss.on('connection', (socket, req) =>
    socket.send(
      JSON.stringify({ hello: 'hmr', host: req.headers.host, origin: req.headers.origin }),
    ),
  );
  await new Promise<void>((r) => dev.listen(0, '127.0.0.1', r));
  const devPort = (dev.address() as AddressInfo).port;

  const sink = createSinkServer({
    config: ws.config,
    store: ws.store,
    litellm: ws.litellm,
    connectors: { pi: createMockConnector('pi') },
  });
  await new Promise<void>((r) => sink.server.listen(0, '127.0.0.1', r));
  await new Promise<void>((r) => sink.previewServer.listen(0, '127.0.0.1', r));
  const sinkPort = (sink.server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${sinkPort}`;
  const previewBase = `http://127.0.0.1:${(sink.previewServer.address() as AddressInfo).port}`;
  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'test-pass-secret-123' }),
  });
  const cookie = login.headers.get('set-cookie')!.split(';')[0];
  try {
    await run({ base, previewBase, sinkPort, devPort, cookie, seen });
  } finally {
    await sink.close();
    wss.close();
    dev.closeAllConnections();
    await new Promise((r) => dev.close(r));
    ws.cleanup();
  }
}

/**
 * Sends a raw request line (so a target like "//" reaches the server unnormalized, as `fetch` would not) and resolves
 * with the HTTP status, or rejects if no answer comes within the timeout (a crash or a hang).
 */
function rawStatus(base: string, target: string, cookie?: string): Promise<number> {
  const { hostname, port } = new URL(base);
  return new Promise<number>((resolve, reject) => {
    const socket = net.connect(Number(port), hostname, () => {
      const head = cookie ? `Cookie: ${cookie}\r\n` : '';
      socket.write(
        `GET ${target} HTTP/1.1\r\nHost: ${hostname}\r\n${head}Connection: close\r\n\r\n`,
      );
    });
    let data = '';
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error('no answer within 4s (the server crashed or hung)'));
    }, 4000);
    socket.setEncoding('utf8');
    socket.on('data', (chunk) => {
      data += chunk;
      const m = /^HTTP\/1\.\d (\d{3})/.exec(data);
      if (m) {
        clearTimeout(timer);
        socket.destroy();
        resolve(Number(m[1]));
      }
    });
    socket.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function openUrl(s: Setup, url: string): Promise<Response> {
  return fetch(`${s.base}/api/preview/open`, {
    method: 'POST',
    headers: { cookie: s.cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });
}

/** Opens a page the way Preview's frame does and returns the cookies the browser then holds. */
async function openInFrame(s: Setup, url: string): Promise<{ cookies: string; location: string }> {
  const { url: frameUrl } = (await (await openUrl(s, url)).json()) as { url: string };
  const res = await fetch(frameUrl, { headers: { cookie: s.cookie }, redirect: 'manual' });
  assert.equal(res.status, 302);
  const previewCookie = res.headers.get('set-cookie')!.split(';')[0];
  return { cookies: `${s.cookie}; ${previewCookie}`, location: res.headers.get('location')! };
}

describe("Preview shows pages on Sink's own machine through Sink", () => {
  it('answers a malformed request path instead of crashing all of Core (audit 2026-12-24, finding 1)', async () => {
    await withPreview(async (s) => {
      // "GET //" (signed in, so it reaches the proxy's handler) made `new URL(..., 'http://preview')` throw. This
      // callback runs synchronously under the raw HTTP server, so the throw became an uncaughtException and
      // crash-guard shut all of Core down. It must get a plain answer now, not bring the process down.
      assert.equal(await rawStatus(s.previewBase, '//', s.cookie), 400);
    });
  });

  it('gives Preview an address on its own port, and refuses addresses elsewhere', async () => {
    await withPreview(async (s) => {
      const ok = (await (await openUrl(s, `localhost:${s.devPort}/a?b=1`)).json()) as {
        url: string;
      };
      const frame = new URL(ok.url);
      assert.equal(frame.origin, s.previewBase);
      assert.equal(frame.searchParams.get('port'), String(s.devPort));
      assert.equal(frame.searchParams.get('path'), '/a?b=1');
      assert.equal((await openUrl(s, 'example.com:80')).status, 400);
      assert.equal((await openUrl(s, '192.168.1.5:3000')).status, 400);
    });
  });

  it("shows the dev server's page at the root path, as the dev server itself would", async () => {
    await withPreview(async (s) => {
      const { cookies, location } = await openInFrame(s, `http://localhost:${s.devPort}/start`);
      assert.equal(location, '/start');
      const page = await fetch(`${s.previewBase}/start`, { headers: { cookie: cookies } });
      assert.equal(page.status, 200);
      assert.match(await page.text(), /dev page \/start/);
      // Absolute paths such as Vite's client reach the same server.
      assert.equal(
        (await fetch(`${s.previewBase}/@vite/client`, { headers: { cookie: cookies } })).status,
        200,
      );
      // Only Sink's page may frame it; the dev server's own frame refusal is dropped.
      assert.match(page.headers.get('content-security-policy')!, /frame-ancestors/);
      assert.equal(page.headers.get('x-frame-options'), null);
      // The dev server sees its own address, and never Sink's login or Preview's own cookie.
      const last = s.seen.at(-1)!;
      assert.equal(last.host, `localhost:${s.devPort}`);
      assert.equal(last.cookie, undefined);
      // Its cookie for "localhost" still comes back on Sink's address.
      assert.doesNotMatch(page.headers.get('set-cookie')!, /Domain=/i);
    });
  });

  it("never lets the page see, set or replace any of Sink's cookies", async () => {
    await withPreview(async (s) => {
      const { cookies } = await openInFrame(s, `localhost:${s.devPort}`);
      const res = await fetch(`${s.previewBase}/cookies`, {
        headers: { cookie: `${cookies}; __Host-sink_session=x; app=1` },
      });
      assert.equal(res.status, 200);
      assert.deepEqual(res.headers.getSetCookie(), ['app2=ok; Path=/']);
      // Only the page's own cookie reaches its server.
      assert.equal(s.seen.at(-1)!.cookie, 'app=1');
    });
  });

  it('comes from the Workspace: without the workspace service there is no page', async () => {
    await withPreview(async (s) => {
      const { cookies } = await openInFrame(s, `localhost:${s.devPort}`);
      const host = await workspaceHost();
      // The token and protocol of the service never reach the page's server.
      await fetch(`${s.previewBase}/`, { headers: { cookie: cookies } });
      const seen = s.seen.at(-1)!;
      assert.equal(seen['x-sink-workspace-token'], undefined);
      assert.equal(seen['x-sink-workspace-protocol'], undefined);
      setWorkspaceHostFactory(null);
      setWorkspaceHost(null);
      try {
        const res = await fetch(`${s.previewBase}/`, { headers: { cookie: cookies } });
        assert.equal(res.status, 503);
        assert.match(await res.text(), /Workspace not reachable/);
      } finally {
        setWorkspaceHost(host);
      }
    });
  });

  it('keeps redirects inside Preview', async () => {
    await withPreview(async (s) => {
      const { cookies } = await openInFrame(s, `localhost:${s.devPort}`);
      const res = await fetch(`${s.previewBase}/old`, {
        headers: { cookie: cookies },
        redirect: 'manual',
      });
      assert.equal(res.headers.get('location'), '/new?x=1');
    });
    assert.equal(rewritePreviewLocation('http://localhost:5173/x', 5173), '/x');
    assert.equal(
      rewritePreviewLocation('http://127.0.0.1:3000/y?z=1', 5173),
      '/__sink_preview/open?port=3000&path=%2Fy%3Fz%3D1',
    );
    assert.equal(rewritePreviewLocation('https://example.com/', 5173), 'https://example.com/');
    assert.equal(rewritePreviewLocation('/plain', 5173), '/plain');
    assert.equal(safePreviewPath('//evil.test/'), '/');
    assert.equal(safePreviewPath('https://evil.test/'), '/');
  });

  it("needs Sink's login for every request and for live reload", async () => {
    await withPreview(async (s) => {
      const { cookies } = await openInFrame(s, `localhost:${s.devPort}`);
      const portCookie = cookies.split('; ')[1];
      assert.equal(
        (await fetch(`${s.previewBase}/`, { headers: { cookie: portCookie } })).status,
        401,
      );
      const open = await fetch(`${s.previewBase}/__sink_preview/open?port=${s.devPort}&path=/`, {
        redirect: 'manual',
      });
      assert.equal(open.status, 401);
      const refused = new WebSocket(`${s.previewBase.replace('http', 'ws')}/`, {
        headers: { cookie: portCookie },
      });
      await new Promise<void>((resolve) => {
        refused.on('error', () => resolve());
        refused.on('open', () => resolve());
      });
      assert.notEqual(refused.readyState, WebSocket.OPEN);
      const hmr = new WebSocket(`${s.previewBase.replace('http', 'ws')}/`, {
        headers: { cookie: cookies, origin: s.previewBase },
      });
      const hello = JSON.parse(
        String(
          await new Promise((resolve, reject) => {
            hmr.on('message', resolve);
            hmr.on('error', reject);
          }),
        ),
      );
      assert.equal(hello.hello, 'hmr');
      assert.equal(hello.host, `localhost:${s.devPort}`);
      assert.equal(hello.origin, `http://localhost:${s.devPort}`);
      hmr.close();
    });
  });

  it('never shows Sink itself, and says so when nothing answers', async () => {
    await withPreview(async (s) => {
      const self = await fetch(`${s.previewBase}/__sink_preview/open?port=${s.sinkPort}&path=/`, {
        headers: { cookie: s.cookie },
        redirect: 'manual',
      });
      assert.equal(self.status, 400);
      const { cookies } = await openInFrame(s, 'localhost:1');
      const none = await fetch(`${s.previewBase}/`, { headers: { cookie: cookies } });
      assert.equal(none.status, 502);
      assert.match(await none.text(), /dev server/);
    });
  });
});

describe('Only Sink chooses which port Preview shows (review M2, finding 5)', () => {
  it('a page in Preview cannot switch Preview to another allowed port, in its tab or another', async () => {
    // A second app on the machine, also allowed in Preview.
    const other = http.createServer((_req, res) => res.end('other app'));
    await new Promise<void>((r) => other.listen(0, '127.0.0.1', r));
    const otherPort = (other.address() as AddressInfo).port;
    try {
      await withPreview(async (s) => {
        // Tab A shows the dev server; tab B (the same browser, so the same cookies) shows it too.
        const { cookies } = await openInFrame(s, `localhost:${s.devPort}`);
        // The page asks for the open address of the other app, as a link, a fetch or a redirect would.
        for (const grant of [
          '',
          '&grant=1234.forged',
          `&grant=${encodeURIComponent('9'.repeat(13) + '.' + 'a'.repeat(43))}`,
        ]) {
          const hijack = await fetch(
            `${s.previewBase}/__sink_preview/open?port=${otherPort}&path=/${grant}`,
            { headers: { cookie: cookies }, redirect: 'manual' },
          );
          assert.equal(hijack.status, 403, grant);
          assert.equal(hijack.headers.get('set-cookie'), null, 'the port cookie is unchanged');
          assert.match(await hijack.text(), /only Sink can do that/);
        }
        // Both tabs' next request still goes to the dev server, not the other app.
        const next = await fetch(`${s.previewBase}/x`, { headers: { cookie: cookies } });
        assert.match(await next.text(), /dev page \/x/);
        // A grant Sink gave for one port doesn't open another.
        const devFrame = new URL(
          ((await (await openUrl(s, `localhost:${s.devPort}`)).json()) as { url: string }).url,
        );
        const borrowed = await fetch(
          `${s.previewBase}/__sink_preview/open?port=${otherPort}&path=/&grant=${encodeURIComponent(devFrame.searchParams.get('grant')!)}`,
          { headers: { cookie: cookies }, redirect: 'manual' },
        );
        assert.equal(borrowed.status, 403);
        // Reloading the port Preview already shows needs no grant.
        const reload = await fetch(
          `${s.previewBase}/__sink_preview/open?port=${s.devPort}&path=/again`,
          { headers: { cookie: cookies }, redirect: 'manual' },
        );
        assert.equal(reload.status, 302);
        assert.equal(reload.headers.get('location'), '/again');
        // When the user opens the other app in Sink's Preview, it switches.
        const switched = await openInFrame(s, `localhost:${otherPort}`);
        const page = await fetch(`${s.previewBase}/`, { headers: { cookie: switched.cookies } });
        assert.equal(await page.text(), 'other app');
      });
    } finally {
      other.closeAllConnections();
      await new Promise((r) => other.close(r));
    }
  });

  it("Sink's grants are for one port, signed, and run out", () => {
    const now = 1_000_000;
    const grant = previewGrant('secret-a', 5173, now);
    assert.equal(isPreviewGrant('secret-a', 5173, grant, now), true);
    assert.equal(isPreviewGrant('secret-a', 5174, grant, now), false);
    assert.equal(isPreviewGrant('secret-b', 5173, grant, now), false);
    assert.equal(isPreviewGrant('secret-a', 5173, grant, now + PREVIEW_GRANT_MS), false);
    assert.equal(isPreviewGrant('secret-a', 5173, null, now), false);
    assert.equal(isPreviewGrant('secret-a', 5173, `${grant}x`, now), false);
  });
});

describe('Preview behind an HTTPS reverse proxy (going public, M0)', () => {
  // A reverse proxy such as Caddy serves Sink at https://sink.test:3443 and Preview at https://sink.test:3445, and says
  // so in X-Forwarded-Proto and X-Forwarded-Host. Before, Preview's frame was always http://, which a browser refuses
  // inside an HTTPS page, and only an http:// Sink page could frame it.
  const behindProxy = (config: SinkConfig) => {
    config.trustProxy = true;
    config.allowedHosts = ['sink.test'];
    config.previewPublicPort = 3445;
  };
  const viaProxy = (host: string) => ({ 'x-forwarded-proto': 'https', 'x-forwarded-host': host });

  it('gives an https:// frame address on the port the proxy serves Preview at', async () => {
    await withPreview(async (s) => {
      // Signed in through the proxy, the browser keeps Sink's cookie under its HTTPS name.
      const login = await fetch(`${s.base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...viaProxy('sink.test:3443') },
        body: JSON.stringify({ username: 'admin', password: 'test-pass-secret-123' }),
      });
      const sessionCookie = login.headers.get('set-cookie')!;
      assert.match(sessionCookie, /^__Host-sink_session=[^;]+; Path=\/; HttpOnly; .*; Secure$/);
      s = { ...s, cookie: sessionCookie.split(';')[0] };
      const res = await fetch(`${s.base}/api/preview/open`, {
        method: 'POST',
        headers: {
          cookie: s.cookie,
          'Content-Type': 'application/json',
          ...viaProxy('sink.test:3443'),
        },
        body: JSON.stringify({ url: `localhost:${s.devPort}/a` }),
      });
      const frame = new URL(((await res.json()) as { url: string }).url);
      assert.equal(frame.origin, 'https://sink.test:3445');
      assert.equal(frame.searchParams.get('port'), String(s.devPort));

      // Through the proxy: Preview's cookie is HTTPS-only, and only Sink's https:// page may frame the page.
      const open = await fetch(`${s.previewBase}${frame.pathname}${frame.search}`, {
        headers: { cookie: s.cookie, ...viaProxy('sink.test:3445') },
        redirect: 'manual',
      });
      assert.equal(open.status, 302);
      const portCookie = open.headers.get('set-cookie')!;
      assert.match(portCookie, /^__Host-sink_preview_port=\d+; Path=\/; .*; Secure$/);
      const page = await fetch(`${s.previewBase}/a`, {
        headers: {
          cookie: `${s.cookie}; ${portCookie.split(';')[0]}`,
          ...viaProxy('sink.test:3445'),
        },
      });
      assert.equal(page.status, 200);
      assert.match(
        page.headers.get('content-security-policy')!,
        /frame-ancestors 'self' https:\/\/sink\.test:3443/,
      );

      // Live reload's connection: the proxy may pass its own Host; the browser's address comes from X-Forwarded-Host.
      const hmr = new WebSocket(`${s.previewBase.replace('http', 'ws')}/`, {
        headers: {
          cookie: `${s.cookie}; ${portCookie.split(';')[0]}`,
          origin: 'https://sink.test:3445',
          ...viaProxy('sink.test:3445'),
        },
      });
      const hello = JSON.parse(
        String(
          await new Promise((resolve, reject) => {
            hmr.on('message', resolve);
            hmr.on('error', reject);
          }),
        ),
      );
      assert.equal(hello.hello, 'hmr');
      hmr.close();
    }, behindProxy);
  });

  it('stays http:// without a proxy, and never trusts a forwarded header unless told to', async () => {
    await withPreview(async (s) => {
      const res = await fetch(`${s.base}/api/preview/open`, {
        method: 'POST',
        headers: {
          cookie: s.cookie,
          'Content-Type': 'application/json',
          ...viaProxy('evil.test:443'),
        },
        body: JSON.stringify({ url: `localhost:${s.devPort}/a` }),
      });
      const frame = new URL(((await res.json()) as { url: string }).url);
      assert.equal(frame.origin, s.previewBase);
      const open = await fetch(frame, {
        headers: { cookie: s.cookie, ...viaProxy('evil.test:443') },
        redirect: 'manual',
      });
      assert.doesNotMatch(open.headers.get('set-cookie')!, /Secure/);
    });
  });
});
