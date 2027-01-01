// Files and small faults (for 0.3.0), on the computer:
//   - the Files Panel draws an SVG, small and in Quick Look, and a broken one falls back to its icon;
//   - the Usage Panel says when Sink didn't answer, and comes back with Retry;
//   - Remove from Sink lists what still runs in the project, and removing stops it;
//   - New project and Clone repository speak of the projects folder.
// Run against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/files-and-small-faults-browser.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const { dropPanelOnTile } = await import(
  pathToFileURL(path.join(here, '../../shared/dist/index.js')).href
);
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/files-and-small-faults';
fs.mkdirSync(shots, { recursive: true });
let checks = 0;
let failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
  args: ['--no-sandbox'],
});
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});
page.setDefaultTimeout(15_000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const main = page.locator('[data-sink-main-area]');
const call = async (method, url, data) => {
  const answer = await page.request.fetch(`${base}/api${url}`, { method, data });
  if (!answer.ok()) throw new Error(`${method} ${url}: ${await answer.text()}`);
  return answer.json();
};
const shot = (name) => page.screenshot({ path: `${shots}/${name}.png` });
const loaded = (img) => img.evaluate((el) => el.complete && el.naturalWidth > 0);

/** Puts one Panel beside the Chat and opens the page anew. */
async function showPanel(panel) {
  await call('POST', '/layout/reset', {});
  const { layout } = await call('GET', '/bootstrap');
  await call('PUT', '/layout', {
    layout: dropPanelOnTile(layout, panel, 'tile-chat', 'right'),
    baseRevision: layout.revision,
    saveId: `faults-${panel}`,
  });
  await page.reload();
  await main.waitFor();
}

try {
  await page.goto(base);
  await page.locator('#sink-login-username').fill('admin');
  await page
    .locator('input[type=password]')
    .fill(process.env.SINK_PASSWORD ?? 'test-pass-secret-123');
  await page.locator('button[type=submit]').click();
  await main.waitFor();

  // ---- SVG in the Files Panel ----
  const { project } = await call('POST', '/projects', { mode: 'new', name: 'faults' });
  fs.writeFileSync(
    path.join(project.path, 'logo.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><rect width="40" height="20" rx="4" fill="teal"/></svg>',
  );
  fs.writeFileSync(path.join(project.path, 'broken.svg'), '<svg');
  fs.writeFileSync(
    path.join(project.path, 'dot.png'),
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    ),
  );
  await page.evaluate((where) => {
    localStorage.setItem('sink-files-loc', JSON.stringify({ root: 'projects', path: where }));
    localStorage.setItem(
      'sink-files-prefs',
      JSON.stringify({ view: 'icons', sort: 'name', desc: false, showHidden: false }),
    );
  }, path.basename(project.path));
  await showPanel('files');
  const item = (name) => page.locator(`[data-sink-files-item$="/${name}"]`);
  const small = item('logo.svg').locator('img');
  await small.waitFor();
  check('a small SVG is drawn', await loaded(small));
  await page.waitForTimeout(300);
  check('a broken SVG shows its icon', (await item('broken.svg').locator('img').count()) === 0);
  await item('logo.svg').click();
  await page.keyboard.press('Space');
  const large = page.locator('[data-sink-files-quicklook] img');
  await large.waitFor();
  check('Quick Look draws it too', await loaded(large));
  await shot('svg-quick-look');
  const origin = await large.evaluate((img) => new URL(img.src).origin);
  check('opened in its own tab it is no page of Sink’s', origin === 'null', origin);
  await page.keyboard.press('Escape');

  // Columns keeps its preview open: each file shows its own picture.
  await page.locator('[data-sink-files-panel] [aria-label="Columns"]').click();
  const preview = page
    .locator('[data-sink-files-panel] img[src*="svg"], [data-sink-files-panel] img[src*="dot.png"]')
    .last();
  await item('logo.svg').click();
  await preview.and(page.locator('[src^="data:image/svg"]')).waitFor();
  await item('dot.png').click();
  await page.locator('[data-sink-files-panel] img[src*="dot.png"]').waitFor();
  await page.waitForTimeout(200);
  check(
    'Columns: a PNG after an SVG shows itself',
    (await page.locator('[data-sink-files-panel] img[src^="data:image/svg"]').count()) === 0,
  );

  // ---- Usage, when Sink doesn't answer ----
  await page.route('**/api/usage**', (route) => route.abort());
  await showPanel('usage');
  await page.getByText('Could not load Usage', { exact: true }).waitFor();
  check('no word about subscriptions', !(await page.getByText('No subscriptions yet').count()));
  await shot('usage-not-reached');
  await page.unroute('**/api/usage**');
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await page.getByText('No subscriptions yet', { exact: true }).waitFor();
  await page.route('**/api/usage**', (route) => route.abort());
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.getByText('Could not refresh Usage.').waitFor();
  await page.unroute('**/api/usage**');

  // ---- New project and Clone repository ----
  for (const what of ['New project', 'Clone repository']) {
    await page.getByRole('button', { name: 'New project or open folder' }).first().click();
    await page.getByText(`${what}…`, { exact: true }).click();
    const dialog = page.getByRole('dialog').last();
    await dialog.waitFor();
    check(
      `${what} speaks of the projects folder`,
      /in the projects folder/.test(await dialog.innerText()),
    );
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  }

  // ---- Remove from Sink ----
  const askToRemove = async (name) => {
    await page
      .getByLabel('Projects and sessions')
      .getByText(name, { exact: true })
      .first()
      .click({ button: 'right' });
    await page.getByText('Remove from Sink', { exact: true }).click();
    const dialog = page.getByRole('dialog', { name: /Remove .* from Sink\?/ });
    const remove = dialog.getByRole('button', { name: 'Remove', exact: true });
    await remove.and(page.locator(':enabled')).waitFor();
    return { dialog, remove };
  };
  await call('POST', '/run/start', {
    projectId: project.id,
    command: 'sleep 300',
    label: 'Dev server',
  });
  await call('POST', `/projects/${project.id}/test/start`, { command: 'sleep 301' });
  await call('POST', '/terminal/shells', { projectId: project.id });
  await call('POST', '/terminal/shells', {});
  const { dialog, remove } = await askToRemove('faults');
  const rows = await dialog.locator('[data-sink-remove-running] li').allInnerTexts();
  check(
    'the question lists the Terminal, the command and the test',
    rows.length === 3 &&
      /Terminal/.test(rows[0]) &&
      /Run\s+Dev server/.test(rows[1]) &&
      /Test\s+sleep 301/.test(rows[2]),
    JSON.stringify(rows),
  );
  await shot('remove-project');
  await remove.click();
  await dialog.waitFor({ state: 'detached' });
  const { executions } = await call('GET', '/run/executions');
  const { shells } = await call('GET', '/terminal/shells');
  check('nothing of the project goes on', executions.length === 0 && shells.length === 1);

  await call('POST', '/projects', { mode: 'new', name: 'quiet' });
  await page.getByText('quiet', { exact: true }).first().waitFor();
  const quiet = await askToRemove('quiet');
  check(
    'a project where nothing runs asks as before',
    (await quiet.dialog.locator('[data-sink-remove-running]').count()) === 0,
  );
  await quiet.dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  check('no page errors', errors.length === 0, errors.join(' | '));
} finally {
  await browser.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
