// Sink behind an HTTPS reverse proxy (going public, M0): Preview's frame comes over https:// on the port the proxy
// serves it at, the browser shows it inside Sink's https:// page, and Vite's live reload works through the proxy.
// A small Node HTTPS proxy stands in for Caddy (a made-up certificate, which the test browser accepts): it keeps the
// Host and adds X-Forwarded-Proto and X-Forwarded-Host, as Caddy does. The browser opens Sink at
// https://sink.test:3443, a name only the test browser knows (a real name, not localhost, which browsers treat as safe).
// Needs Vite (web's dev dependency) and openssl. Start a fresh fake Sink for it with:
//   SINK_TRUST_PROXY=true SINK_ALLOWED_HOSTS=sink.test SINK_PREVIEW_PUBLIC_PORT=3445 \
//     node --import tsx server/test/fake-server.ts /tmp/sink-https 3091
// then: node web/test/https-proxy-browser.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const shared = await import(pathToFileURL(path.join(here, '../../shared/dist/index.js')).href);
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import https from 'node:https';
const sinkPort = Number(process.env.SINK_PORT ?? 3091);
const base = 'https://sink.test:3443';
const failures = [];
let checks = 0;
const check = (name, ok, what) => {
  checks += 1;
  if (!ok) {
    failures.push(`${name}: ${what}`);
    console.log(`FAIL ${name}: ${what}`);
  }
};

// A small Vite app in a folder of its own.
const appDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-preview-app-'));
fs.writeFileSync(
  path.join(appDir, 'index.html'),
  '<!doctype html><h1 id="t">waiting</h1><script type="module" src="/main.js"></script>',
);
fs.writeFileSync(
  path.join(appDir, 'main.js'),
  'document.getElementById("t").textContent = "vite app ran";',
);
const free = await new Promise((r) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => r(port));
  });
});
const viteBin = path.join(here, '../../node_modules/.bin/vite');
const vite = spawn(viteBin, ['--port', String(free), '--strictPort', '--host', '127.0.0.1'], {
  cwd: appDir,
  stdio: 'ignore',
});
for (let i = 0; i < 50; i += 1) {
  if (
    await fetch(`http://127.0.0.1:${free}/`).then(
      () => true,
      () => false,
    )
  )
    break;
  await new Promise((r) => setTimeout(r, 200));
}

// The stand-in for Caddy: 3443 -> Sink, 3445 -> Preview (Sink's own port + 2 on the fake server).
const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-https-cert-'));
execFileSync(
  'openssl',
  [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '1',
    '-subj',
    '/CN=sink.test',
    '-keyout',
    path.join(certDir, 'key.pem'),
    '-out',
    path.join(certDir, 'cert.pem'),
  ],
  { stdio: 'ignore' },
);
const tls = {
  key: fs.readFileSync(path.join(certDir, 'key.pem')),
  cert: fs.readFileSync(path.join(certDir, 'cert.pem')),
};
const proxies = [];
let upgrades = 0;
for (const [from, to] of [
  [3443, sinkPort],
  [3445, sinkPort + 2],
]) {
  const forwarded = (req) => ({
    ...req.headers,
    'x-forwarded-proto': 'https',
    'x-forwarded-host': req.headers.host,
  });
  const server = https.createServer(tls, (req, res) => {
    const up = http.request(
      { host: '127.0.0.1', port: to, method: req.method, path: req.url, headers: forwarded(req) },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      },
    );
    up.on('error', () => res.destroy());
    req.pipe(up);
  });
  server.on('upgrade', (req, socket, head) => {
    upgrades += 1;
    const up = http.request({
      host: '127.0.0.1',
      port: to,
      method: req.method,
      path: req.url,
      headers: forwarded(req),
    });
    up.on('upgrade', (answer, upSocket, upHead) => {
      const lines = [`HTTP/1.1 101 Switching Protocols`];
      for (let i = 0; i < answer.rawHeaders.length; i += 2)
        lines.push(`${answer.rawHeaders[i]}: ${answer.rawHeaders[i + 1]}`);
      socket.write(`${lines.join('\r\n')}\r\n\r\n`);
      if (upHead.length) socket.write(upHead);
      if (head.length) upSocket.write(head);
      upSocket.pipe(socket).pipe(upSocket);
      socket.on('error', () => upSocket.destroy());
      upSocket.on('error', () => socket.destroy());
    });
    up.on('response', (answer) => socket.end(`HTTP/1.1 ${answer.statusCode} No\r\n\r\n`));
    up.on('error', () => socket.destroy());
    up.end();
  });
  await new Promise((r) => server.listen(from, '127.0.0.1', r));
  proxies.push(server);
}

