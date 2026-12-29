// Code Editor through the workspace service (M2-PLAN.md, step M2c; CODE-EDITOR.md "Saving", lines 34-38): a file opens,
// a save reaches the disk and keeps the file's permissions, a change made outside Sink comes in (or, with unsaved
// text, shows "changed on disk" and Load from disk brings it in), and a file deleted outside Sink says so and keeps the text as unsaved.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=/tmp/fk/projects node web/test/code-editor-disk-browser.mjs
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/code-editor-disk-shots';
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

const projectsDir = process.env.SINK_PROJECTS_DIR ?? '/tmp/fk/projects';
const folder = fs.mkdtempSync(path.join(projectsDir, 'editor-'));
const script = path.join(folder, 'run.sh');
fs.writeFileSync(script, '#!/bin/sh\necho one\n');
fs.chmodSync(script, 0o755);

let projectId = null;
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));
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
  projectId = (
    await (await page.request.post(base + '/api/projects', { data: { path: folder } })).json()
  ).project?.id;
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
    data: { layout: { ...layout, activeProjectId: projectId, activeSessionId: null } },
  });
  await page.reload();
  await main.waitFor();
  await page.waitForTimeout(1200);
  await page.locator('[aria-label="File Explorer"]').first().click();
  await page.getByText('run.sh', { exact: true }).first().dblclick();
  const editor = page.locator('.cm-content').first();
  check(
    'the file opens',
    await waitUntil(async () => (await editor.innerText()).includes('echo one')),
  );

  // A save reaches the disk and keeps the permissions.
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('echo two\n');
  await page.keyboard.press('Control+KeyS');
  check(
    'the save reaches the disk',
    await waitUntil(() => fs.readFileSync(script, 'utf8').includes('echo two')),
    JSON.stringify(fs.readFileSync(script, 'utf8')),
  );
  check('the file keeps its permissions', (fs.statSync(script).mode & 0o777) === 0o755);

  // A change outside Sink comes in by itself (Settings: reload changed files, on by default).
  await page.waitForTimeout(500);
  fs.writeFileSync(script, '#!/bin/sh\necho from outside\n');
  check(
    'a change outside Sink comes in',
    await waitUntil(async () => (await editor.innerText()).includes('echo from outside')),
  );

  // With unsaved changes it isn't replaced: Sink says so, and Load from disk brings it in.
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('# mine\n');
  fs.writeFileSync(script, '#!/bin/sh\necho second outside\n');
  const banner = page
    .getByText('run.sh changed on disk. Your unsaved changes are still here.')
    .first();
  check(
    'a change with unsaved text shows',
    await waitUntil(() => banner.isVisible().catch(() => false)),
  );
  check('the unsaved text stays', (await editor.innerText()).includes('# mine'));
  await page.screenshot({ path: `${shots}/1-changed-on-disk.png` });
  await page.getByRole('button', { name: 'Load from disk' }).first().click();
  check(
    'Load from disk brings the new text in',
    await waitUntil(async () => (await editor.innerText()).includes('echo second outside')),
  );

  // A file deleted outside Sink says so.
  fs.rmSync(script);
  const gone = page.getByText('was deleted or renamed outside Sink', { exact: false }).first();
  check('a deleted file says so', await waitUntil(() => gone.isVisible().catch(() => false)));
  check('its text stays', (await editor.innerText()).includes('echo second outside'));
  await page.screenshot({ path: `${shots}/2-deleted.png` });
  check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
} catch (err) {
  failed += 1;
  console.log('FAIL crashed', err?.message ?? err);
  await page.screenshot({ path: `${shots}/broke.png` }).catch(() => {});
} finally {
  if (projectId) await page.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  await page.request.post(base + '/api/layout/reset', { data: {} }).catch(() => {});
  await browser.close();
  fs.rmSync(folder, { recursive: true, force: true });
}
console.log(`Code Editor and the disk: ${checks} checks, ${failed} failed`);
if (failed) process.exitCode = 1;
