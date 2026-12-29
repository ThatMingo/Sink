// The Test and Code Editor Panels when something can't be saved or stopped (reliability audit 2026-12-26, findings 12
// and 16; a Save by hand since 2026-12-27): the edit stays, the reason shows, and nothing looks saved that isn't.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=/tmp/fk/projects node web/test/save-failures-browser.mjs
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/save-failures-shots';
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
const waitUntil = async (test, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await test()) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
};
const shows = (locator, ms) =>
  waitUntil(
    () =>
      locator
        .first()
        .isVisible()
        .catch(() => false),
    ms,
  );

const folder = fs.realpathSync(
  fs.mkdtempSync(path.join(process.env.SINK_PROJECTS_DIR ?? '/tmp/fk/projects', 'saves-')),
);
const read = (name) => fs.readFileSync(path.join(folder, name), 'utf8');
fs.writeFileSync(path.join(folder, 'one.txt'), 'one\n');
fs.writeFileSync(path.join(folder, 'two.txt'), 'two\n');

let projectId = null;
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));
/** Sink's answer on a full disk. Returns the way back. */
const full = async (address) => {
  await page.route(address, (route) =>
    ['PUT', 'POST'].includes(route.request().method())
      ? route.fulfill({ status: 507, json: { error: 'The disk is full.' } })
      : route.continue(),
  );
  return () => page.unroute(address);
};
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
  const opened = await page.request.post(base + '/api/projects', { data: { path: folder } });
  projectId = (await opened.json()).project?.id;
  await page.request.patch(base + '/api/settings', {
    data: { modules: { enabled: { test: true }, codeEditor: { autoSave: true } } },
  });
  await page.request.post(base + '/api/layout/reset', { data: {} });
  const layout = (await (await page.request.get(base + '/api/bootstrap')).json()).layout;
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
    weights: [0.5, 0.5],
    children: [tile('test'), tile('code-editor')],
  };
  await page.request.put(base + '/api/layout', {
    data: { layout: { ...layout, activeProjectId: projectId, activeSessionId: null } },
  });
  await page.reload();
  await main.waitFor();

  // Test: a command that can't be saved stays in its dialog and never shows as the command.
  const command = `/api/projects/${projectId}/commands/test`;
  let roomAgain = await full('**' + command);
  await page.getByText('Set test command', { exact: true }).first().click();
  await page.getByText('Set custom command…').click();
  const field = page.getByPlaceholder('npm test');
  await field.fill('sleep 60');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  check('the dialog says why', await shows(page.getByText('Not saved: The disk is full.')));
  check('the command stays in the field', (await field.inputValue()) === 'sleep 60');
  await page.screenshot({ path: `${shots}/1-test-command.png` });
  await roomAgain();
  await field.press('Enter');
  check('saved: the dialog closes', await waitUntil(async () => (await field.count()) === 0));
  const saved = await (await page.request.get(base + command.replace('/test', ''))).json();
  check('saved: Sink has it', saved.config.testCommand === 'sleep 60', JSON.stringify(saved));

  // Test: a Stop that fails says so.
  await page.getByRole('button', { name: 'Run tests' }).first().click();
  const stop = page.locator('[aria-label="Stop"]:not([disabled]):not([aria-disabled="true"])');
  check('the tests run', await shows(stop));
  roomAgain = await full('**/test/stop');
  await stop.first().click();
  check('a Stop that fails says so', await shows(page.getByText('Could not stop the tests')));
  await roomAgain();
  await stop.first().click();
  check('Stop works after it', await waitUntil(async () => (await stop.count()) === 0));

  // Code Editor: two files, typed in one right after the other, are both saved.
  await page.locator('[aria-label="File Explorer"]').first().click();
  const editor = page.locator('.cm-content').first();
  const openFile = async (name) => {
    await page.getByText(name, { exact: true }).first().dblclick();
    return waitUntil(async () => (await editor.innerText()).startsWith(name.split('.')[0]));
  };
  const typeAtEnd = async (text) => {
    await editor.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(text);
  };
  check('both files open', (await openFile('one.txt')) && (await openFile('two.txt')));
  await page.getByText('one.txt', { exact: true }).last().click();
  await waitUntil(async () => (await editor.innerText()).startsWith('one'));
  await typeAtEnd('first');
  await page.getByText('two.txt', { exact: true }).last().click();
  await waitUntil(async () => (await editor.innerText()).startsWith('two'));
  await typeAtEnd('second');
  check('the first file is saved', await waitUntil(() => read('one.txt').includes('first')));
  check('the second file is saved', await waitUntil(() => read('two.txt').includes('second')));

  // Code Editor: an Auto save that fails says so and is tried again.
  roomAgain = await full('**/fs/file');
  await typeAtEnd(' third');
  const notice = page.locator('[data-sink-editor-save-error]');
  check('a failed Auto save says why', await shows(notice));
  check('with the reason', (await notice.innerText()).includes('The disk is full. Auto save'));
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${shots}/2-auto-save.png` });
  await roomAgain();
  check('it is saved by itself', await waitUntil(() => read('two.txt').includes('third'), 9000));
  check('and the notice goes', await waitUntil(async () => (await notice.count()) === 0));

  // Code Editor: the same with a Save by hand (Auto save off), which nothing would try again.
  await page.request.patch(base + '/api/settings', {
    data: { modules: { codeEditor: { autoSave: false } } },
  });
  await page.waitForTimeout(500);
  roomAgain = await full('**/fs/file');
  await typeAtEnd(' by hand');
  await page.keyboard.press('Control+s');
  const said = page.locator('.sink-toast-banner', { hasText: 'Could not save file' });
  check('a failed Save says so', await shows(said));
  check('with the reason, too', (await said.innerText()).includes('The disk is full.'));
  check('the text stays', (await editor.innerText()).includes('by hand'));
  check('and the file is as it was', !read('two.txt').includes('by hand'));
  await page.screenshot({ path: `${shots}/3-save-by-hand.png` });
  await roomAgain();
  await editor.click();
  await page.keyboard.press('Control+s');
  check('Save again saves it', await waitUntil(() => read('two.txt').includes('by hand')));
  check('no errors on the page', pageErrors.length === 0, pageErrors.join('\n'));
} catch (err) {
  failed += 1;
  console.log(`FAIL ${err}`);
  await page.screenshot({ path: `${shots}/failed.png` });
} finally {
  if (projectId) await page.request.delete(`${base}/api/projects/${projectId}?deleteSinkData=1`);
  await browser.close();
  fs.rmSync(folder, { recursive: true, force: true });
}
console.log(`Save failures: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
