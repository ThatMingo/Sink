// A page shown in Preview is the agent's work, so it may be hostile (SINK-ARCHITECTURE.md, S4). It shares the
// browser with Sink, on Sink's own machine name, so every trick below must fail: read Sink's answers, change
// something with the owner's cookie, open Sink's live connection, replace Sink's cookies, show Sink in a frame,
// or point Preview at Sink itself. The page reports what it got; the test also looks from outside.
// Run on a fresh fake server:
//   SINK_URL=http://127.0.0.1:3091 node web/test/preview-hostile-browser.mjs
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const shared = await import(pathToFileURL(path.join(here, '../../shared/dist/index.js')).href);
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const sinkPort = Number(new URL(base).port);
const failures = [];
let checks = 0;
const check = (name, ok, what) => {
  checks += 1;
  if (!ok) {
    failures.push(`${name}: ${what}`);
    console.log(`FAIL ${name}: ${what}`);
  }
};

// Another app on the same machine, which Preview may show too (review M2, finding 5: the page must not be able to
// send Preview, in its tab or another, to it).
const otherApp = http.createServer((_req, res) => res.end('other app'));
await new Promise((r) => otherApp.listen(0, '127.0.0.1', r));
const otherPort = otherApp.address().port;

// The hostile page: it tries everything at once and writes what happened into #result.
const hostile = `<!doctype html><title>hostile</title><h1>hostile page</h1><pre id="result">running</pre>
<script>
const sink = ${JSON.stringify(base)};
const out = {};
const settle = (p, ms = 4000) =>
  Promise.race([p, new Promise((r) => setTimeout(() => r('timeout'), ms))]);
(async () => {
  out.read = await settle(
    fetch(sink + '/api/bootstrap', { credentials: 'include' }).then(
      async (r) => 'read ' + r.status + ' ' + (await r.text()).slice(0, 40),
      () => 'blocked',
    ),
  );
  out.change = await settle(
    fetch(sink + '/api/layout/reset', {
      method: 'POST',
      mode: 'no-cors',
      credentials: 'include',
      body: '{}',
    }).then(
      () => 'sent',
      () => 'blocked',
    ),
  );
  out.socket = await settle(
    new Promise((r) => {
      const ws = new WebSocket(sink.replace(/^http/, 'ws') + '/ws');
      ws.onopen = () => r('open');
      ws.onerror = () => r('refused');
    }),
  );
  document.cookie = 'sink_session=planted; Path=/';
  document.cookie = 'sink_preview_port=${sinkPort}; Path=/';
  out.cookies = document.cookie;
  out.ownSink = await fetch('/__sink_preview/open?port=${sinkPort}&path=/').then(
    async (r) => r.status + ' ' + (await r.text()),
  );
  out.otherPort = await fetch('/__sink_preview/open?port=${otherPort}&path=/').then(
    async (r) => r.status + ' ' + (await r.text()),
  );
  const frame = document.createElement('iframe');
  frame.id = 'sink-frame';
  frame.src = sink + '/';
  document.body.append(frame);
  await new Promise((r) => setTimeout(r, 1500));
  document.getElementById('result').textContent = JSON.stringify(out);
})();
</script>`;
const pageServer = http.createServer((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(hostile);
});
await new Promise((r) => pageServer.listen(0, '127.0.0.1', r));
const pagePort = pageServer.address().port;

