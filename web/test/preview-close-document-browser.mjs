// A document in Preview can be closed, and Preview goes back to what it showed before: the web page, or the empty
// Panel with its address field (PREVIEW.md "Documents", issue 216).
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/preview-close-document-browser.mjs
// SINK_PROJECT: a folder for the fake Sink to open (default /tmp/fk/projects/demo). SHOTS: a folder for screenshots.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const { DEFAULT_MODULE_ENABLED, createDefaultLayoutState, dropPanelOnTile, findPanelLocation } =
  await import(pathToFileURL(path.join(here, '../../shared/dist/index.js')).href);
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const projectDir = process.env.SINK_PROJECT ?? '/tmp/fk/projects/demo';
let checks = 0;
let failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};
const stamp = Date.now();
const md = `close-${stamp}.md`;
const png = `close-${stamp}.png`;
fs.mkdirSync(projectDir, { recursive: true });
fs.writeFileSync(path.join(projectDir, md), '# Close me\n');
fs.writeFileSync(
  path.join(projectDir, png),
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  ),
);
const devServer = http.createServer((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<h1>the page from before</h1>');
});
await new Promise((r) => devServer.listen(0, '127.0.0.1', r));
const devPort = devServer.address().port;

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: process.env.SHOTS ? 2 : 1,
});
const shot = async (name) => {
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, name) });
};
page.setDefaultTimeout(8000);
let projectId = null;
try {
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
  const added = await (
    await page.request.post(base + '/api/projects', { data: { path: projectDir } })
  ).json();
  projectId = added.project?.id;
  check('project added', Boolean(projectId), JSON.stringify(added));
  await page.request.patch(base + '/api/settings', {
    data: {
      modules: {
        enabled: Object.fromEntries(Object.keys(DEFAULT_MODULE_ENABLED).map((id) => [id, true])),
      },
    },
  });
  let layout = createDefaultLayoutState();
  layout = dropPanelOnTile(layout, 'preview', findPanelLocation(layout, 'chat').tileId, 'right');
  await page.goto('about:blank');
  const { layout: saved } = await (await page.request.get(base + '/api/bootstrap')).json();
  await page.request.put(base + '/api/layout', {
    data: {
      layout: { ...layout, activeProjectId: projectId, activeSessionId: null },
      baseRevision: saved.revision,
      saveId: `pc${stamp}`,
    },
  });
  await page.goto(base);
  await main.waitFor();

  await page
    .getByRole('tab', { name: 'File Explorer' })
    .or(page.getByRole('button', { name: 'File Explorer' }))
    .first()
    .click();
  const address = page.locator('input[placeholder="localhost:5173"]').first();
  const close = page.getByRole('button', { name: 'Close document' });
  const openInPreview = async (name) => {
    await page.getByText(name, { exact: true }).first().click({ button: 'right' });
    await page
      .getByRole('menuitem', { name: /^Open in Preview/ })
      .first()
      .click();
    await address.waitFor({ state: 'detached', timeout: 5000 });
  };
  const pressClose = () =>
    close.click({ timeout: 3000 }).then(
      () => true,
      () => false,
    );
  const showsPage = () =>
    page
      .frameLocator('iframe')
      .getByText('the page from before')
      .first()
      .waitFor({ timeout: 6000 })
      .then(
        () => true,
        () => false,
      );

  // 1. Nothing was shown before: closing gives the empty Panel with its address field.
  await openInPreview(md);
  await page.getByRole('heading', { name: 'Close me' }).waitFor();
  await shot('document.png');
  check('empty before: Close is offered', await pressClose());
  check('empty before: the address field is back', await address.isVisible());
  check(
    'empty before: the document is gone',
    (await page.getByRole('heading', { name: 'Close me' }).count()) === 0,
  );

  // 2. A web page was shown before: closing shows it again, also after one document replaced another.
  if (!(await address.isVisible())) await page.reload();
  await address.fill(`127.0.0.1:${devPort}`);
  await address.press('Enter');
  check('the page loads', await showsPage());
  await openInPreview(md);
  await page.getByText(png, { exact: true }).first().click({ button: 'right' });
  await page
    .getByRole('menuitem', { name: /^Open in Preview/ })
    .first()
    .click();
  await page.locator(`img[alt="${png}"], img[src*="${png}"]`).first().waitFor({ timeout: 6000 });
  check('page before: Close is offered', await pressClose());
  check('page before: the page is back', await showsPage());
  check(
    'page before: its address is back',
    (await address.isVisible()) && (await address.inputValue()).includes(String(devPort)),
  );
  await shot('closed.png');

  // 3. The Panel is drawn anew meanwhile (hidden and shown): Close still goes back to the page.
  await openInPreview(md);
  const entry = page
    .locator('[data-container-id="topBar"]')
    .getByRole('tab', { name: 'Preview' })
    .or(page.locator('[data-container-id="topBar"]').getByRole('button', { name: 'Preview' }))
    .first();
  await entry.click();
  await close.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
  await entry.click();
  check('after hiding the Panel: Close is offered', await pressClose());
  check('after hiding the Panel: the page is back', await showsPage());
} catch (err) {
  await shot('failed.png');
  check('the test ran to its end', false, err instanceof Error ? err.message : String(err));
} finally {
  fs.rmSync(path.join(projectDir, md), { force: true });
  fs.rmSync(path.join(projectDir, png), { force: true });
  if (projectId) await page.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  await page.request.post(base + '/api/layout/reset', { data: {} }).catch(() => {});
  await browser.close();
  devServer.close();
}
console.log(`Close a document in Preview: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
