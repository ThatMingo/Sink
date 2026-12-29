import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import net from 'node:net';
import { after, before, describe, it } from 'node:test';
import { WORKSPACE_PROTOCOL, WORKSPACE_PROTOCOL_HEADER } from '@sink/shared';
import type { AuthService } from '../src/auth.js';
import { NO_ANSWER_IN_TIME, createAuthProxy } from '../src/auth-proxy.js';
import { WorkspaceClient } from '../src/workspace/client.js';
import { setWorkspaceHost } from '../src/workspace/host.js';
import { LocalWorkspace } from '../src/workspace/local.js';

// Review M2, finding 8: failed connections could pile up or stay open. Waits for a service that doesn't come back
// stayed on a list; Preview's forwarding waited for ever for a page's first answer, kept the Workspace's end open
// after the browser went, and a reply cut off in the middle of an error became an uncaught failure.

async function until(test: () => boolean, ms: number, what: string): Promise<void> {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe('Waits for the workspace service that run out leave at once', () => {
  it('a timed-out wait is removed from the list straight away', async () => {
    const local = LocalWorkspace.begin({ roots: ['/'], build: 'test', onLog: () => {} });
    try {
      const waits = Array.from({ length: 10 }, () => local.ready(1).catch(() => 'timed out'));
      assert.deepEqual(await Promise.all(waits), Array(10).fill('timed out'));
      // Only the first answer can reach the list's length: ten waits that ran out are gone from it.
      assert.equal((local as unknown as { waiters: unknown[] }).waiters.length, 0);
      await local.ready(30_000);
    } finally {
      await local.stop();
    }
  });
});

describe("Preview's forwarding gives up on a silent page and closes both ends", () => {
  let service: http.Server;
  let serviceUrl: string;
  let proxy: http.Server;
  let proxyUrl: string;
  /** How the fake workspace service answers a forwarded request. */
  let answer: (req: http.IncomingMessage, res: http.ServerResponse) => void;
  let upgrade: (socket: import('node:stream').Duplex) => void;
  /** Requests that reached the fake service, and whether each was closed. */
  const reached: Array<{ closed: boolean }> = [];
  const unhandled: unknown[] = [];
  const upgraded: Array<import('node:stream').Duplex> = [];
  const onUnhandled = (err: unknown) => unhandled.push(err);

  before(async () => {
    process.on('unhandledRejection', onUnhandled);
    process.on('uncaughtException', onUnhandled);
    service = http.createServer((req, res) => {
      const seen = { closed: false };
      reached.push(seen);
      res.on('close', () => (seen.closed = true));
      answer(req, res);
    });
    service.on('upgrade', (req, socket) => {
      const seen = { closed: false };
      reached.push(seen);
      // Read it, so its end is noticed; the other side closing it is an end (or a reset).
      socket.resume();
      upgraded.push(socket);
      for (const event of ['end', 'close', 'error']) socket.on(event, () => (seen.closed = true));
      upgrade(socket);
    });
    await new Promise<void>((r) => service.listen(0, '127.0.0.1', r));
    serviceUrl = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
    const client = new WorkspaceClient({ url: serviceUrl, token: 't'.repeat(40) });
    setWorkspaceHost({ client, roots: ['/'], ready: async () => {}, problem: null });
    const auth = {
      isAllowedHost: () => true,
      getSessionToken: () => 'signed-in',
      verifySessionToken: () => ({ username: 'admin' }),
    } as unknown as AuthService;
    proxy = createAuthProxy({
      auth,
      sinkOrigin: () => null,
      trustProxy: false,
      route: () => ({ port: 4321 }),
      noAnswerText: 'Nothing answers at that port.',
      firstAnswerMs: 300,
    });
    await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r));
    proxyUrl = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
  });
  after(async () => {
    process.off('unhandledRejection', onUnhandled);
    process.off('uncaughtException', onUnhandled);
    setWorkspaceHost(null);
    for (const socket of upgraded) socket.destroy();
    await new Promise((r) => proxy.close(r));
    service.closeAllConnections();
    await new Promise((r) => service.close(r));
  });

  it('a page that never answers gets "no answer in time", and the Workspace end is closed', async () => {
    reached.length = 0;
    answer = () => undefined;
    const started = Date.now();
    const res = await fetch(`${proxyUrl}/slow`);
    assert.equal(res.status, 504);
    assert.equal(await res.text(), NO_ANSWER_IN_TIME);
    assert.ok(Date.now() - started < 5000);
    await until(() => reached[0]?.closed === true, 2000, 'the Workspace end closed');
  });

  it('the browser leaving while the page is silent closes the Workspace end', async () => {
    reached.length = 0;
    answer = () => undefined;
    const ac = new AbortController();
    const pending = fetch(`${proxyUrl}/slow`, { signal: ac.signal }).catch(() => 'aborted');
    await until(() => reached.length === 1, 2000, 'the request reached the service');
    ac.abort();
    assert.equal(await pending, 'aborted');
    await until(() => reached[0]!.closed, 2000, 'the Workspace end closed');
  });

  it('a service error cut off in the middle is said plainly, with no uncaught failure', async () => {
    unhandled.length = 0;
    answer = (_req, res) => {
      res.writeHead(502, {
        [WORKSPACE_PROTOCOL_HEADER]: String(WORKSPACE_PROTOCOL),
        'content-type': 'application/json',
        'content-length': '500',
      });
      res.write('{"error":{"kind":"fail');
      setTimeout(() => res.socket?.destroy(), 50);
    };
    const res = await fetch(`${proxyUrl}/broken`);
    assert.equal(res.status, 502);
    assert.equal(await res.text(), 'Workspace not reachable');
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(unhandled, []);
  });

  it('a page cut off after it began closes the browser end too, never leaving it waiting', async () => {
    answer = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html', 'content-length': '1000' });
      res.write('<h1>half');
      setTimeout(() => res.socket?.destroy(), 50);
    };
    const res = await fetch(`${proxyUrl}/half`);
    assert.equal(res.status, 200);
    // The body ends in an error (cut off), not after the time limit, and no words are glued onto the page.
    const started = Date.now();
    await assert.rejects(res.text());
    assert.ok(Date.now() - started < 2000);
  });

  it('a live connection the page never takes gets an answer in time, and both ends close', async () => {
    reached.length = 0;
    upgrade = () => undefined;
    const port = (proxy.address() as AddressInfo).port;
    const socket: Socket = net.connect(port, '127.0.0.1');
    let text = '';
    socket.on('data', (d: Buffer) => (text += d.toString()));
    const closed = new Promise((r) => socket.on('close', r));
    socket.write(
      `GET /live HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n` +
        `Origin: http://127.0.0.1:${port}\r\nSec-WebSocket-Version: 13\r\n` +
        'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n',
    );
    await closed;
    assert.match(text, /^HTTP\/1\.1 504/);
    await until(() => reached[0]?.closed === true, 2000, 'the Workspace end closed');
  });
});
