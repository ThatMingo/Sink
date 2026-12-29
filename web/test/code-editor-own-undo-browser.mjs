// Each open file in the Code Editor has its own undo, cursor and scroll place (owner, 2026-12-27): undo in one file never
// brings another file's text in, coming back to a file shows it as it was left, and a page with unsaved text asks before
// it closes. Run against an isolated fake Sink:
// SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=/tmp/fk/projects node web/test/code-editor-own-undo-browser.mjs
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};
const waitUntil = async (test, ms = 6000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await test()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
};

const projectsDir = process.env.SINK_PROJECTS_DIR ?? '/tmp/fk/projects';
const lines = (word) => Array.from({ length: 400 }, (_, i) => `${word} ${i + 1}`).join('\n') + '\n';
const makeProject = (files) => {
  const folder = fs.mkdtempSync(path.join(projectsDir, 'undo-'));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(folder, name), text);
  return folder;
};
const folder = makeProject({ 'one.txt': lines('one'), 'two.txt': lines('two') });
const otherFolder = makeProject({ 'three.txt': lines('three') });

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));
const asked = [];
page.on('dialog', (d) => {
  asked.push(d.type());
  void d.accept();
});
const made = [];
try {
  await page.request.post(base + '/api/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
  for (const p of [folder, otherFolder]) {
    const res = await page.request.post(base + '/api/projects', { data: { path: p } });
    made.push((await res.json()).project.id);
  }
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
    children: [tile('chat'), tile('code-editor')],
  };
  await page.request.put(base + '/api/layout', {
    data: { layout: { ...layout, activeProjectId: made[0], activeSessionId: null } },
  });
  await page.goto(base);
  await page.locator('[data-sink-main-area]').waitFor();
  await page.waitForTimeout(1000);

  const editor = page.locator('.cm-content').first();
  const shows = (word) =>
    waitUntil(async () => new RegExp(`^${word} \\d`, 'm').test(await editor.innerText()));
  const scrollTop = () => page.evaluate(() => document.querySelector('.cm-scroller').scrollTop);
  const place = () => page.getByText(/^Ln \d+, Col \d+$/).innerText();
  const tab = (name) => page.locator('[role=tab]', { hasText: name });
  const openFromList = (name) => page.getByText(name, { exact: true }).first().dblclick();
  const onDisk = (name) => fs.readFileSync(path.join(folder, name), 'utf8');

  await page.locator('[aria-label="File Explorer"]').first().click();
  await openFromList('one.txt');
  check('the first file opens', await shows('one'));
  await openFromList('two.txt');
  check('the second file opens', await shows('two'));

  // Undo with nothing typed: the fault was that the tab then showed the other file's text.
  for (const [name, word] of [
    ['one.txt', 'one'],
    ['two.txt', 'two'],
    ['one.txt', 'one'],
  ]) {
    await tab(name).click();
    await shows(word);
    await editor.click();
    await page.keyboard.press('Control+KeyZ');
    await page.waitForTimeout(150);
    check(`undo in ${name} keeps its own text`, await shows(word));
  }
  check(
    'and nothing counts as unsaved',
    (await page.getByLabel(/has unsaved changes/).count()) === 0,
  );

  // The cursor and the scroll place wait with the file.
  await page.keyboard.press('Control+End');
  await page.keyboard.type('typed in one');
  await waitUntil(async () => (await place()).startsWith('Ln 401'));
  const left = { top: await scrollTop(), place: await place() };
  await tab('two.txt').click();
  await shows('two');
  check('the other file shows its own line number', (await place()) !== left.place, await place());
  await tab('one.txt').click();
  await shows('one');
  await page.waitForTimeout(200);
  check('back in the file, the line number is right', (await place()) === left.place);
  check(
    'and the scroll place is where it was',
    left.top > 1000 && Math.abs((await scrollTop()) - left.top) <= 2,
    `${left.top} -> ${await scrollTop()}`,
  );

  // The file's own undo still works after looking at another file, and at another project.
  const openProject = async (id) => {
    const name = path.basename(id);
    await page.locator('[aria-label="Project–Sessions"]').first().click();
    await page.getByText(name, { exact: true }).first().click();
    await page.waitForTimeout(500);
  };
  await openProject(otherFolder);
  await openProject(folder);
  check('the unsaved text is still there', await waitUntil(async () => shows('one')));
  await page.locator('.cm-content').first().focus();
  const scrolled = await scrollTop();
  check('and the place after another project', Math.abs(scrolled - left.top) <= 2, `${scrolled}`);
  await page.keyboard.press('Control+KeyZ');
  check(
    'undo takes back what was typed before',
    await waitUntil(async () => !(await editor.innerText()).includes('typed in one')),
  );
  check(
    'and the file is as on disk again',
    await waitUntil(async () => (await page.getByLabel(/has unsaved changes/).count()) === 0),
  );
  await page.keyboard.press('Control+Shift+KeyZ');
  check(
    'redo brings it back',
    await waitUntil(async () => (await editor.innerText()).includes('typed in one')),
  );

  // An agent changes the top of a file while another one is on the screen: the place stays, the text is new.
  await page.keyboard.press('Control+KeyS');
  await waitUntil(() => onDisk('one.txt').includes('typed in one'));
  check('Save wrote the file’s own text', onDisk('one.txt').startsWith('one 1\n'));
  await tab('two.txt').click();
  await shows('two');
  await page.waitForTimeout(400);
  fs.writeFileSync(path.join(folder, 'one.txt'), onDisk('one.txt').replace('one 1\n', 'one X\n'));
  await page.waitForTimeout(1500);
  await tab('one.txt').click();
  await shows('one');
  await page.waitForTimeout(200);
  check(
    'after a change on disk the place stays',
    Math.abs((await scrollTop()) - left.top) <= 2,
    `${await scrollTop()}`,
  );
  await editor.click();
  await page.keyboard.press('Control+Home');
  check(
    'and the new text is there',
    await waitUntil(async () => (await editor.innerText()).startsWith('one X')),
  );

  // Both halves of a split keep their own undo.
  await page.getByRole('button', { name: 'Split view' }).click();
  await page.getByText('Split right', { exact: true }).click();
  const right = page.locator('.cm-content').nth(1);
  await right.click();
  await page.keyboard.press('Control+KeyZ');
  await page.waitForTimeout(150);
  check('undo in the second half keeps its text', (await right.innerText()).includes('two 1'));
  await page.getByRole('button', { name: 'Split view' }).click();

  // Closing or reloading the page asks while there is unsaved text, and only then.
  await editor.click();
  await page.keyboard.press('Control+KeyS');
  await waitUntil(async () => (await page.getByLabel(/has unsaved changes/).count()) === 0);
  await page.reload();
  check('a reload with everything saved asks nothing', asked.length === 0);
  await page.locator('[data-sink-main-area]').waitFor();
  await page.waitForTimeout(800);
  await page.locator('[aria-label="File Explorer"]').first().click();
  await openFromList('two.txt');
  await shows('two');
  await editor.click();
  await page.keyboard.type('unsaved');
  await page.waitForTimeout(200);
  await page.reload();
  check('a reload with unsaved text asks first', asked.join() === 'beforeunload', asked.join());
  check('no errors on the page', pageErrors.length === 0, pageErrors.join('\n'));
} finally {
  for (const id of made) await page.request.delete(`${base}/api/projects/${id}`).catch(() => {});
  await browser.close();
  for (const p of [folder, otherFolder]) fs.rmSync(p, { recursive: true, force: true });
}
console.log(`${checks - failed} of ${checks} checks passed`);
process.exit(failed ? 1 : 0);
