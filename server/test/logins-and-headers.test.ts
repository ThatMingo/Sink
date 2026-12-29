import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { createSinkServer } from '../src/app.js';
import { AuthService, isAllowedHostHeader } from '../src/auth.js';
import type { SinkConfig } from '../src/config.js';
import {
  describeDevice,
  FREE_FAILURES,
  GLOBAL_FAILURES_PER_HOUR,
  LoginStore,
  MAX_FAILURE_WAIT_MS,
} from '../src/logins.js';
import type { SinkStore } from '../src/store.js';
import { createMockConnector, createTestWorkspace, type TestWorkspace } from './test-helpers.js';

// Audit 2026-12-07, findings 4, 9, 10 and 14.

const PASSWORD = 'test-pass-secret-123';

interface Running {
  base: string;
  port: number;
  sink: ReturnType<typeof createSinkServer>;
  store: SinkStore;
  login: (userAgent?: string) => Promise<string>;
}

async function withServer(
  ws: TestWorkspace,
  run: (s: Running) => Promise<void>,
  overrides: Partial<SinkConfig> = {},
): Promise<void> {
  const config = { ...ws.config, ...overrides };
  const store = ws.store;
  const sink = createSinkServer({
    config,
    store,
    litellm: ws.litellm,
    connectors: {
      claude: createMockConnector('claude'),
      codex: createMockConnector('codex'),
      pi: createMockConnector('pi'),
    },
  });
  await new Promise<void>((resolve) => sink.server.listen(0, '127.0.0.1', resolve));
  const port = (sink.server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  const password = config.users.admin;
  try {
    await run({
      base,
      port,
      sink,
      store,
      login: async (userAgent?: string) => {
        const res = await fetch(`${base}/api/auth/login`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(userAgent ? { 'User-Agent': userAgent } : {}),
          },
          body: JSON.stringify({ username: 'admin', password }),
        });
        assert.equal(res.status, 200, await res.clone().text());
        return res.headers.get('set-cookie')!.split(';')[0];
      },
    });
  } finally {
    await sink.close();
  }
}

async function signedIn(base: string, cookie: string): Promise<boolean> {
  const res = await fetch(`${base}/api/auth/status`, { headers: { cookie } });
  return ((await res.json()) as { authenticated: boolean }).authenticated;
}

function wrongPassword(base: string): Promise<Response> {
  return fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'wrong-password' }),
  });
}

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const MAC_CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