const b = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--host-resolver-rules=MAP sink.test 127.0.0.1'],
});
const blocked = [];
try {
  const context = await b.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  // The test runner can't look up sink.test, so Sink's addresses are asked from inside the page.
  const api = (method, url, opts = {}) =>
    page.evaluate(
      async ([m, u, data]) => {
        const r = await fetch(u, {
          method: m,
          headers: data === undefined ? {} : { 'content-type': 'application/json' },
          body: data === undefined ? undefined : JSON.stringify(data),
        });
        return r.json().catch(() => ({}));
      },
      [method, url, opts.data],
    );
  page.on('console', (m) => {
    if (/Mixed Content|frame-ancestors|Refused to frame/i.test(m.text())) blocked.push(m.text());
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(base);
  const login = page.locator('#sink-login-username');
  const main = page.locator('[data-sink-main-area]');
  await login.or(main).first().waitFor();
  if (await login.isVisible()) {
    await login.fill('admin');
    await page
      .locator('input[type=password]')
      .fill(process.env.SINK_PASSWORD ?? 'test-pass-secret-123');
    await page.locator('button[type=submit]').click();
  }
  await main.waitFor();
  await api('PATCH', '/api/settings', {
    data: { modules: { enabled: { preview: true, run: true } } },
  });
  let l = shared.createDefaultLayoutState();
  l = shared.dropPanelOnTile(l, 'preview', shared.findPanelLocation(l, 'chat').tileId, 'right');
  l = shared.dropPanelOnTile(l, 'run', shared.findPanelLocation(l, 'chat').tileId, 'bottom');
  const { layout: cur } = await api('GET', '/api/bootstrap');
  await api('PUT', '/api/layout', {
    data: {
      layout: { ...l, activeProjectId: cur.activeProjectId, activeSessionId: cur.activeSessionId },
      baseRevision: cur.revision,
      saveId: 'pw' + Date.now(),
    },
  });
  await page.reload();
  await main.waitFor();
  await page.waitForTimeout(800);

  const frame = () => page.frameLocator('iframe[title="Web preview"]');
  const sees = (text) =>
    frame()
      .getByText(text)
      .waitFor({ timeout: 10000 })
      .then(
        () => true,
        () => false,
      );
  const address = page.locator('input[placeholder="localhost:5173"]').first();

  // 1. The address field: the page comes from Sink's machine, through Preview's own port.
  await address.fill(`localhost:${free}`);
  await address.press('Enter');
  check('address field', await sees('vite app ran'), 'the Vite page did not run in Preview');
  const src = await page.locator('iframe[title="Web preview"]').getAttribute('src');
  check(
    'through the proxy, over https',
    !!src && new URL(src).origin === 'https://sink.test:3445' && src.includes(`port=${free}`),
    `frame address ${src}`,
  );

  // 2. Live reload: a changed file shows by itself.
  // Saved again each second: Vite tells only a page that is connected by then, and only what changes after it began
  // to watch. Both come a moment after the page shows.
  const save = () =>
    fs.writeFileSync(
      path.join(appDir, 'main.js'),
      'document.getElementById("t").textContent = "changed live";',
    );
  save();
  const saving = setInterval(save, 1000);
  const live = await sees('changed live');
  clearInterval(saving);
  check('live reload', live, 'the change did not show without a reload');

  // 3. Sink's sign-in cookie is HTTPS-only behind the proxy, and so is Preview's, both with the `__Host-` prefix
  //    (only Secure, Path=/, no Domain): the browser kept them, so it accepted them as such.
  const cookies = await context.cookies();
  const session = cookies.find((c) => c.name === '__Host-sink_session');
  const previewCookie = cookies.find((c) => c.name === '__Host-sink_preview_port');
  check('sign-in cookie HTTPS-only', session?.secure === true, JSON.stringify(session));
  check('Preview cookie HTTPS-only', previewCookie?.secure === true, JSON.stringify(previewCookie));
  check('live reload went through the proxy', upgrades > 0, `${upgrades} live connections`);
  check('nothing blocked by the browser', blocked.length === 0, blocked.join(' | '));
  await page.screenshot({ path: path.join(os.tmpdir(), 'https-proxy-browser.png') });
  await api('POST', '/api/layout/reset', { data: {} });
} finally {
  await b.close();
  vite.kill();
  for (const p of proxies) p.close();
}
console.log(`Sink behind an HTTPS proxy: ${checks} checks, ${failures.length} failed`);
if (failures.length) process.exitCode = 1;
