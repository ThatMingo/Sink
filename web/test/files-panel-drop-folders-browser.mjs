// Files Panel drops keep empty subfolders (audit 2026-12-07, finding 15): a folder dropped on the Files Panel in
// Storage arrives with its empty subfolders and the Transfers row says done. When the empty folders can't be made
// (here: one is named like a sign-in folder, one of Sink's private files), the row says so instead of "done".
// Run against an isolated fake Sink whose data folder is <dir>/data (Storage is <dir>):
//   SINK_URL=http://127.0.0.1:3091 SINK_STORAGE_DIR=/tmp/fk node web/test/files-panel-drop-folders-browser.mjs
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const storage = process.env.SINK_STORAGE_DIR ?? '/tmp/fk';
const shots = process.env.SHOTS_DIR ?? '/tmp/files-drop-shots';
fs.mkdirSync(shots, { recursive: true });
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};

const home = path.join(storage, 'home');
fs.mkdirSync(home, { recursive: true });
const target = fs.mkdtempSync(path.join(home, 'dropcheck-'));
const targetName = path.basename(target);

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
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
  await page.request.post(base + '/api/layout/reset', { data: {} });
  await page.evaluate(() => {
    localStorage.removeItem('sink-files-loc');
    localStorage.removeItem('sink-files-prefs');
  });
  await page.reload();
  await main.waitFor();
  await page.waitForTimeout(800);

  // Open the Files Panel at Storage > home > dropcheck-….
  await page.locator('[data-container-id="topBar"] [aria-label="Files"]').first().click();
  await page.locator('[data-sink-files-panel]').waitFor();
  await page.locator('[data-sink-files-place="home"]').click();
  await page.locator(`[data-sink-files-item="home/${targetName}"]`).first().dblclick();
  await page.waitForTimeout(400);
  const crumbs = (await page.locator('[data-sink-files-crumb]').allInnerTexts()).join('>');
  check('the Files Panel is in the drop folder', crumbs === `Storage>home>${targetName}`, crumbs);

  const content = page.locator('[data-sink-files-content]').first();
  const drop = async (items) => {
    const handle = await content.elementHandle();
    await page.evaluate(
      async ({ el, items }) => {
        const dt = new DataTransfer();
        const fileEntry = (f) => ({
          isFile: true,
          isDirectory: false,
          name: f.name,
          file: (ok) => ok(new File([f.text], f.name)),
        });
        const dirEntry = (d) => {
          const kids = d.children.map((c) => (c.children ? dirEntry(c) : fileEntry(c)));
          const batches = [kids, []];
          return {
            isFile: false,
            isDirectory: true,
            name: d.name,
            createReader: () => ({ readEntries: (ok) => ok(batches.shift() ?? []) }),
          };
        };
        const entries = items.map((it) => (it.children ? dirEntry(it) : fileEntry(it)));
        Object.defineProperty(dt, 'items', {
          value: entries.map((entry) => ({ kind: 'file', webkitGetAsEntry: () => entry })),
        });
        Object.defineProperty(dt, 'files', { value: [] });
        const fire = (type) =>
          el.dispatchEvent(
            new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }),
          );
        fire('dragenter');
        fire('dragover');
        fire('drop');
      },
      { el: handle, items },
    );
  };
  const stateOf = (name) =>
    page.evaluate(
      (n) =>
        [...document.querySelectorAll('[data-sink-transfer-row]')]
          .find((r) => r.textContent.includes(n))
          ?.getAttribute('data-state') ?? null,
      name,
    );
  const textOf = (name) =>
    page.evaluate(
      (n) =>
        [...document.querySelectorAll('[data-sink-transfer-row]')].find((r) =>
          r.textContent.includes(n),
        )?.textContent ?? '',
      name,
    );
  const waitEnd = async (name, ms = 20_000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const s = await stateOf(name);
      if (s && s !== 'running') return s;
      await page.waitForTimeout(200);
    }
    return await stateOf(name);
  };
  const transfersIcon = page
    .locator('[data-container-id="topBar"] [aria-label="Transfers"]')
    .first();

  // 1. A folder with a file, a nested empty folder and an empty folder: all of it arrives, the row is done.
  await drop([
    {
      name: 'site',
      children: [
        { name: 'index.html', text: '<h1>hi</h1>' },
        { name: 'deep', children: [{ name: 'empty', children: [] }] },
        { name: 'blank', children: [] },
      ],
    },
  ]);
  await transfersIcon.click();
  await page.locator('[data-sink-transfers-panel]').first().waitFor();
  check('the drop finishes as done', (await waitEnd('site')) === 'done', await textOf('site'));
  check('the file lands', fs.existsSync(path.join(target, 'site', 'index.html')));
  check('the nested empty folder lands', fs.existsSync(path.join(target, 'site', 'deep', 'empty')));
  check('the empty folder lands', fs.existsSync(path.join(target, 'site', 'blank')));
  await page.screenshot({ path: path.join(shots, 'drop-done.png') });
  await page.keyboard.press('Escape');

  // 2. An empty folder that would be a private file: the file still lands, the row says the folders are missing.
  await drop([
    {
      name: 'keys',
      children: [
        { name: 'readme.txt', text: 'r' },
        { name: '.ssh', children: [] },
      ],
    },
  ]);
  await transfersIcon.click();
  const end = await waitEnd('keys');
  check('a refused empty folder does not say done', end === 'failed', `${end}`);
  check(
    'the row says the empty folders are missing',
    /empty folders could not be made/.test(await textOf('keys')),
    await textOf('keys'),
  );
  check(
    'the file of that drop still lands',
    fs.existsSync(path.join(target, 'keys', 'readme.txt')),
  );
  check('the private folder is not made', !fs.existsSync(path.join(target, 'keys', '.ssh')));
  await page.screenshot({ path: path.join(shots, 'drop-folders-missing.png') });
  check('no page errors', errors.length === 0, errors.join(' | '));
} finally {
  await browser.close();
  fs.rmSync(target, { recursive: true, force: true });
}
console.log(`${checks - failed}/${checks} checks passed`);
process.exit(failed ? 1 : 0);