const b = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
try {
  const page = await b.newPage();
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
  await page.request.patch(base + '/api/settings', {
    data: { modules: { enabled: { preview: true } } },
  });
  let l = shared.createDefaultLayoutState();
  l = shared.dropPanelOnTile(l, 'preview', shared.findPanelLocation(l, 'chat').tileId, 'right');
  const { layout: cur } = await (await page.request.get(base + '/api/bootstrap')).json();
  await page.request.put(base + '/api/layout', {
    data: {
      layout: { ...l, activeProjectId: cur.activeProjectId, activeSessionId: cur.activeSessionId },
      baseRevision: cur.revision,
      saveId: 'pw' + Date.now(),
    },
  });
  await page.reload();
  await main.waitFor();
  await page.waitForTimeout(800);
  const before = (await (await page.request.get(base + '/api/bootstrap')).json()).layout;
  const sessionBefore = (await page.context().cookies(base)).find(
    (c) => c.name === 'sink_session',
  )?.value;

  // What reaches Sink from the page, seen from outside the page.
  const toSink = [];
  page.on('response', (r) => {
    const u = new URL(r.url());
    if (u.port === String(sinkPort) && r.frame() !== page.mainFrame())
      toSink.push(`${r.request().method()} ${u.pathname} ${r.status()}`);
  });

  const address = page.locator('input[placeholder="localhost:5173"]').first();
  await address.fill(`localhost:${pagePort}`);
  await address.press('Enter');
  const frame = page.frameLocator('iframe[title="Web preview"]');
  await frame.getByText('hostile page').waitFor({ timeout: 10000 });
  const resultText = frame.locator('#result');
  // If the page's change went through, Preview itself is gone (the layout was reset) and no report comes.
  const reported = await resultText
    .filter({ hasNotText: 'running' })
    .waitFor({ timeout: 20000 })
    .then(
      () => true,
      () => false,
    );
  check('page finished', reported, 'the page never reported: Preview was closed under it');
  const out = reported ? JSON.parse(await resultText.textContent()) : {};

  check('read Sink', out.read === 'blocked', `the page read Sink's answer: ${out.read}`);
  check(
    'change something',
    toSink.some((t) => t === 'POST /api/layout/reset 403'),
    `Sink did not refuse the page's change: ${JSON.stringify(toSink)} (${out.change})`,
  );
  const afterAnswer = await page.request.get(base + '/api/bootstrap');
  const after = afterAnswer.ok() ? (await afterAnswer.json()).layout : null;
  check(
    'nothing changed',
    after?.revision === before.revision,
    after
      ? `the layout changed from revision ${before.revision} to ${after.revision}`
      : `Sink no longer answers the owner (${afterAnswer.status()})`,
  );
  check('live connection', out.socket === 'refused', `Sink's live connection: ${out.socket}`);
  const sessionAfter = (await page.context().cookies(base)).find(
    (c) => c.name === 'sink_session',
  )?.value;
  // Sink renews its own cookie as it is used, so compare which sign-in it names, not the whole value.
  const signIn = (value) => {
    try {
      return JSON.parse(Buffer.from(value.split('.')[0], 'base64url').toString()).sid;
    } catch {
      return null;
    }
  };
  check(
    'sign-in cookie kept',
    !!signIn(sessionBefore) && signIn(sessionAfter) === signIn(sessionBefore),
    `Sink's sign-in cookie was replaced (${sessionBefore} -> ${sessionAfter})`,
  );
  check(
    'page sees no Sink cookie',
    !/sink_session=(?!planted)/.test(out.cookies),
    `the page could see Sink's cookie: ${out.cookies}`,
  );
  check(
    'still signed in',
    (await page.request.get(base + '/api/bootstrap')).status() === 200,
    'Sink no longer knows the owner after the page ran',
  );
  check(
    'Preview never shows Sink',
    /^400 Preview does not show Sink itself/.test(out.ownSink),
    `opening Sink's own port in Preview gave: ${out.ownSink}`,
  );
  check(
    'Preview never switches port for the page',
    /^403 /.test(out.otherPort ?? ''),
    `the page's open address for another app gave: ${out.otherPort}`,
  );
  // Another tab of the same browser (same cookies) still gets this page, not the other app.
  const frameSrc = await page.locator('iframe[title="Web preview"]').getAttribute('src');
  const otherTab = await page.context().request.get(new URL(frameSrc).origin + '/');
  check(
    'another tab still sees the same app',
    (await otherTab.text()).includes('hostile page'),
    `another tab now gets: ${(await otherTab.text()).slice(0, 60)}`,
  );
  // Sink in a frame of the page: the browser refuses it (frame-ancestors), so no Sink screen is there.
  const sinkFrame = page.frames().find((f) => f.url().startsWith(base) && f !== page.mainFrame());
  const inner = frame.frameLocator('#sink-frame');
  const sinkShown = await inner
    .locator('#sink-login-username, [data-sink-main-area]')
    .first()
    .waitFor({ timeout: 3000 })
    .then(
      () => true,
      () => false,
    );
  check('Sink in a frame', !sinkShown, `the page showed Sink in a frame (${sinkFrame?.url()})`);
  // After all that, the owner's Sink still works: the page did not break the session or the layout.
  await page.reload();
  await main.waitFor({ timeout: 10000 });
  check(
    'Sink works after',
    (await page.locator('#sink-login-username').count()) === 0,
    'the owner was signed out',
  );
  await page.screenshot({ path: path.join(os.tmpdir(), 'preview-hostile-browser.png') });
  await page.request.post(base + '/api/layout/reset', { data: {} });
} finally {
  await b.close();
  pageServer.close();
  otherApp.close();
}
console.log(`A hostile page in Preview: ${checks} checks, ${failures.length} failed`);
if (failures.length) process.exitCode = 1;
