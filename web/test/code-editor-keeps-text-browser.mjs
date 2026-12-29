// The Code Editor never loses typed text nor another program's changes: Save asks when the file changed on disk, also
// while Preview shows a document and after a lost connection; a renamed file stays on the screen; Preview reloads a web
// page after a change also when the File Explorer isn't shown.
// Run against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=<fake>/projects \
//   node web/test/code-editor-keeps-text-browser.mjs
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/keeps-text-shots';
fs.mkdirSync(shots, { recursive: true });
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${ok ? '' : info}`);
};

const projectsDir = process.env.SINK_PROJECTS_DIR ?? '/tmp/sink-fake/projects';
const folder = fs.mkdtempSync(path.join(projectsDir, 'keep-'));
const write = (name, text) => fs.writeFileSync(path.join(folder, name), text);
const onDisk = (name) => fs.readFileSync(path.join(folder, name), 'utf8');
write('one.txt', 'one\n');
write('two.txt', 'two\n');
write('doc.md', '# Document\n');
let loads = 0;
const site = http.createServer((req, res) => {
  if (req.url === '/') loads += 1;
  res.setHeader('content-type', 'text/html');
  res.end('<h1>page</h1>');
});
await new Promise((r) => site.listen(0, '127.0.0.1', r));

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => void d.accept());
await page.addInitScript(() => {
  const Real = window.WebSocket;
  window.lost = false;
  window.open_ = [];
  window.WebSocket = class extends Real {
    constructor(...a) {
      super(...(window.lost ? ['ws://127.0.0.1:1/'] : a));
      window.open_.push(this);
    }
  };
});
const until = async (ok) => {
  for (let i = 0; i < 40; i += 1) {
    if (await ok()) return true;
    await page.waitForTimeout(250);
  }
  return false;
};
try {
  const send = (method, url, data) =>
    page.request.fetch(`${base}/api${url}`, { method, ...(data ? { data } : {}) });
  await send('POST', '/auth/login', {
    username: 'admin',
    password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123',
  });
  const projectId = (await (await send('POST', '/projects', { path: folder })).json()).project.id;
  await send('POST', '/layout/reset', {});
  await send('PATCH', '/settings', { modules: { preview: { autoReload: true } } });
  const layout = (await (await send('GET', '/bootstrap')).json()).layout;
  const tile = (id) => ({
    kind: 'tile',
    id: 'tile-' + id,
    visible: true,
    section: { id: 'sec-tile-' + id, items: [id], activeItemId: id, weight: 1 },
  });
  layout.mainTiles = {
    kind: 'split',
    id: 'split-main-row',
    direction: 'row',
    weights: [0.34, 0.33, 0.33],
    children: [tile('chat'), tile('code-editor'), tile('preview')],
  };
  await send('PUT', '/layout', {
    layout: { ...layout, activeProjectId: projectId, activeSessionId: null },
  });
  await page.goto(base);
  await page.locator('[data-sink-main-area]').waitFor();
  const editor = page.locator('.cm-content').first();
  const text = async () => (await editor.innerText()).trim();
  const inFiles = (name) => page.getByText(name, { exact: true }).first();
  const type = async (words) => {
    await editor.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(words);
  };
  const warning = page.getByText('Your unsaved changes are still here.');
  const save = async () => {
    await editor.click();
    await page.keyboard.press('ControlOrMeta+s');
    await page.waitForTimeout(600);
  };

  await page.locator('[aria-label="File Explorer"]').first().click();
  await inFiles('two.txt').dblclick();
  await until(async () => (await text()) === 'two');
  await inFiles('one.txt').dblclick();
  await until(async () => (await text()) === 'one');
  await inFiles('doc.md').dblclick();
  await page.getByRole('heading', { name: 'Document' }).first().waitFor();

  // 1. Changed on disk while typed text waits, with a document in Preview.
  await type('mine');
  await page.waitForTimeout(500);
  write('one.txt', 'theirs\n');
  check('the change is noticed beside Preview', await until(() => warning.isVisible()));
  await save();
  check('Save does not save over it', onDisk('one.txt') === 'theirs\n', onDisk('one.txt'));
  await page.screenshot({ path: path.join(shots, 'warning.png') });
  await page.getByRole('button', { name: 'Keep my changes' }).click();
  await save();
  check(
    'after Keep my changes it does',
    await until(() => onDisk('one.txt').trimEnd() === 'one\nmine'),
    onDisk('one.txt'),
  );
  write('doc.md', '# Newer\n');
  check(
    'Preview hears of its document too',
    await until(() => page.getByRole('heading', { name: 'Newer' }).first().isVisible()),
  );

  // 2. Changed while the connection was lost.
  const lose = async (meanwhile) => {
    await page.evaluate(() => {
      window.lost = true;
      for (const s of window.open_) s.close();
    });
    await page.waitForTimeout(300);
    meanwhile();
    await page.waitForTimeout(300);
    await page.evaluate(() => (window.lost = false));
  };
  await lose(() => write('one.txt', 'written while away\n'));
  check(
    'after a lost connection the new text is there',
    await until(async () => (await text()) === 'written while away'),
    await text(),
  );
  await type('typed');
  await lose(() => write('one.txt', 'written again\n'));
  check('and typed text is kept, with the question', await until(() => warning.isVisible()));
  check('typed text is still there', (await text()).includes('typed'));
  await page.getByRole('button', { name: 'Load from disk' }).click();
  await until(async () => (await text()) === 'written again');

  // 3. Renamed in the File Explorer.
  await inFiles('one.txt').click({ button: 'right' });
  await page.getByText('Rename', { exact: false }).first().click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('renamed.txt');
  await page.keyboard.press('Enter');
  await until(() => fs.existsSync(path.join(folder, 'renamed.txt')));
  await page.waitForTimeout(600);
  check('a renamed file stays on the screen', (await text()) === 'written again', await text());
  await type('after');
  await save();
  check(
    'and is saved under its new name only',
    onDisk('renamed.txt').includes('after') && !fs.existsSync(path.join(folder, 'one.txt')),
  );

  // 4. Preview's Auto reload while the Sidebar shows Git.
  await page
    .locator('[aria-label="Close document"]')
    .first()
    .click()
    .catch(() => {});
  const address = page
    .locator('input[placeholder*="localhost"], input[value*="localhost"]')
    .first();
  await address.fill(`localhost:${site.address().port}`);
  await page.keyboard.press('Enter');
  await until(() => loads > 0);
  await page.locator('[aria-label="Git"]').first().click();
  await page.waitForTimeout(1500);
  const before = loads;
  write('two.txt', 'two again\n');
  check('Auto reload works without the File Explorer', await until(() => loads > before));

  check('no errors on the page', errors.length === 0, errors.join('\n'));
} catch (err) {
  await page.screenshot({ path: path.join(shots, 'failed.png') });
  check('the test ran to its end', false, String(err));
}
await browser.close();
site.close();
console.log(`${checks - failed} of ${checks} checks passed`);
process.exit(failed ? 1 : 0);
