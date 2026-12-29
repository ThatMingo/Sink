// Preview keeps what it shows when its Tile is resized very narrow (the Panel turns into an icon) and back, when the
// window narrows and widens, and when Edit Layout mode starts and ends.
//   SINK_URL=http://127.0.0.1:3091 node web/test/preview-keep.mjs
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const shared = await import(pathToFileURL(path.join(here, '../../shared/dist/index.js')).href);
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const { createDefaultLayoutState, dropPanelOnTile, findPanelLocation } = shared;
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
const b = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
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
  data: {
    modules: {
      enabled: Object.fromEntries(
        Object.keys(shared.DEFAULT_MODULE_ENABLED).map((id) => [id, true]),
      ),
    },
  },
});
let l = createDefaultLayoutState();
l = dropPanelOnTile(l, 'preview', findPanelLocation(l, 'chat').tileId, 'right');
await page.goto('about:blank');
const { layout: cur } = await (await page.request.get(base + '/api/bootstrap')).json();
await page.request.put(base + '/api/layout', {
  data: {
    layout: { ...l, activeProjectId: cur.activeProjectId, activeSessionId: cur.activeSessionId },
    baseRevision: cur.revision,
    saveId: 'pk' + Date.now(),
  },
});
await page.goto(base);
await main.waitFor();
await page.waitForTimeout(800);

const address = page.locator('input[placeholder="localhost:5173"]').first();
// A page on Sink's own machine, the way a dev server serves one. Preview shows it through Sink.
const http = await import('node:http');
const devServer = http.createServer((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<h1>keep check page</h1>');
});
await new Promise((r) => devServer.listen(0, '127.0.0.1', r));
const devPort = devServer.address().port;
const URL_ = `http://127.0.0.1:${devPort}/`;
await address.fill(URL_);
await address.press('Enter');
await page.waitForTimeout(800);
const shows = async () =>
  page.evaluate(
    (p) =>
      [...document.querySelectorAll('iframe')].some((f) =>
        (f.getAttribute('src') ?? '').includes(`port=${p}&`),
      ),
    devPort,
  );
check('setup', await shows(), 'Preview did not open the address');

const isIcon = async () =>
  (await page.locator('[data-sink-panel-icon="preview"]').filter({ visible: true }).count()) > 0;

// 1. Drag the edge between the Chat and Preview Tiles almost to the right edge, then back.
const sash = page
  .locator('.dv-split-view-container.dv-horizontal > .dv-sash-container > .dv-sash')
  .filter({ visible: true })
  .first();
const sb = await sash.boundingBox();
if (!sb) check('narrow Tile', false, 'no Tile edge to drag');
else {
  const y = sb.y + sb.height / 2;
  const x0 = sb.x + sb.width / 2;
  await page.mouse.move(x0, y);
  await page.mouse.down();
  await page.mouse.move(1430, y, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  // A Tile stops at its Panel's smallest size; if it went narrower, the Panel would show as an icon.
  check(
    'narrow Tile',
    (await isIcon()) || (await shows()),
    'with its Tile dragged narrow, Preview neither shows the page nor turns into an icon',
  );
  const s2 = await sash.boundingBox();
  await page.mouse.move(s2.x + s2.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(x0, y, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(800);
  check(
    'narrow Tile',
    await shows(),
    'after a very narrow Tile and back, Preview no longer shows the page',
  );
  check(
    'narrow Tile',
    (await address.inputValue()).includes(`:${devPort}`),
    `the address is "${await address.inputValue()}" after resizing back`,
  );
}
// 2. A narrow window and back.
await page.setViewportSize({ width: 700, height: 900 });
await page.waitForTimeout(500);
await page.setViewportSize({ width: 1440, height: 900 });
await page.waitForTimeout(800);
check(
  'narrow window',
  await shows(),
  'after a narrow window and back, Preview no longer shows the page',
);
// 3. Hide its Tile from the View Panel and show it again: the Panel draws nothing while hidden.
const entry = page
  .locator('[data-container-id="topBar"]')
  .getByRole('tab', { name: 'Preview' })
  .or(page.locator('[data-container-id="topBar"]').getByRole('button', { name: 'Preview' }))
  .first();
if (await entry.count()) {
  await entry.click();
  await page.waitForTimeout(500);
  check('hide and show', !(await shows()), 'Preview still shows while its Tile is hidden');
  await entry.click();
  await page.waitForTimeout(800);
  check(
    'hide and show',
    await shows(),
    'after hiding and showing its Tile, Preview no longer shows the page',
  );
} else check('hide and show', false, 'no Preview entry in the View Panel');
// 4. Edit Layout mode on and off.
await page.getByRole('button', { name: 'Edit Layout', exact: true }).click();
await page.waitForTimeout(500);
await page.getByRole('button', { name: 'Exit', exact: true }).first().click();
await page.waitForTimeout(800);
check('Edit Layout', await shows(), 'after Edit Layout mode, Preview no longer shows the page');

await page.request.post(base + '/api/layout/reset', { data: {} });
await b.close();
devServer.close();
console.log(`Preview keeps its content: ${checks} checks, ${failures.length} failed`);
if (failures.length) process.exitCode = 1;
