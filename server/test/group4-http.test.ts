import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { createSinkServer, isSameOriginUpgrade } from '../src/app.js';
import { createMockConnector, createTestWorkspace, type TestWorkspace } from './test-helpers.js';

interface Running {
  ws: TestWorkspace;
  base: string;
  port: number;
  login: () => Promise<string>;
}

async function withServer(
  run: (s: Running & { broadcast: (event: never) => void }) => Promise<void>,
  options: { cookieTtlMs?: number; heartbeatMs?: number } = {},
): Promise<void> {
  const ws = createTestWorkspace(
    options.cookieTtlMs !== undefined ? { cookieTtlMs: options.cookieTtlMs } : {},
  );
  const sink = createSinkServer({
    config: ws.config,
    store: ws.store,
    litellm: ws.litellm,
    connectors: {
      claude: createMockConnector('claude'),
      codex: createMockConnector('codex'),
      pi: createMockConnector('pi'),
    },
    heartbeatMs: options.heartbeatMs,
  });
  await new Promise<void>((resolve) => sink.server.listen(0, '127.0.0.1', resolve));
  const port = (sink.server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  try {
    await run({
      broadcast: sink.broadcast as (event: never) => void,
      ws,
      base,
      port,
      login: async () => {
        const res = await fetch(`${base}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'admin', password: 'test-pass-secret-123' }),
        });
        assert.equal(res.status, 200);
        return res.headers.get('set-cookie')!.split(';')[0];
      },
    });
  } finally {
    await sink.close();
    ws.cleanup();
  }
}

function open(port: number, headers: Record<string, string>): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
    socket.once('open', () => resolve(socket));
    socket.once('error', reject);
  });
}

const closed = (socket: WebSocket): Promise<number> =>
  new Promise((resolve) => socket.once('close', (code) => resolve(code)));

describe('Group 4 — live connection and HTTP', () => {
  it('SINK-WEB §2: authenticated use renews the same sign-in and its live connection', () =>
    withServer(async ({ base, port, login }) => {
      const first = await login();
      const socket = await open(port, { Cookie: first });
      try {
        const status = await fetch(`${base}/api/auth/status`, { headers: { Cookie: first } });
        assert.equal((await status.json()).authenticated, true);
        const renewed = status.headers.get('set-cookie');
        assert.ok(renewed, 'reopening Sink must renew the sign-in');
        assert.match(renewed, /HttpOnly; SameSite=Lax; Max-Age=3600/);

        const cookie = renewed.split(';')[0];
        const bootstrap = await fetch(`${base}/api/bootstrap`, { headers: { Cookie: cookie } });
        assert.equal(bootstrap.status, 200);
        const afterUse = bootstrap.headers.get('set-cookie');
        assert.ok(afterUse, 'authenticated API use must renew the sign-in');
        assert.notEqual(afterUse.split(';')[0], first);

        const code = closed(socket);
        await fetch(`${base}/api/auth/logout`, {
          method: 'POST',
          headers: { Cookie: afterUse.split(';')[0] },
        });
        assert.equal(await code, 4401);
      } finally {
        socket.terminate();
      }
    }));

  it('SINK-55: a browser that takes nothing in is dropped instead of filling the memory', () =>
    withServer(async ({ port, login, broadcast }) => {
      const socket = await open(port, { Cookie: await login() });
      const end = closed(socket);
      socket.pause();
      const event = { type: 'error', message: 'x'.repeat(4 * 1024 * 1024) } as never;
      for (let i = 0; i < 24; i += 1) broadcast(event);
      await new Promise((r) => setTimeout(r, 50));
      socket.resume();
      assert.equal(await end, 1006);
    }));

  it("SINK-50: signing out closes that sign-in's open connections, not others", () =>
    withServer(async ({ base, port, login }) => {
      const first = await login();
      await new Promise((r) => setTimeout(r, 5));
      const second = await login();
      const a = await open(port, { Cookie: first });
      const b = await open(port, { Cookie: second });
      const code = closed(a);
      await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { Cookie: first } });
      assert.equal(await code, 4401);
      assert.equal(b.readyState, WebSocket.OPEN);
      b.terminate();
    }));

  it('SINK-50: a connection ends when its sign-in expires', () =>
    withServer(
      async ({ port, login }) => {
        const socket = await open(port, { Cookie: await login() });
        assert.equal(await closed(socket), 4401);
      },
      { cookieTtlMs: 250, heartbeatMs: 50 },
    ));

  it("SINK-50: another site's page can not open the live connection", () =>
    withServer(async ({ base, port, login }) => {
      const cookie = await login();
      await assert.rejects(
        () => open(port, { Cookie: cookie, Origin: 'http://evil.example' }),
        /403/,
      );
      await assert.rejects(() => open(port, { Origin: base }), /401/);
      (await open(port, { Cookie: cookie, Origin: base })).terminate();
      // Behind a trusted proxy the public host counts; without one it is ignored.
      const headers = {
        origin: 'https://sink.example',
        host: '10.0.0.1',
        'x-forwarded-host': 'sink.example',
      };
      assert.equal(isSameOriginUpgrade({ headers }, true), true);
      assert.equal(isSameOriginUpgrade({ headers }, false), false);
    }));

  it('SINK-56/57: uploads work with the new upload library and without cookie-parser', () =>
    withServer(async ({ base, login }) => {
      const form = new FormData();
      form.append('file', new Blob(['hello'], { type: 'text/plain' }), '测试 file.txt');
      const cookie = await login();
      const res = await fetch(`${base}/api/attachments`, {
        method: 'POST',
        headers: { Cookie: cookie },
        body: form,
      });
      assert.equal(res.status, 201);
      const { attachment } = (await res.json()) as { attachment: { id: string; name: string } };
      assert.equal(attachment.name, '测试 file.txt');

      const big = new FormData();
      big.append('file', new Blob([new Uint8Array(21 * 1024 * 1024)]), 'big.bin');
      const tooBig = await fetch(`${base}/api/attachments`, {
        method: 'POST',
        headers: { Cookie: cookie },
        body: big,
      });
      assert.equal(tooBig.status, 413);

      // SINK-65: a name with any characters is served again.
      const back = await fetch(`${base}/api/attachments/${attachment.id}`, {
        headers: { Cookie: cookie },
      });
      assert.equal(back.status, 200);
      assert.equal(await back.text(), 'hello');
      assert.match(
        back.headers.get('content-disposition')!,
        /filename\*=UTF-8''%E6%B5%8B%E8%AF%95%20file\.txt/,
      );
    }));

  it('SINK-65: a pasted text with an emoji name is served again', () =>
    withServer(async ({ base, login }) => {
      const cookie = await login();
      const res = await fetch(`${base}/api/attachments`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: '📄 "notes"', textContent: 'abc' }),
      });
      const { attachment } = (await res.json()) as { attachment: { id: string } };
      const back = await fetch(`${base}/api/attachments/${attachment.id}`, {
        headers: { Cookie: cookie },
      });
      assert.equal(back.status, 200);
    }));

  it('every API route needs a sign-in', () =>
    withServer(async ({ base }) => {
      for (const p of ['/api/bootstrap', '/api/settings', '/api/diagnostics', '/api/projects']) {
        assert.equal((await fetch(base + p)).status, 401, p);
      }
      assert.ok(http.STATUS_CODES[401]);
    }));
});
