// File Explorer selection (FILE-EXPLORER.md "Download", "Selecting"): several selected files and folders download as
// one zip from the right-click menu, and a click on the empty part of the tree clears the selection. The Files Panel
// does the same (SINK-WEB.md section 10). Repeats the select / clear cycle to catch state left behind.
// Run against an isolated fake Sink:
//   SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=/tmp/fk/projects node web/test/explorer-selection-browser.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const projectsDir = process.env.SINK_PROJECTS_DIR ?? '/tmp/fk/projects';
const shots = process.env.SHOTS_DIR ?? '/tmp/explorer-selection-shots';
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

const proj = fs.mkdtempSync(path.join(projectsDir, 'selcheck-'));
const write = (rel, content) => {
  const p = path.join(proj, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
};
write('a.md', '# a\n');
write('b.md', '# b\n');
write('c.md', '# c\n');
write('docs/d.md', '# d\n');
write('docs/node_modules/junk.js', 'junk');
const projName = path.basename(proj);
const zipNames = (file) =>
  execFileSync('python3', [
    '-I',
    '-c',
    'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);bad=z.testzip();print("BAD" if bad else "OK");print("\\n".join(sorted(z.namelist())))',
    file,
  ])
    .toString()
    .trim()
    .split('\n');

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const context = await browser.newContext({
  acceptDownloads: true,
  viewport: { width: 1440, height: 900 },
});
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));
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
  await page.request.post(base + '/api/layout/reset', { data: {} });
  await page.request.delete(base + '/api/transfers');
  projectId = (
    await (await page.request.post(base + '/api/projects', { data: { path: proj } })).json()
  ).project.id;
  await page.reload();
  await main.waitFor();
  await page.locator('[aria-label="Breadcrumb"]').first().locator('button').first().click();
  await page
    .locator('[aria-label="Breadcrumb"]')
    .getByText(projName, { exact: true })
    .last()
    .click();
  await page.waitForTimeout(800);
  await page.locator('[aria-label="File Explorer"]').first().click();

  const tree = page.locator('[data-sink-file-tree]').filter({ visible: true }).first();
  const row = (name) =>
    tree
      .locator('[data-sink-tree-row]')
      .filter({ has: page.getByText(name, { exact: true }) })
      .first();
  const selectedNames = async () =>
    (
      await tree
        .locator('[data-sink-tree-row][data-selected="true"]')
        .evaluateAll((els) => els.map((e) => e.getAttribute('title')))
    ).sort();
  await row('a.md').waitFor({ timeout: 8000 });
  const emptySpot = async () => {
    const b = await tree.boundingBox();
    return { x: b.x + b.width / 2, y: b.y + b.height - 20 };
  };

  // 1. Select and clear, three times over: a click on the empty part of the tree clears the selection.
  for (let cycle = 1; cycle <= 3; cycle += 1) {
    await row('a.md').click();
    await row('b.md').click({ modifiers: ['Control'] });
    await row('c.md').click({ modifiers: ['Control'] });
    check(
      `cycle ${cycle}: three files selected`,
      JSON.stringify(await selectedNames()) === JSON.stringify(['a.md', 'b.md', 'c.md']),
      JSON.stringify(await selectedNames()),
    );
    const spot = await emptySpot();
    await page.mouse.click(spot.x, spot.y);
    await page.waitForTimeout(100);
    check(
      `cycle ${cycle}: empty-space click clears the selection`,
      (await selectedNames()).length === 0,
      JSON.stringify(await selectedNames()),
    );
  }
  // Shift-click after clearing starts from the clicked row, not from a row of the old selection.
  await row('c.md').click({ modifiers: ['Shift'] });
  check(
    'shift-click after clearing selects just that row',
    JSON.stringify(await selectedNames()) === JSON.stringify(['c.md']),
    JSON.stringify(await selectedNames()),
  );
  // A click on a row still selects it (the clearing only happens on empty space).
  await row('b.md').click();
  check(
    'a row click still selects that row',
    JSON.stringify(await selectedNames()) === JSON.stringify(['b.md']),
  );

  // 2. Several files: the right-click menu has Download as zip, which downloads at once (no folders to ask about).
  await row('a.md').click({ modifiers: ['Control'] });
  await row('c.md').click({ modifiers: ['Control'] });
  await row('b.md').click({ button: 'right' });
  const zipItem = page
    .getByRole('menuitem', { name: 'Download as zip' })
    .or(page.getByText('Download as zip', { exact: true }))
    .first();
  check(
    'right-click on several files offers Download as zip',
    await zipItem.isVisible().catch(() => false),
  );
  await page.screenshot({ path: `${shots}/1-menu.png` });
  const [filesDl] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    zipItem.click(),
  ]);
  check(
    'the zip is named after the project with the item count',
    filesDl.suggestedFilename() === `${projName} (3 items).zip`,
    filesDl.suggestedFilename(),
  );
  const filesZip = path.join(shots, 'files.zip');
  await filesDl.saveAs(filesZip);
  const fNames = zipNames(filesZip);
  check(
    'the zip opens and holds the three files',
    fNames[0] === 'OK' &&
      JSON.stringify(fNames.slice(1)) === JSON.stringify(['a.md', 'b.md', 'c.md']),
    fNames.join(','),
  );
  await page.waitForTimeout(500);
  const transfersRows = await (await page.request.get(base + '/api/transfers')).json();
  const tRow = transfersRows.transfers.find((t) => t.name === `${projName} (3 items).zip`);
  check(
    'it shows in Transfers, done, with the chosen items',
    tRow?.state === 'done' && tRow?.paths?.length === 3,
    JSON.stringify(tRow),
  );
  check('the selection stays after the download', (await selectedNames()).length === 3);

  // 3. A file and a folder: the skipped-folders dialog asks first; the folder's node_modules stays out.
  await row('a.md').click();
  await row('docs').click({ modifiers: ['Control'] });
  await row('a.md').click({ button: 'right' });
  await zipItem.click();
  const dialog = page.getByRole('dialog').last();
  check(
    'with a folder in it, the skipped-folders dialog opens',
    await dialog
      .locator('[data-sink-zip-skip-list]')
      .isVisible()
      .catch(() => false),
  );
  check(
    'the dialog names the item count',
    (await dialog.innerText()).includes('2 items'),
    await dialog.innerText(),
  );
  await page.screenshot({ path: `${shots}/2-dialog.png` });
  const [mixDl] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    dialog.getByRole('button', { name: 'Download', exact: true }).click(),
  ]);
  const mixZip = path.join(shots, 'mixed.zip');
  await mixDl.saveAs(mixZip);
  const mNames = zipNames(mixZip);
  check(
    'the zip holds the file and the folder, without node_modules',
    JSON.stringify(mNames.slice(1)) === JSON.stringify(['a.md', 'docs/d.md']),
    mNames.join(','),
  );

  // 4. One item: the menu stays as before (Download for a file).
  await row('a.md').click();
  await row('a.md').click({ button: 'right' });
  check(
    'one file still shows Download, not a selection zip',
    (await page.getByText('Download', { exact: true }).first().isVisible()) &&
      !(await page.getByText('Download as zip', { exact: true }).isVisible()),
  );
  await page.keyboard.press('Escape');

  // 5. Files Panel: the same zip for several items, and empty-space clicks clear.
  await page
    .locator('[data-container-id="topBar"] [aria-label="Files"]')
    .or(page.locator('[data-container-id="topBar"]').getByText('Files', { exact: true }))
    .first()
    .click();
  const files = page.locator('[data-sink-files-panel]').first();
  await files.waitFor({ timeout: 8000 });
  await files.locator('[data-sink-files-place="projects"]').click();
  await files.locator(`[data-sink-files-item="${projName}"]`).dblclick();
  const item = (name) => files.locator(`[data-sink-files-item="${projName}/${name}"]`);
  await item('a.md').waitFor({ timeout: 8000 });
  const filesSelected = async () => files.locator('[data-sink-files-item][data-selected]').count();
  for (let cycle = 1; cycle <= 2; cycle += 1) {
    await item('a.md').click();
    await item('b.md').click({ modifiers: ['Control'] });
    check(`Files cycle ${cycle}: two selected`, (await filesSelected()) === 2);
    const cb = await files.locator('[data-sink-files-content]').boundingBox();
    await page.mouse.click(cb.x + cb.width - 30, cb.y + cb.height - 30);
    check(`Files cycle ${cycle}: empty-space click clears`, (await filesSelected()) === 0);
  }
  await item('a.md').click();
  await item('b.md').click({ modifiers: ['Control'] });
  await item('b.md').click({ button: 'right' });
  const filesZipItem = page.getByText('Download 2 Items as Zip', { exact: true });
  check(
    'Files Panel offers Download 2 Items as Zip',
    await filesZipItem.isVisible().catch(() => false),
  );
  const [fpDl] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    filesZipItem.click(),
  ]);
  check(
    'Files Panel zip is named after the shared folder',
    fpDl.suggestedFilename() === `${projName} (2 items).zip`,
    fpDl.suggestedFilename(),
  );
  const fpZip = path.join(shots, 'files-panel.zip');
  await fpDl.saveAs(fpZip);
  const fpNames = zipNames(fpZip);
  check(
    'Files Panel zip holds the two files',
    JSON.stringify(fpNames.slice(1)) === JSON.stringify(['a.md', 'b.md']),
    fpNames.join(','),
  );
  await page.screenshot({ path: `${shots}/3-files-panel.png` });
  check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
} catch (error) {
  failed += 1;
  console.log('FAIL the run broke:', error.message.split('\n')[0]);
  await page.screenshot({ path: `${shots}/broke.png` }).catch(() => {});
} finally {
  try {
    await page.request.delete(base + '/api/transfers');
    if (projectId) await page.request.delete(`${base}/api/projects/${projectId}`);
    await page.request.post(base + '/api/layout/reset', { data: {} });
  } catch {
    /* ignore */
  }
  await browser.close();
  fs.rmSync(proj, { recursive: true, force: true });
}
console.log(`File Explorer selection: ${checks} checks, ${failed} failed`);
if (failed) process.exitCode = 1;
