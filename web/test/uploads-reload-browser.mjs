// Uploads (SINK-WEB.md section 9), part 2: small files go up many to a request (not one round trip each),
// and a reload in the middle of an upload keeps its row as paused; dropping the same files again carries on
// (finished files skipped, the big file resumes from its last piece, no "copy" folder). Run against an isolated fake Sink:
//   SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=/tmp/fk/projects SINK_DATA_DIR=/tmp/fk/data node web/test/uploads-reload-browser.mjs
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const projectsDir = process.env.SINK_PROJECTS_DIR ?? '/tmp/fk/projects';
const dataDir = process.env.SINK_DATA_DIR ?? '/tmp/fk/data';
const shots = process.env.SHOTS_DIR ?? '/tmp/uploads-reload-shots';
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
        // A fixed lastModified, so the same file dropped again after a reload is recognised.
        const makeFile = (f) =>
          new File([f.size ? new Uint8Array(f.size).fill(f.fill ?? 1) : f.text], f.name, {
            lastModified: 1_700_000_000_000,
          });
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
  const rowsNamed = (name) =>
    page.evaluate(
      (n) =>
        [...document.querySelectorAll('[data-sink-transfer-row]')].filter((r) =>
          r.textContent.includes(n),
        ).length,
      name,
    );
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
  const count = { bundles: 0, bundleFiles: 0, tusCreates: 0, firstPatchOffsets: new Map() };
  page.on('request', (req) => {
    const url = req.url();
    if (req.method() === 'POST' && url.endsWith('/fs/upload')) {
      count.bundles += 1;
    }
    if (req.method() === 'POST' && url.endsWith('/api/uploads')) count.tusCreates += 1;
    if (req.method() === 'PATCH' && url.includes('/api/uploads/')) {
      const id = url.split('/').pop();
      if (!count.firstPatchOffsets.has(id))
        count.firstPatchOffsets.set(id, Number(req.headers()['upload-offset']));
    }
  });
  page.on('dialog', (d) => void d.accept());
  // Counts the files the page puts into bundle requests (multipart bodies with files aren't readable from here).
  await page.addInitScript(() => {
    const append = FormData.prototype.append;
    window.__bundleFiles = 0;
    FormData.prototype.append = function (name, ...rest) {
      if (name === 'files') window.__bundleFiles += 1;
      return append.call(this, name, ...rest);
    };
    // And the files of the bundles the server has said yes to. Kept through a reload.
    const send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (body) {
      const files = body instanceof FormData ? body.getAll('files').length : 0;
      if (files)
        this.addEventListener('load', () => {
          if (this.status < 300)
            sessionStorage.confirmed = Number(sessionStorage.confirmed ?? 0) + files;
        });
      return send.call(this, body);
    };
  });
  await page.reload();
  await page.locator('[data-sink-main-area]').waitFor();
  await page.waitForTimeout(800);
  await page.locator('[aria-label="File Explorer"]').first().click();
  await row.waitFor();
  const bundleFiles = () => page.evaluate(() => window.__bundleFiles);
  const small = (n, prefix) =>
    Array.from({ length: n }, (_, i) => ({
      name: `${prefix}${i}.txt`,
      text: `file ${prefix}${i} `.repeat(1 + (i % 40)),
    }));

  // 1. A folder of 300 small files goes up in a few requests, not one per file.
  await drop({ kind: 'entries', items: [{ name: 'many', children: small(300, 's') }] });
  await transfersIcon.click();
  await panel.waitFor();
  check(
    '300 small files finish',
    await waitState('many (300 files)', 'done', 30_000),
    String(await stateOf('many (300 files)')),
  );
  check(
    'all 300 land',
    fs.existsSync(path.join(inDir, 'many')) &&
      fs.readdirSync(path.join(inDir, 'many')).length === 300,
  );
  check(
    'small files went up together (2 requests for 300 files)',
    count.bundles === 2 && (await bundleFiles()) === 300,
    JSON.stringify({ b: count.bundles, f: await bundleFiles() }),
  );
  check(
    'no file-by-file uploads for small files',
    count.tusCreates === 0,
    String(count.tusCreates),
  );
  check(
    'content is right',
    fs.readFileSync(path.join(inDir, 'many', 's7.txt'), 'utf8') === 'file s7 '.repeat(8),
  );
  await page.keyboard.press('Escape');

  // 2. A reload in the middle: the row stays as paused, with no Retry (the page lost the files).
  const spec = {
    kind: 'entries',
    items: [
      {
        name: 'pkg',
        children: [
          ...small(450, 'p'),
          { name: 'big.bin', size: 40 * MB, fill: 9 },
          { name: 'deep', children: small(5, 'd') },
        ],
      },
    ],
  };
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: 1 * MB,
  });
  count.bundles = 0;
  await page.evaluate(() => sessionStorage.removeItem('confirmed'));
  await drop(spec);
  const end = Date.now() + 30_000;
  while (
    Date.now() < end &&
    !(count.firstPatchOffsets.size > 0 && fs.existsSync(path.join(inDir, 'pkg', 'p0.txt')))
  )
    await page.waitForTimeout(200);
  await page.waitForTimeout(1000);
  const smallLanded = () =>
    fs.existsSync(path.join(inDir, 'pkg'))
      ? fs
          .readdirSync(path.join(inDir, 'pkg'), { recursive: true })
          .filter((n) => String(n).endsWith('.txt')).length
      : 0;
  const landedBefore = smallLanded();
  check(
    'part of the drop is in before the reload',
    landedBefore > 0 && !exists('pkg/big.bin'),
    String(landedBefore),
  );
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  await page.reload();
  await page.locator('[data-sink-main-area]').waitFor();
  await page.waitForTimeout(800);
  // What the page knew to be in when it reloaded. Files of a bundle whose answer it never got may be there already;
  // they go up once more, to the same place.
  const confirmed = Number(await page.evaluate(() => sessionStorage.confirmed ?? 0));
  await transfersIcon.click();
  await panel.waitFor();
  const label = 'pkg (456 files)';
  check(
    'after the reload the row is still listed',
    (await rowsNamed(label)) === 1,
    await panel.innerText(),
  );
  check(
    'it shows as paused',
    (await rowNamed(label).innerText()).includes('Paused by a reload'),
    await rowNamed(label).innerText(),
  );
  const pausedText = await rowNamed(label).innerText();
  const doneMB = Number((/([\d.]+) MB of/.exec(pausedText) ?? [])[1] ?? 0);
  check(
    'the paused row counts what the server already has of the big file',
    doneMB >= 1,
    pausedText,
  );
  check(
    'a paused row has no Retry',
    (await rowNamed(label).locator('[data-sink-transfer-retry]').count()) === 0,
  );
  check(
    'a paused upload does not show the failed sign',
    (await page
      .locator(
        '[data-container-id="topBar"] [aria-label="Transfers"] [role="img"][aria-label="Failed"]',
      )
      .count()) === 0,
  );
  await page.screenshot({ path: `${shots}/1-paused-after-reload.png` });
  await page.keyboard.press('Escape');

  // 3. Dropping the same files again carries on: one row, finished files skipped, big file resumed, no copy folder.
  count.bundles = 0;
  count.firstPatchOffsets.clear();
  await page
    .locator('[aria-label="File Explorer"]')
    .first()
    .click()
    .catch(() => {});
  await row.waitFor();
  await drop(spec);
  await transfersIcon.click();
  await panel.waitFor();
  check(
    'the carried-on upload finishes',
    await waitState(label, 'done', 60_000),
    String(await stateOf(label)),
  );
  check('still one row for the drop', (await rowsNamed(label)) === 1, await panel.innerText());
  check('no "pkg copy" folder', !exists('pkg copy'), fs.readdirSync(inDir).join(','));
  const pkgFiles = fs.readdirSync(path.join(inDir, 'pkg'));
  check(
    'every file is in pkg',
    pkgFiles.length === 452 && exists('pkg/deep/d4.txt'),
    String(pkgFiles.length),
  );
  const sentAgain = await bundleFiles();
  check(
    'only the small files not yet in were sent again',
    confirmed > 0 && sentAgain === 455 - confirmed,
    JSON.stringify({ sentAgain, confirmed, landedBefore }),
  );
  const offs = [...count.firstPatchOffsets.values()];
  check(
    'the big file carried on from where it stopped (not from 0)',
    offs.length === 1 && offs[0] >= 1 * MB,
    JSON.stringify(offs),
  );
  const big = path.join(inDir, 'pkg', 'big.bin');
  check(
    'the big file is whole and right',
    fs.statSync(big).size === 40 * MB && fs.readFileSync(big).every((b) => b === 9),
  );
  await page.screenshot({ path: `${shots}/2-carried-on.png` });
  await page.reload();
  await page.locator('[data-sink-main-area]').waitFor();
  await page.waitForTimeout(800);
  await transfersIcon.click();
  await panel.waitFor();
  check(
    'a finished upload is not kept through a reload',
    (await rowsNamed(label)) === 0,
    await panel.innerText(),
  );
  await page.keyboard.press('Escape');

  // 4. Clearing a paused upload deletes its pieces on the server right away (not after a day).
  const piecesOnServer = () => {
    const dir = path.join(dataDir, 'tmp', 'uploads');
    return fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => !n.endsWith('.json')) : [];
  };
  const piecesBefore = piecesOnServer().length;
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: 1 * MB,
  });
  count.firstPatchOffsets.clear();
  await drop({ kind: 'files', files: [{ name: 'gone.bin', size: 30 * MB, fill: 3 }] });
  const until = Date.now() + 20_000;
  while (Date.now() < until && count.firstPatchOffsets.size === 0) await page.waitForTimeout(200);
  await page.waitForTimeout(2500);
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  await page.reload();
  await page.locator('[data-sink-main-area]').waitFor();
  await page.waitForTimeout(800);
  check(
    'pieces of the paused upload wait on the server',
    piecesOnServer().length > piecesBefore,
    String(piecesOnServer().length),
  );
  await transfersIcon.click();
  await panel.waitFor();
  await rowNamed('gone.bin').locator('[data-sink-transfer-clear]').click();
  await page.waitForTimeout(1500);
  check('the cleared row is gone', (await rowsNamed('gone.bin')) === 0);
  check(
    'clearing a paused upload deletes its pieces',
    piecesOnServer().length === piecesBefore,
    piecesOnServer().join(','),
  );
  check('nothing of it lands in the project', !exists('gone.bin'));
  await page.keyboard.press('Escape');
} finally {
  try {
    await page.request.delete(base + '/api/transfers');
    if (projectId) await page.request.delete(`${base}/api/projects/${projectId}`);
    await page.request.post(base + '/api/layout/reset', { data: {} });
    await page.evaluate(() => localStorage.removeItem('sink-upload-runs'));
  } catch {
    /* ignore */
  }
  await browser.close();
  fs.rmSync(proj, { recursive: true, force: true });
}
console.log(`Uploads, small files and reload: ${checks} checks, ${failed} failed`);
if (failed) process.exitCode = 1;