describe('Finding 4: sign-ins live on the server', () => {
  it('Log out really ends the login: the old cookie stops working', async () => {
    const ws = createTestWorkspace();
    try {
      await withServer(ws, async ({ base, login }) => {
        const cookie = await login();
        assert.equal(await signedIn(base, cookie), true);
        const out = await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { cookie } });
        assert.equal(out.status, 200);
        assert.equal(await signedIn(base, cookie), false);
        assert.equal((await fetch(`${base}/api/projects`, { headers: { cookie } })).status, 401);
      });
    } finally {
      ws.cleanup();
    }
  });

  it('a correctly signed cookie for a login the server never made is refused', async () => {
    const ws = createTestWorkspace();
    try {
      await withServer(ws, async ({ base }) => {
        // What an agent with the signing key could make (audit finding 2).
        const forged = new AuthService(ws.config).createSessionToken('admin', crypto.randomUUID());
        assert.equal(await signedIn(base, `sink_session=${encodeURIComponent(forged)}`), false);
      });
    } finally {
      ws.cleanup();
    }
  });

  it('lists signed-in devices and signs out the others, closing their live connections', async () => {
    const ws = createTestWorkspace();
    try {
      await withServer(ws, async ({ base, port, login }) => {
        const mac = await login(MAC_CHROME);
        const phone = await login(IPHONE_SAFARI);
        const third = await login();

        const list = await fetch(`${base}/api/auth/logins`, { headers: { cookie: mac } });
        assert.equal(list.status, 200);
        const { devices } = (await list.json()) as {
          devices: Array<{ device: string; current: boolean }>;
        };
        assert.equal(devices.length, 3);
        assert.deepEqual(
          devices.filter((d) => d.current).map((d) => d.device),
          ['Chrome on Mac'],
        );
        assert.ok(devices.some((d) => d.device === 'Safari on iPhone'));
        assert.ok(!JSON.stringify(devices).includes('id'), 'login ids stay on the server');

        // The phone has a live connection open.
        const phoneWs = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { cookie: phone } });
        await new Promise((resolve, reject) => {
          phoneWs.once('message', resolve);
          phoneWs.once('error', reject);
        });
        const closed = new Promise<number>((resolve) =>
          phoneWs.once('close', (code) => resolve(code)),
        );

        const res = await fetch(`${base}/api/auth/logins/sign-out-others`, {
          method: 'POST',
          headers: { cookie: mac, origin: base },
        });
        assert.equal(res.status, 200);
        assert.deepEqual(await res.json(), { signedOut: 2 });
        assert.equal(await closed, 4401);

        assert.equal(await signedIn(base, mac), true);
        assert.equal(await signedIn(base, phone), false);
        assert.equal(await signedIn(base, third), false);
        const after = (await (
          await fetch(`${base}/api/auth/logins`, { headers: { cookie: mac } })
        ).json()) as {
          devices: unknown[];
        };
        assert.equal(after.devices.length, 1);
      });
    } finally {
      ws.cleanup();
    }
  });

  it('a signed-out device stays signed out after a restart', async () => {
    const ws = createTestWorkspace();
    try {
      let mac = '';
      let phone = '';
      let tablet = '';
      const post = async (base: string, address: string, cookie: string) => {
        const headers = { cookie, origin: base };
        const res = await fetch(`${base}/api/auth/${address}`, { method: 'POST', headers });
        assert.equal(res.status, 200);
      };
      await withServer(ws, async ({ base, login }) => {
        mac = await login(MAC_CHROME);
        phone = await login(IPHONE_SAFARI);
        await post(base, 'logins/sign-out-others', mac);
      });
      await withServer(ws, async ({ base, login }) => {
        assert.equal(await signedIn(base, phone), false, 'after Sign out other devices');
        assert.equal(await signedIn(base, mac), true);
        tablet = await login();
        await post(base, 'logout', tablet);
      });
      await withServer(ws, async ({ base }) => {
        assert.equal(await signedIn(base, tablet), false, 'after Log out');
        assert.equal(await signedIn(base, mac), true);
      });
    } finally {
      ws.cleanup();
    }
  });

  it("another page cannot sign the owner's devices out", async () => {
    const ws = createTestWorkspace();
    try {
      await withServer(ws, async ({ base, login }) => {
        const cookie = await login();
        const res = await fetch(`${base}/api/auth/logins/sign-out-others`, {
          method: 'POST',
          headers: { cookie, origin: 'http://evil.example' },
        });
        assert.equal(res.status, 403);
        assert.equal((await fetch(`${base}/api/auth/logins`)).status, 401);
      });
    } finally {
      ws.cleanup();
    }
  });

  it('a restart keeps logins; a new password ends them', async () => {
    const ws = createTestWorkspace();
    try {
      let cookie = '';
      await withServer(ws, async ({ login }) => {
        cookie = await login();
      });
      const saved = JSON.parse(
        fs.readFileSync(path.join(ws.dataDir, 'logins.json'), 'utf8'),
      ) as Record<string, unknown>;
      assert.ok(!JSON.stringify(saved).includes(PASSWORD), 'the password itself is never saved');
      assert.equal(
        (fs.statSync(path.join(ws.dataDir, 'logins.json')).mode & 0o777).toString(8),
        '600',
      );

      // Same password: still signed in after a restart.
      await withServer(
        ws,
        async ({ base }) => {
          assert.equal(await signedIn(base, cookie), true);
        },
        { users: { admin: PASSWORD } },
      );

      // New password: every old login ends.
      await withServer(
        ws,
        async ({ base, login }) => {
          assert.equal(await signedIn(base, cookie), false);
          const fresh = await login();
          assert.equal(await signedIn(base, fresh), true);
        },
        { users: { admin: 'a-brand-new-password-456' } },
      );
    } finally {
      ws.cleanup();
    }
  });

  it('logins still renew on use, so a used browser stays signed in', () => {
    const ws = createTestWorkspace({ cookieTtlMs: 60_000 });
    try {
      const store = new LoginStore({ dataDir: ws.dataDir, users: ws.config.users, ttlMs: 60_000 });
      const login = store.create('admin', 'Chrome on Mac');
      const record = store.list('admin')[0];
      assert.equal(record.id, login.id);
      assert.equal(store.isLive(login.id, 'admin'), true);
      assert.equal(store.isLive(login.id, 'someone-else'), false);
      store.touch(login.id);
      store.flush();
      const reread = new LoginStore({ dataDir: ws.dataDir, users: ws.config.users, ttlMs: 60_000 });
      assert.equal(reread.isLive(login.id), true);
    } finally {
      ws.cleanup();
    }
  });

  it('names devices in plain words', () => {
    assert.equal(describeDevice(IPHONE_SAFARI), 'Safari on iPhone');
    assert.equal(describeDevice(MAC_CHROME), 'Chrome on Mac');
    assert.equal(
      describeDevice(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0',
      ),
      'Edge on Windows',
    );
    assert.equal(
      describeDevice('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0'),
      'Firefox on Linux',
    );
    assert.equal(describeDevice(undefined), 'Unknown device');
  });
});

