import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { WebSocket, WebSocketServer } from 'ws';
import {
  WORKSPACE_BUILD_HEADER,
  WORKSPACE_PROTOCOL,
  WORKSPACE_PROTOCOL_HEADER,
  WORKSPACE_TOKEN_HEADER,
  type WorkspaceErrorBody,
} from '@sink/shared';
import { TOKEN, startService, type Running } from './helpers.js';

// M1 part 3 (SINK-ARCHITECTURE.md, section 5.1): `/forward/<port>/…` reaches a program's port inside the Workspace,
// live connections included, for Preview and dsh. Proof from section 9c: a real dev server's live reload works through it.

const forwardHeaders = {
  [WORKSPACE_TOKEN_HEADER]: TOKEN,
  [WORKSPACE_PROTOCOL_HEADER]: String(WORKSPACE_PROTOCOL),
};

async function listen(server: http.Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

describe('Workspace service: forwarding to a port', () => {
  let ws: Running;
  let app: http.Server;
  let appPort: number;
  let seen: http.IncomingMessage['headers'] = {};
  let echoes: WebSocketServer;

  before(async () => {
    ws = await startService();
    app = http.createServer((req, res) => {
      seen = req.headers;
      if (req.url?.startsWith('/stream')) {
        res.writeHead(200, { 'content-type': 'text/plain', 'x-app': 'yes' });
        res.write('first ');
        setTimeout(() => res.end('second'), 200);
        return;
      }
      let body = '';
      req.on('data', (d: Buffer) => (body += d.toString()));
      req.on('end', () => {
        res.writeHead(201, { 'content-type': 'application/json', 'set-cookie': 'app=1; Path=/' });
        res.end(JSON.stringify({ method: req.method, url: req.url, body }));
      });
    });
    appPort = await listen(app);
    echoes = new WebSocketServer({ server: app });
    echoes.on('connection', (socket, req) => {
      socket.send(`hello ${req.url} ${socket.protocol}`);
      socket.on('message', (m) => socket.send(`echo ${String(m)}`));
    });
  });
  after(async () => {
    echoes.close();
    app.closeAllConnections();
    app.close();
    await ws.close();
  });

  it('passes a request on, with its method, address, query and body, and the answer back', async () => {
    const res = await fetch(`${ws.base}/forward/${appPort}/api/items?x=1&y=2`, {
      method: 'POST',
      headers: { ...forwardHeaders, authorization: 'Basic dXNlcjpwYXNz', 'x-custom': 'kept' },
      body: 'payload',
    });
    assert.equal(res.status, 201);
    assert.deepEqual(await res.json(), {
      method: 'POST',
      url: '/api/items?x=1&y=2',
      body: 'payload',
    });
    assert.equal(res.headers.get('set-cookie'), 'app=1; Path=/');
    assert.equal(
      res.headers.get(WORKSPACE_PROTOCOL_HEADER),
      null,
      'nothing of the service’s own in the answer',
    );
    assert.equal(res.headers.get(WORKSPACE_BUILD_HEADER), null);
    // The program sees the browser's own sign-in, and nothing of Sink's.
    assert.equal(seen.authorization, 'Basic dXNlcjpwYXNz');
    assert.equal(seen['x-custom'], 'kept');
    assert.equal(seen[WORKSPACE_TOKEN_HEADER], undefined);
    assert.equal(seen[WORKSPACE_PROTOCOL_HEADER], undefined);
  });

  it('forwards the bare port address as /', async () => {
    const res = await fetch(`${ws.base}/forward/${appPort}`, { headers: forwardHeaders });
    assert.equal(((await res.json()) as { url: string }).url, '/');
  });

  it('streams the answer as it comes', async () => {
    const res = await fetch(`${ws.base}/forward/${appPort}/stream`, { headers: forwardHeaders });
    assert.equal(res.headers.get('x-app'), 'yes');
    const reader = res.body!.getReader();
    const first = await reader.read();
    assert.equal(
      Buffer.from(first.value!).toString(),
      'first ',
      'the first part arrived before the second was written',
    );
    let rest = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      rest += Buffer.from(value).toString();
    }
    assert.equal(rest, 'second');
  });

  it('refuses without the token, and answers plainly when nothing listens', async () => {
    const noToken = await fetch(`${ws.base}/forward/${appPort}/`, {
      headers: {
        [WORKSPACE_PROTOCOL_HEADER]: String(WORKSPACE_PROTOCOL),
        authorization: `Bearer ${TOKEN}`,
      },
    });
    assert.equal(noToken.status, 401, 'a forwarded address takes the token only in its own header');
    const free = await new Promise<number>((resolve) => {
      const s = http.createServer().listen(0, '127.0.0.1', () => {
        const p = (s.address() as AddressInfo).port;
        s.close(() => resolve(p));
      });
    });
    const nobody = await fetch(`${ws.base}/forward/${free}/`, { headers: forwardHeaders });
    assert.equal(nobody.status, 502);
    assert.equal(((await nobody.json()) as WorkspaceErrorBody).error.kind, 'port_closed');
    for (const bad of ['/forward/0/', '/forward/70000/', '/forward/abc/', '/forward/']) {
      const res = await fetch(`${ws.base}${bad}`, { headers: forwardHeaders });
      assert.equal(res.status, 400, bad);
    }
  });

  it('forwards a live connection both ways, with its sub-protocol', async () => {
    const socket = new WebSocket(
      `${ws.base.replace('http', 'ws')}/forward/${appPort}/live?q=1`,
      'chat',
      {
        headers: forwardHeaders,
      },
    );
    const messages: string[] = [];
    socket.on('message', (m) => messages.push(String(m)));
    await new Promise<void>((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    });
    assert.equal(socket.protocol, 'chat');
    socket.send('ping');
    for (let i = 0; i < 50 && messages.length < 2; i++) await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(messages, ['hello /live?q=1 chat', 'echo ping']);
    socket.close();
  });

  it('passes on a refused live connection as the program answered', async () => {
    const plain = http.createServer((_req, res) => {
      res.writeHead(426, { 'content-type': 'text/plain' });
      res.end('no upgrades here');
    });
    const plainPort = await listen(plain);
    try {
      const status = await new Promise<number>((resolve, reject) => {
        const socket = new WebSocket(`${ws.base.replace('http', 'ws')}/forward/${plainPort}/`, {
          headers: forwardHeaders,
        });
        socket.on('open', () => reject(new Error('it opened')));
        socket.on('error', () => undefined);
        socket.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      });
      assert.equal(status, 426);
      const refused = await new Promise<number>((resolve) => {
        const socket = new WebSocket(`${ws.base.replace('http', 'ws')}/forward/${plainPort}/`, {
          headers: { [WORKSPACE_PROTOCOL_HEADER]: String(WORKSPACE_PROTOCOL) },
        });
        socket.on('error', () => undefined);
        socket.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      });
      assert.equal(refused, 401);
    } finally {
      plain.close();
    }
  });
});

