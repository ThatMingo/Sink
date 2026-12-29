// Transfers and Download as zip (SINK-WEB.md section 9, FILE-EXPLORER.md "Download"): the Transfers icon sits in the
// Top Bar left of View; Download as zip asks which skipped folders to include, remembers the ticks and makes a real
// zip; every download shows in the Transfers Panel with progress, Cancel, Retry and Clear; the icon shows signs.
// Run against an isolated fake Sink:
//   SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=/tmp/fk/projects node web/test/transfers-browser.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const projectsDir = process.env.SINK_PROJECTS_DIR ?? '/tmp/fk/projects';
const shots = process.env.SHOTS_DIR ?? '/tmp/transfers-shots';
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

// A project with junk folders, a nested node_modules, a .git and a big file.
const proj = fs.mkdtempSync(path.join(projectsDir, 'zipcheck-'));
const write = (rel, content) => {
  const p = path.join(proj, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
};
write('src/main.ts', 'export const a = 1;\n');
write('src/deep/util.ts', 'export const b = 2;\n');
write('node_modules/left/index.js', 'junk');
write('packages/web/node_modules/also/index.js', 'junk');
write('dist/out.js', 'built');
write('.git/HEAD', 'ref: refs/heads/main\n');
const big = path.join(proj, 'big.bin');
execFileSync('dd', ['if=/dev/urandom', `of=${big}`, 'bs=1M', 'count=40', 'status=none']);
const projName = path.basename(proj);

const zipNames = (file) =>
  execFileSync('python3', [
    '-I',
    '-c',
    'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);bad=z.testzip();print("BAD" if bad else "OK");print("\\n".join(z.namelist()))',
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
  // Make the new project the active one, from the Breadcrumb's list of projects.
  await page.locator('[aria-label="Breadcrumb"]').first().locator('button').first().click();
  await page
    .locator('[aria-label="Breadcrumb"]')
    .getByText(projName, { exact: true })
    .last()
    .click();
  await page.waitForTimeout(800);

  // 1. Default place: Top Bar, just left of View, shown as an icon.
  const transfersIcon = page
    .locator('[data-container-id="topBar"] [aria-label="Transfers"]')
    .first();
  const iconThere = await transfersIcon.waitFor({ timeout: 5000 }).then(
    () => true,
    () => false,
  );
  check('Transfers icon is in the Top Bar', iconThere);
  const viewBox = await page
    .locator('[data-container-id="topBar"]')
    .getByText('Chat', { exact: true })
    .first()
    .boundingBox()
    .catch(() => null);
  const tBox = await transfersIcon.boundingBox().catch(() => null);
  check(
    'Transfers sits left of View',
    Boolean(tBox && viewBox && tBox.x + tBox.width <= viewBox.x + 1),
    JSON.stringify({ tBox, viewBox }),
  );
  await page.screenshot({
    path: `${shots}/1-top-bar.png`,
    clip: { x: 0, y: 0, width: 1440, height: 80 },
  });

  // Empty Panel.
  await transfersIcon.click();
  const panel = page.locator('[data-sink-transfers-panel]').first();
  await panel.waitFor();
  check('empty Panel says No transfers', (await panel.innerText()).includes('No transfers'));
  await page.keyboard.press('Escape');

  // 2. Download as zip from a folder's right-click menu: the dialog lists every skipped folder.
  await page.locator('[aria-label="File Explorer"]').first().click();
  const srcRow = page
    .locator('[data-sink-tree-row]')
    .filter({ hasText: /^src$/ })
    .first()
    .or(page.getByText('src', { exact: true }).first());
  await page.screenshot({ path: `${shots}/0-file-explorer.png` });
  await srcRow.first().waitFor({ timeout: 8000 });
  // Whole project from the empty part of the tree.
  const treeBox = await page.getByText('src', { exact: true }).first().boundingBox();
  await page.mouse.click(treeBox.x + 20, treeBox.y + 300, { button: 'right' });
  const rootItem = page.getByText('Download project as zip', { exact: true });
  check(
    'empty tree area offers Download project as zip',
    await rootItem.isVisible().catch(() => false),
  );
  await rootItem.click();
  const dialog = page.getByRole('dialog').last();
  await dialog.waitFor();
  const boxes = dialog.locator('[data-sink-zip-skip-list] [role="checkbox"]');
  const listText = await dialog.locator('[data-sink-zip-skip-list]').innerText();
  check(
    'dialog lists all 11 skipped folders',
    [
      'node_modules',
      '.git',
      'dist',
      'build',
      '.next',
      '.nuxt',
      '.turbo',
      '.cache',
      'coverage',
      '__pycache__',
      '.venv',
    ].every((n) => listText.includes(n)),
    listText,
  );
  check(
    '11 tick boxes, nothing ticked at first',
    (await boxes.count()) === 11 && (await dialog.locator('[aria-checked="true"]').count()) === 0,
  );
  await dialog.getByText('.git', { exact: true }).click();
  await page.screenshot({ path: `${shots}/2-zip-dialog.png` });
  const [zipDl] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    dialog.getByRole('button', { name: 'Download', exact: true }).click(),
  ]);
  check(
    'zip has the project name',
    zipDl.suggestedFilename() === `${projName}.zip`,
    zipDl.suggestedFilename(),
  );
  const zipPath = path.join(shots, 'project.zip');
  await zipDl.saveAs(zipPath);
  const names = zipNames(zipPath);
  check('zip opens and checks out', names[0] === 'OK', names[0]);
  check(
    'zip has the source files',
    names.includes(`${projName}/src/main.ts`) && names.includes(`${projName}/src/deep/util.ts`),
    names.join(','),
  );
  check('ticked .git is in the zip', names.includes(`${projName}/.git/HEAD`));
  check(
    'node_modules left out at any depth',
    !names.some((n) => n.includes('node_modules')),
    names.join(','),
  );
  check('dist left out', !names.some((n) => n.includes('/dist/')));

  // The row says Done.
  await transfersIcon.click();
  const zipRow = panel
    .locator('[data-sink-transfer-row]')
    .filter({ hasText: `${projName}.zip` })
    .first();
  await zipRow.waitFor();
  await page
    .waitForFunction(
      () =>
        document
          .querySelector(`[data-sink-transfer-row] [data-sink-transfer-line]`)
          ?.textContent?.startsWith('Done'),
      null,
      { timeout: 10000 },
    )
    .catch(() => {});
  check('zip row says Done', (await zipRow.innerText()).includes('Done'), await zipRow.innerText());
  await page.screenshot({ path: `${shots}/3-zip-done.png` });
  await page.keyboard.press('Escape');

  // 3. Ticks are remembered; a folder offers Download as zip too.
  await page.getByText('src', { exact: true }).first().click({ button: 'right' });
  await page.getByText('Download as zip', { exact: true }).click();
  const dialog2 = page.getByRole('dialog').last();
  await dialog2.waitFor();
  check('dialog names the folder', (await dialog2.innerText()).includes('“src”'));
  const gitTicked = await dialog2
    .locator('[data-sink-zip-skip-list]')
    .evaluate((el) =>
      [...el.querySelectorAll('[aria-checked="true"]')]
        .map((n) => n.getAttribute('aria-label'))
        .join('|'),
    );
  check('the .git tick is remembered', gitTicked.includes('.git'), gitTicked);
  const [srcDl] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    dialog2.getByRole('button', { name: 'Download', exact: true }).click(),
  ]);
  const srcZip = path.join(shots, 'src.zip');
  await srcDl.saveAs(srcZip);
  const srcNames = zipNames(srcZip);
  check(
    'folder zip has only that folder',
    srcNames.slice(1).every((n) => n.startsWith('src/')) && srcNames.includes('src/deep/util.ts'),
    srcNames.join(','),
  );

  // 4. A slow single-file download: progress, the working sign, Cancel, Retry, Clear.
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: 4 * 1024 * 1024,
    uploadThroughput: -1,
  });
  await page.getByText('big.bin', { exact: true }).first().click({ button: 'right' });
  const [firstDl] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    page.getByText('Download', { exact: true }).click(),
  ]);
  await page.waitForTimeout(2500);
  const signVisible = await page
    .locator(
      '[data-container-id="topBar"] [aria-label="Transfers"] [role="img"][aria-label="Working"]',
    )
    .count();
  check('Transfers icon shows the working sign while a download runs', signVisible > 0);
  await page.screenshot({
    path: `${shots}/4-working-sign.png`,
    clip: { x: 900, y: 0, width: 540, height: 80 },
  });
  await transfersIcon.click();
  const bigRow = panel.locator('[data-sink-transfer-row]').filter({ hasText: 'big.bin' }).first();
  await bigRow.waitFor();
  await page.waitForTimeout(1500);
  const runningText = await bigRow.innerText();
  check('running row shows done of total', / of 40\.0 MB/.test(runningText), runningText);
  check(
    'running row shows speed and time left',
    /\/s/.test(runningText) && /left/.test(runningText),
    runningText,
  );
  await page.screenshot({ path: `${shots}/5-running.png` });
  await bigRow.locator('[data-sink-transfer-cancel]').click();
  await page.waitForTimeout(800);
  check(
    'Cancel stops it',
    (await bigRow.getAttribute('data-state')) === 'canceled',
    await bigRow.innerText(),
  );
  const serverRow = (await (await page.request.get(base + '/api/transfers')).json()).transfers.find(
    (t) => t.name === 'big.bin',
  );
  check(
    'the server stopped sending too',
    serverRow?.state === 'canceled' && serverRow.bytesDone < 40 * 1024 * 1024,
    JSON.stringify(serverRow),
  );
  await page.screenshot({ path: `${shots}/6-canceled.png` });
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  // Chromium itself now and then drops a download that starts in the moment it notices the end of a canceled one (seen
  // on 2026-12-28 with Playwright 1.66.1, in a small page without Sink too). What still waited in the slow connection
  // makes it notice late, so first let it.
  await firstDl.failure();
  const [retryDl] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    bigRow.locator('[data-sink-transfer-retry]').click(),
  ]);
  const bigOut = path.join(shots, 'big.bin');
  await retryDl.saveAs(bigOut);
  check('Retry downloads the whole file', fs.statSync(bigOut).size === 40 * 1024 * 1024);
  const retried = panel.locator('[data-sink-transfer-row]').filter({ hasText: 'big.bin' });
  await page
    .waitForFunction(
      () =>
        [...document.querySelectorAll('[data-sink-transfer-row]')].some(
          (r) => r.textContent.includes('big.bin') && r.getAttribute('data-state') === 'done',
        ),
      null,
      { timeout: 10000 },
    )
    .catch(() => {});
  check(
    'Retry replaces the old row',
    (await retried.count()) === 1,
    JSON.stringify(
      await retried.evaluateAll((els) =>
        els.map((e) => [
          e.getAttribute('data-sink-transfer-row'),
          e.getAttribute('data-state'),
          e.textContent,
        ]),
      ),
    ) +
      JSON.stringify(
        (await (await page.request.get(base + '/api/transfers')).json()).transfers.map((t) => [
          t.id,
          t.state,
        ]),
      ),
  );
  check('retried row is done', (await retried.first().getAttribute('data-state')) === 'done');
  await page.screenshot({ path: `${shots}/7-after-retry.png` });

  // 5. Reload: the list comes back from the server.
  await page.keyboard.press('Escape');
  await page.reload();
  await main.waitFor();
  await transfersIcon.click();
  await panel.waitFor();
  check(
    'rows survive a reload',
    (await panel.locator('[data-sink-transfer-row]').count()) >= 3,
    String(await panel.locator('[data-sink-transfer-row]').count()),
  );
  await panel.getByRole('button', { name: 'Clear finished' }).click();
  await page.waitForTimeout(500);
  check('Clear finished empties the list', (await panel.innerText()).includes('No transfers'));
  await page.keyboard.press('Escape');
} finally {
  // Leave the fake Sink clean for the other browser tests.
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
console.log(`Transfers and Download as zip: ${checks} checks, ${failed} failed`);
if (failed) process.exitCode = 1;
