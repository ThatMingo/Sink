// Resumable uploads (SINK-WEB.md section 9): a drop on File Explorer shows as one Transfers row with progress;
// a broken-off upload fails without leaving half a file in the project, and Retry carries on from the last piece
// the server has; Cancel throws the pieces away. Run against an isolated fake Sink:
//   SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=/tmp/fk/projects SINK_DATA_DIR=/tmp/fk/data node web/test/uploads-browser.mjs
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const projectsDir = process.env.SINK_PROJECTS_DIR ?? '/tmp/fk/projects';
const dataDir = process.env.SINK_DATA_DIR ?? '/tmp/fk/data';
const shots = process.env.SHOTS_DIR ?? '/tmp/uploads-shots';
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

const proj = fs.mkdtempSync(path.join(projectsDir, 'upcheck-'));
fs.mkdirSync(path.join(proj, 'in'));
const inDir = path.join(proj, 'in');
const MB = 1024 * 1024;

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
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
  projectId = (
    await (await page.request.post(base + '/api/projects', { data: { path: proj } })).json()
  ).project.id;
  const saved = (await (await page.request.get(base + '/api/bootstrap')).json()).layout;
  await page.request.put(base + '/api/layout', {
    data: { layout: { ...saved, activeProjectId: projectId, activeSessionId: null } },
  });
  await page.reload();
  await main.waitFor();
  await page.waitForTimeout(800);
  await page.locator('[aria-label="File Explorer"]').first().click();
  const row = page.getByText('in', { exact: true }).first();
  await row.waitFor();

  const drop = async (spec) => {
    const handle = await row.elementHandle();
    return page.evaluate(
      async ({ el, spec }) => {
        const makeFile = (f) =>
          f.size
            ? new File([new Uint8Array(f.size).fill(f.fill ?? 1)], f.name)
            : new File([f.text], f.name);
        const dt = new DataTransfer();
        const fileEntry = (f) => ({
          isFile: true,
          isDirectory: false,
          name: f.name,
          file: (ok) => ok(makeFile(f)),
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
        if (spec.kind === 'files') {
          for (const f of spec.files) dt.items.add(makeFile(f));
        } else {
          const entries = spec.items.map((it) => (it.children ? dirEntry(it) : fileEntry(it)));
          Object.defineProperty(dt, 'items', {
            value: entries.map((entry) => ({ kind: 'file', webkitGetAsEntry: () => entry })),
          });
          Object.defineProperty(dt, 'files', { value: [] });
        }
        const fire = (type) =>
          el.dispatchEvent(
            new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }),
          );
        fire('dragenter');
        fire('dragover');
        fire('drop');
      },
      { el: handle, spec },
    );
  };
  const transfersIcon = page
    .locator('[data-container-id="topBar"] [aria-label="Transfers"]')
    .first();
  const panel = page.locator('[data-sink-transfers-panel]').first();
  const rowNamed = (name) =>
    panel.locator('[data-sink-transfer-row]').filter({ hasText: name }).first();
  const stateOf = (name) =>
    page.evaluate(
      (n) =>
        [...document.querySelectorAll('[data-sink-transfer-row]')]
          .find((r) => r.textContent.includes(n))
          ?.getAttribute('data-state') ?? null,
      name,
    );
  const waitState = async (name, state, ms = 60_000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if ((await stateOf(name)) === state) return true;
      await page.waitForTimeout(200);
    }
    return false;
  };
  const exists = (rel) => fs.existsSync(path.join(inDir, rel));
  const piecesOnServer = () => {
    const dir = path.join(dataDir, 'tmp', 'uploads');
    return fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => !n.endsWith('.json')) : [];
  };

  // 1. Several files: one row, all land.
  await drop({
    kind: 'files',
    files: [
      { name: 'a.txt', text: 'A' },
      { name: 'b.txt', text: 'B' },
      { name: 'c.txt', text: 'C' },
    ],
  });
  await transfersIcon.click();
  await panel.waitFor();
  check(
    'three files make one row named "3 files"',
    await rowNamed('3 files')
      .isVisible()
      .catch(() => false),
  );
  check('the row finishes', await waitState('3 files', 'done', 20_000));
  check('all three files land', exists('a.txt') && exists('b.txt') && exists('c.txt'));
  await page.keyboard.press('Escape');

  // 2. A folder: one row with its number of files, the empty folder kept.
  await drop({
    kind: 'entries',
    items: [
      {
        name: 'site',
        children: [
          { name: 'index.html', text: '<h1>hi</h1>' },
          { name: 'css', children: [{ name: 'app.css', text: 'a{}' }] },
          { name: 'empty', children: [] },
        ],
      },
    ],
  });
  await transfersIcon.click();
  await panel.waitFor();
  check(
    'folder row is "site (2 files)"',
    await rowNamed('site (2 files)')
      .isVisible()
      .catch(() => false),
    await panel.innerText(),
  );
  check('folder row finishes', await waitState('site (2 files)', 'done', 20_000));
  check('folder files land', exists('site/index.html') && exists('site/css/app.css'));
  check('empty folder kept', exists('site/empty'));
  await page.keyboard.press('Escape');

  // 3. The connection breaks after two pieces: no half file in the project; Retry carries on from the server's offset.
  const offsets = [];
  let patches = 0;
  let broken = true;
  await page.route('**/api/uploads/**', async (route) => {
    const req = route.request();
    if (req.method() === 'PATCH') {
      patches += 1;
      offsets.push(Number(req.headers()['upload-offset']));
      if (broken && patches > 2)
        return route.fulfill({ status: 403, body: 'Connection broke (test)' });
    }
    return route.continue();
  });
  await drop({ kind: 'files', files: [{ name: 'resume.bin', size: 40 * MB, fill: 7 }] });
  await transfersIcon.click();
  await panel.waitFor();
  check(
    'broken upload shows failed',
    await waitState('resume.bin', 'failed', 30_000),
    String(await stateOf('resume.bin')),
  );
  check(
    'failed row says why',
    (await rowNamed('resume.bin').innerText()).includes('Failed'),
    await rowNamed('resume.bin').innerText(),
  );
  check('no half file lands in the project', !exists('resume.bin'));
  const signFailed = await page
    .locator(
      '[data-container-id="topBar"] [aria-label="Transfers"] [role="img"][aria-label="Failed"]',
    )
    .count();
  check('Transfers icon shows the failed sign', signFailed > 0);
  await page.screenshot({ path: `${shots}/1-upload-failed.png` });
  broken = false;
  const before = offsets.length;
  await rowNamed('resume.bin').locator('[data-sink-transfer-retry]').click();
  check(
    'Retry finishes the upload',
    await waitState('resume.bin', 'done', 60_000),
    String(await stateOf('resume.bin')),
  );
  const resumedFrom = offsets[before];
  check(
    'Retry carried on from the last piece (not from 0)',
    resumedFrom >= 16 * MB,
    `first offset after Retry: ${resumedFrom}`,
  );
  const out = path.join(inDir, 'resume.bin');
  const okFile =
    exists('resume.bin') &&
    fs.statSync(out).size === 40 * MB &&
    fs.readFileSync(out).every((b) => b === 7);
  check('the resumed file is whole and right', okFile);
  await page.screenshot({ path: `${shots}/2-upload-resumed.png` });
  await page.unroute('**/api/uploads/**');
  await page.keyboard.press('Escape');

  // 4. Slow upload: progress, the working sign, Cancel throws the pieces away.
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: 3 * MB,
  });
  await drop({ kind: 'files', files: [{ name: 'slow.bin', size: 60 * MB }] });
  await page.waitForTimeout(3000);
  check(
    'Transfers icon shows the working sign while uploading',
    (await page
      .locator(
        '[data-container-id="topBar"] [aria-label="Transfers"] [role="img"][aria-label="Working"]',
      )
      .count()) > 0,
  );
  await transfersIcon.click();
  await panel.waitFor();
  await page.waitForTimeout(1200);
  const slowText = await rowNamed('slow.bin').innerText();
  check(
    'upload row shows done of total, speed and time left',
    / of 60\.0 MB/.test(slowText) && /\/s/.test(slowText) && /left/.test(slowText),
    slowText,
  );
  await page.screenshot({ path: `${shots}/3-uploading.png` });
  const piecesWhileRunning = piecesOnServer().length;
  await rowNamed('slow.bin').locator('[data-sink-transfer-cancel]').click();
  check('Cancel stops it', await waitState('slow.bin', 'canceled', 5000));
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  await page.waitForTimeout(1500);
  check(
    'pieces were on the server while it ran',
    piecesWhileRunning > 0,
    String(piecesWhileRunning),
  );
  check('Cancel throws the pieces away', piecesOnServer().length === 0, piecesOnServer().join(','));
  check('nothing lands after Cancel', !exists('slow.bin'));
  await panel.getByRole('button', { name: 'Clear finished' }).click();
  await page.waitForTimeout(300);
  check('Clear finished empties the list', (await panel.innerText()).includes('No transfers'));
  await page.keyboard.press('Escape');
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
console.log(`Resumable uploads: ${checks} checks, ${failed} failed`);
if (failed) process.exitCode = 1;
