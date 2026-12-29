// File and folder names come from the Workspace, where agents can write anything (M2-PLAN.md, step M2c): names that
// look like page code show as plain text in the File Explorer and the Files Panel, and never run. Also the search.
// Run against an isolated fake Sink whose Storage is <dir>:
//   SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=/tmp/fk/projects node web/test/file-names-as-text-browser.mjs
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const projectsDir = process.env.SINK_PROJECTS_DIR ?? '/tmp/fk/projects';
const shots = process.env.SHOTS_DIR ?? '/tmp/file-names-as-text-shots';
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

const proj = fs.mkdtempSync(path.join(projectsDir, 'namescheck-'));
const fileName = '<img src=x onerror="window.__pwned=1">.txt';
// A name can't hold "/", so no closing tags.
const folderName = '<b onmouseover="window.__pwned=2">bold';
fs.writeFileSync(path.join(proj, fileName), 'hi');
fs.mkdirSync(path.join(proj, folderName));
fs.writeFileSync(path.join(proj, folderName, '<svg onload="window.__pwned=3">.md'), '# x');
const projName = path.basename(proj);

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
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

  await row(fileName).waitFor({ timeout: 8000 });
  check('the file name shows as typed', (await row(fileName).count()) === 1);
  check('the folder name shows as typed', (await row(folderName).count()) === 1);
  await row(folderName).click();
  const inner = '<svg onload="window.__pwned=3">.md';
  await row(inner).waitFor({ timeout: 8000 });
  check('a name inside the folder shows as typed', (await row(inner).count()) === 1);
  await row(folderName).hover();
  await page.waitForTimeout(300);
  check(
    'no picture or bold element made from a name',
    (await tree.locator('img, b, svg[onload]').count()) === 0,
  );

  // The search lists the same names as text.
  const found = await page.request.get(
    `${base}/api/projects/${projectId}/fs/find?q=pwned&showHidden=1`,
  );
  const paths = (await found.json()).paths ?? [];
  check('the search finds them by name', paths.length === 2, JSON.stringify(paths));

  // The Files Panel shows the same folder.
  await page.request.get(`${base}/api/files/places`);
  const tree2 = await page.request.get(
    `${base}/api/projects/files:projects/fs/tree?path=${encodeURIComponent(projName)}&showHidden=1`,
  );
  const names = ((await tree2.json()).entries ?? []).map((e) => e.name).sort();
  check(
    'the Files Panel lists the names unchanged',
    JSON.stringify(names) === JSON.stringify([folderName, fileName].sort()),
    JSON.stringify(names),
  );
  await page.screenshot({ path: `${shots}/1-names-as-text.png` });
  check('nothing ran', (await page.evaluate(() => window.__pwned)) === undefined);
  check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
} catch (error) {
  failed += 1;
  console.log('FAIL the run broke:', error.message.split('\n')[0]);
  await page.screenshot({ path: `${shots}/broke.png` }).catch(() => {});
} finally {
  try {
    if (projectId) await page.request.delete(`${base}/api/projects/${projectId}`);
    await page.request.post(base + '/api/layout/reset', { data: {} });
  } catch {
    /* ignore */
  }
  await browser.close();
  fs.rmSync(proj, { recursive: true, force: true });
}
console.log(`File names as text: ${checks} checks, ${failed} failed`);
if (failed) process.exitCode = 1;