describe('Workspace service: a real dev server’s live reload through the forwarding', () => {
  it('loads the page and gets Vite’s reload message after a change', async () => {
    const { createServer } = await import('vite');
    // The real path: on a Mac the temporary folder is reached through a link, and Vite's watcher reports real paths.
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sink-ws-vite-')));
    fs.writeFileSync(
      path.join(dir, 'index.html'),
      '<!doctype html><html><body><p id="v">x</p><script type="module" src="/main.js"></script></body></html>',
    );
    fs.writeFileSync(
      path.join(dir, 'main.js'),
      'document.getElementById("v").textContent = "one";\n',
    );
    const vite = await createServer({
      root: dir,
      configFile: false,
      logLevel: 'silent',
      server: { host: '127.0.0.1', port: 0, strictPort: false },
    });
    await vite.listen();
    const port = (vite.httpServer!.address() as AddressInfo).port;
    const ws = await startService();
    try {
      const page = await fetch(`${ws.base}/forward/${port}/`, { headers: forwardHeaders });
      assert.equal(page.status, 200);
      assert.match(await page.text(), /\/@vite\/client/);
      const script = await fetch(`${ws.base}/forward/${port}/main.js`, { headers: forwardHeaders });
      assert.match(await script.text(), /"one"/);

      // Vite's live connection, as its page script opens it, with Vite's own token: once through the forwarding and
      // once straight to Vite, so a failure says whether Vite or the forwarding stalled (review M2, finding 10).
      const token = (vite.config as { webSocketToken?: string }).webSocketToken ?? '';
      const query = `?token=${encodeURIComponent(token)}`;
      const open = async (url: string, headers: Record<string, string>) => {
        const socket = new WebSocket(url, 'vite-hmr', { headers });
        const messages: Array<{ type: string }> = [];
        socket.on('message', (m) => messages.push(JSON.parse(String(m)) as { type: string }));
        await new Promise<void>((resolve, reject) => {
          socket.once('open', resolve);
          socket.once('error', reject);
        });
        return { socket, messages };
      };
      const forwarded = await open(
        `${ws.base.replace('http', 'ws')}/forward/${port}/${query}`,
        forwardHeaders,
      );
      const direct = await open(`ws://127.0.0.1:${port}/${query}`, {});
      const messages = forwarded.messages;
      for (let i = 0; i < 100 && !messages.some((m) => m.type === 'connected'); i++)
        await new Promise((r) => setTimeout(r, 20));
      assert.ok(
        messages.some((m) => m.type === 'connected'),
        JSON.stringify(messages),
      );

      // Change the file until Vite notices: its file watcher may still be starting (on a Mac it can take a while).
      const reloaded = (list: Array<{ type: string }>) =>
        list.some((m) => m.type === 'full-reload' || m.type === 'update');
      let text = '';
      for (let i = 0; i < 10 && !reloaded(messages); i++) {
        text = `two-${i}`;
        fs.writeFileSync(
          path.join(dir, 'main.js'),
          `document.getElementById("v").textContent = "${text}";\n`,
        );
        for (let j = 0; j < 50 && !reloaded(messages); j++)
          await new Promise((r) => setTimeout(r, 20));
      }
      assert.ok(
        reloaded(messages),
        reloaded(direct.messages)
          ? `Vite sent a reload but the forwarding didn't pass it on: ${JSON.stringify(messages)}`
          : `Vite never sent a reload (its file watcher missed the change): ${JSON.stringify(direct.messages)}`,
      );
      const again = await fetch(`${ws.base}/forward/${port}/main.js`, { headers: forwardHeaders });
      assert.ok((await again.text()).includes(`"${text}"`), `the page has "${text}"`);
      forwarded.socket.close();
      direct.socket.close();
    } finally {
      await ws.close();
      await vite.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

// Review M2 recheck: an open Preview page (a live connection forwarded to a program's port) held the service's
// shutdown open until the browser closed it; Core then forced a stop after 7 seconds.
describe('forwarding and shutting down', () => {
  it('an open forwarded live connection never holds the shutdown open', async () => {
    const service = await startService();
    const app = http.createServer();
    const port = await listen(app);
    const echoes = new WebSocketServer({ server: app });
    const socket = new WebSocket(`${service.base.replace('http', 'ws')}/forward/${port}/`, {
      headers: forwardHeaders,
    });
    await new Promise<void>((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    });
    const closed = new Promise<void>((resolve) => socket.once('close', () => resolve()));
    const began = Date.now();
    await service.close(); // shutdown(500), then the test's folders go
    assert.ok(Date.now() - began < 3000, `took ${Date.now() - began} ms`);
    await closed;
    echoes.close();
    app.closeAllConnections();
    app.close();
  });
});
