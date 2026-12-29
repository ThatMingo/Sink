// Preview shows the web app being built at its local address (PREVIEW.md "Web pages"). Sink runs on a server, so
// "localhost" is the server's machine: the page comes through Sink, behind its login, and a dev server with absolute
// paths and live reload (Vite) works in it. Run's "Open in Preview" lands there too. Needs Vite (web's dev dependency).
// Run on a fresh fake server (no Run command saved yet):
//   SINK_URL=http://127.0.0.1:3091 node web/test/preview-web-browser.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const shared = await import(pathToFileURL(path.join(here, '../../shared/dist/index.js')).href);
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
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
    data: { modules: { enabled: { preview: true, run: true } } },
  });
  let l = shared.createDefaultLayoutState();
  l = shared.dropPanelOnTile(l, 'preview', shared.findPanelLocation(l, 'chat').tileId, 'right');
  l = shared.dropPanelOnTile(l, 'run', shared.findPanelLocation(l, 'chat').tileId, 'bottom');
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
    'through Sink',
    !!src && new URL(src).port !== String(free) && src.includes(`port=${free}`),
    `frame address ${src}`,
  );

  // 2. Live reload: a changed file shows by itself.
  fs.writeFileSync(
    path.join(appDir, 'main.js'),
    'document.getElementById("t").textContent = "changed live";',
  );
  check('live reload', await sees('changed live'), 'the change did not show without a reload');

  // 3. Reload loads the page again.
  await page.getByRole('button', { name: 'Reload' }).first().click();
  check('Reload', await sees('changed live'), 'the page did not come back after Reload');

  // 4. Nothing at an address: Preview says so in its frame instead of a blank page.
  await address.fill('localhost:1');
  await address.press('Enter');
  check(
    'nothing answers',
    await sees('Nothing answers at this address'),
    'no message for an address without a server',
  );

  // 5. Run's Open in Preview on a local address in the output.
  const echo = `node -e "console.log('ready at http://localhost:${free}/')"`;
  await page.getByRole('button', { name: 'Choose command' }).click();
  await page.getByText('Add command').last().click();
  await page.locator('input[placeholder="npm run dev"]').fill(echo);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const openBtn = page.getByRole('button', { name: 'Open in Preview' }).first();
  await openBtn.waitFor({ timeout: 10000 }).catch(() => {});
  check('Run output', (await openBtn.count()) > 0, 'no Open in Preview next to the local address');
  if (await openBtn.count()) {
    await openBtn.click();
    check(
      'Run → Preview',
      await sees('changed live'),
      'Open in Preview from Run did not show the page',
    );
  }
  // 6. The web link itself opens a browser tab with the page from Sink's machine, not the browser's own localhost.
  const link = page.locator(`a[href="http://localhost:${free}/"]`).last();
  if (await link.count()) {
    const [tab] = await Promise.all([page.waitForEvent('popup'), link.click()]);
    const ok = await tab
      .getByText('changed live')
      .waitFor({ timeout: 10000 })
      .then(
        () => true,
        () => false,
      );
    check(
      'web link',
      ok && new URL(tab.url()).port !== String(free),
      `the link opened ${tab.url()}`,
    );
    await tab.close();
  } else check('web link', false, 'no web link in the Run output');
  await page.screenshot({ path: path.join(os.tmpdir(), 'preview-web-browser.png') });
  await page.request.post(base + '/api/layout/reset', { data: {} });
} finally {
  await b.close();
  vite.kill();
}
console.log(`Preview shows pages on Sink's machine: ${checks} checks, ${failures.length} failed`);
if (failures.length) process.exitCode = 1;