describe('Finding 10: slower password guessing', () => {
  it('waits longer after each wrong password, refuses even the right one while waiting, and logs no password', async () => {
    const ws = createTestWorkspace();
    try {
      await withServer(ws, async ({ base, store }) => {
        for (let i = 0; i < FREE_FAILURES; i++) {
          assert.equal((await wrongPassword(base)).status, 401);
        }
        const blocked = await wrongPassword(base);
        assert.equal(blocked.status, 429);
        assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
        assert.match(
          ((await blocked.json()) as { error: string }).error,
          /Try again in \d+ seconds?/,
        );

        const right = await fetch(`${base}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'admin', password: PASSWORD }),
        });
        assert.equal(right.status, 429, 'no password is checked during the wait');

        const errors = store.getRecentErrors().filter((e) => e.source === 'sign-in');
        assert.equal(errors.length, FREE_FAILURES);
        assert.match(errors.at(-1)!.message, /Wrong username or password from .* \(5 in a row\)/);
        assert.ok(
          errors.every(
            (e) => !e.message.includes('wrong-password') && !e.message.includes('admin'),
          ),
        );
      });
    } finally {
      ws.cleanup();
    }
  });

  it('doubles the wait up to 15 minutes, survives a restart, and a good login clears it', () => {
    const ws = createTestWorkspace();
    try {
      const t0 = Date.now();
      const store = new LoginStore({ dataDir: ws.dataDir, users: ws.config.users, ttlMs: 60_000 });
      for (let i = 0; i < FREE_FAILURES - 1; i++) store.recordFailure('10.0.0.9', t0);
      assert.equal(store.waitMs('10.0.0.9', t0), 0, 'a few typos cost nothing');
      store.recordFailure('10.0.0.9', t0);
      assert.equal(store.waitMs('10.0.0.9', t0), 1000);
      store.recordFailure('10.0.0.9', t0);
      assert.equal(store.waitMs('10.0.0.9', t0), 2000);
      store.recordFailure('10.0.0.9', t0);
      assert.equal(store.waitMs('10.0.0.9', t0), 4000);
      for (let i = 0; i < 30; i++) store.recordFailure('10.0.0.9', t0);
      assert.equal(store.waitMs('10.0.0.9', t0), MAX_FAILURE_WAIT_MS);
      assert.equal(store.waitMs('10.0.0.10', t0), 0, 'other addresses are not affected');

      const restarted = new LoginStore({
        dataDir: ws.dataDir,
        users: ws.config.users,
        ttlMs: 60_000,
      });
      assert.equal(
        restarted.waitMs('10.0.0.9', t0),
        MAX_FAILURE_WAIT_MS,
        'a restart does not reset the wait',
      );
      restarted.clearFailures('10.0.0.9');
      assert.equal(restarted.waitMs('10.0.0.9', t0), 0);
    } finally {
      ws.cleanup();
    }
  });

  it('limits wrong passwords from all addresses together', () => {
    const ws = createTestWorkspace();
    try {
      const t0 = Date.now();
      const store = new LoginStore({ dataDir: ws.dataDir, users: ws.config.users, ttlMs: 60_000 });
      for (let i = 0; i < GLOBAL_FAILURES_PER_HOUR; i++)
        store.recordFailure(`10.1.${Math.floor(i / 200)}.${i % 200}`, t0);
      assert.ok(store.waitMs('10.9.9.9', t0) > 0, 'a new address waits too');
      assert.equal(store.waitMs('10.9.9.9', t0 + 60 * 60 * 1000 + 1), 0, 'the hour passes');
    } finally {
      ws.cleanup();
    }
  });

  it('warns in Diagnostics when the password is shorter than 16 characters', async () => {
    const ws = createTestWorkspace();
    try {
      await withServer(
        ws,
        async ({ base, store }) => {
          await fetch(`${base}/api/auth/status`);
          const warning = store
            .getRecentErrors()
            .find((e) => e.source === 'sign-in' && /shorter than 16/.test(e.message));
          assert.ok(warning);
          assert.ok(!warning.message.includes('short-pass'));
        },
        { users: { admin: 'short-pass' } },
      );
    } finally {
      ws.cleanup();
    }
  });
});

describe('Finding 9: no framing of Sink', () => {
  it("Sink's answers forbid other pages from showing Sink in a frame", async () => {
    const ws = createTestWorkspace();
    try {
      await withServer(ws, async ({ base }) => {
        for (const url of [`${base}/`, `${base}/api/auth/status`]) {
          const res = await fetch(url);
          assert.equal(res.headers.get('content-security-policy'), "frame-ancestors 'self'");
          assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
        }
      });
    } finally {
      ws.cleanup();
    }
  });
});

describe("Finding 14: only Sink's own addresses", () => {
  it('accepts plain addresses, localhost, this machine and listed names; refuses others', () => {
    assert.equal(isAllowedHostHeader('192.168.1.20:3001'), true);
    assert.equal(isAllowedHostHeader('127.0.0.1'), true);
    assert.equal(isAllowedHostHeader('[::1]:3001'), true);
    assert.equal(isAllowedHostHeader('localhost:3091'), true);
    assert.equal(isAllowedHostHeader('LOCALHOST'), true);
    assert.equal(isAllowedHostHeader(undefined), true);
    assert.equal(isAllowedHostHeader('rebind.evil.example:3001'), false);
    assert.equal(isAllowedHostHeader('sink.example:3001'), false);
    assert.equal(isAllowedHostHeader('sink.example:3001', ['sink.example']), true);
    assert.equal(isAllowedHostHeader('anything.example', ['*']), true);
    assert.equal(isAllowedHostHeader(''), false);
  });

  it("refuses requests and live connections that name Sink by a stranger's name", async () => {
    const ws = createTestWorkspace();
    try {
      await withServer(ws, async ({ base, port, login }) => {
        const cookie = await login();
        const http = await import('node:http');
        const status = (host: string) =>
          new Promise<number>((resolve, reject) => {
            const req = http.request(
              { host: '127.0.0.1', port, path: '/api/auth/status', headers: { host, cookie } },
              (res) => {
                res.resume();
                resolve(res.statusCode ?? 0);
              },
            );
            req.on('error', reject);
            req.end();
          });
        assert.equal(await status('rebind.evil.example'), 421);
        assert.equal(await status(`127.0.0.1:${port}`), 200);

        const sock = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
          headers: { cookie, host: 'rebind.evil.example' },
        });
        const result = await new Promise<string>((resolve) => {
          sock.once('open', () => resolve('open'));
          sock.once('error', () => resolve('refused'));
        });
        assert.equal(result, 'refused');
        assert.equal(await signedIn(base, cookie), true);
      });
    } finally {
      ws.cleanup();
    }
  });
});
