// Dropping from Finder onto File Explorer (FILE-EXPLORER.md): several files at once, a big file (over
// 500 MB) and a whole folder with inner and empty folders all land in the project; names never clash.
// Folders can't come from a synthetic drop, so the test hands File Explorer the same entries the
// browser gives for a folder (webkitGetAsEntry), over a real DataTransfer.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/file-explorer-drops-browser.mjs
// SINK_PROJECT: a folder for the fake Sink to open (default /tmp/fk/projects/demo); it gets a "drops-…" folder.
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const projectDir = process.env.SINK_PROJECT ?? '/tmp/fk/projects/demo';
const BIG = Number(process.env.BIG_MB ?? 520) * 1024 * 1024;
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};

const dropDir = `drops-${Date.now()}`;
fs.mkdirSync(path.join(projectDir, dropDir), { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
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
  projectId = (
    await (await page.request.post(base + '/api/projects', { data: { path: projectDir } })).json()
  ).project?.id;
  check('project added', Boolean(projectId));
  const saved = (await (await page.request.get(base + '/api/bootstrap')).json()).layout;
  await page.request.put(base + '/api/layout', {
    data: { layout: { ...saved, activeProjectId: projectId, activeSessionId: null } },
  });
  await page.reload();
  await main.waitFor();
  await page.waitForTimeout(800);
  await page.locator('[aria-label="File Explorer"]').first().click();
  const row = page.getByText(dropDir, { exact: true }).first();
  await row.waitFor();

  // Drops on the drop folder's row. kind: 'files' (plain File list) or 'entries' (folder entries).
  const drop = async (spec) => {
    const handle = await row.elementHandle();
    return page.evaluate(
      async ({ el, spec }) => {
        const makeFile = (f) =>
          f.size ? new File([new Uint8Array(f.size)], f.name) : new File([f.text], f.name);
        const dt = new DataTransfer();
        const fileEntry = (f) => ({
          isFile: true,
          isDirectory: false,
          name: f.name,
          file: (ok) => ok(makeFile(f)),
        });
        const dirEntry = (d) => {
          let given = false;
          // Hands its children in two batches, like Chrome does for big folders, then an empty one.
          const kids = d.children.map((c) => (c.children ? dirEntry(c) : fileEntry(c)));
          const batches = [kids.slice(0, 1), kids.slice(1), []];
          return {
            isFile: false,
            isDirectory: true,
            name: d.name,
            createReader: () => ({
              readEntries: (ok) => {
                ok(given ? (batches.shift() ?? []) : ((given = true), batches.shift()));
              },
            }),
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
        return true;
      },
      { el: handle, spec },
    );
  };
  const waitFor = async (rel, ms = 120_000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (fs.existsSync(path.join(projectDir, dropDir, rel))) return true;
      await page.waitForTimeout(250);
    }
    return false;
  };
  // Toasts go away on their own, so every error toast is noted as it appears.
  await page.evaluate(() => {
    window.__dropErrors = [];
    new MutationObserver(() => {
      if (document.body.innerText.includes('Could not upload files'))
        window.__dropErrors.push(Date.now());
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  const errors = async () => {
    const n = await page.evaluate(() => window.__dropErrors.length);
    await page.evaluate(() => {
      window.__dropErrors = [];
    });
    return n > 0;
  };

  // 1. Several files at once.
  await drop({
    kind: 'files',
    files: [
      { name: 'one.txt', text: '1' },
      { name: 'two.txt', text: '2' },
      { name: 'three.txt', text: '3' },
    ],
  });
  check(
    'several files: all three copied',
    (await waitFor('three.txt', 15_000)) &&
      (await waitFor('one.txt', 1)) &&
      (await waitFor('two.txt', 1)),
  );
  check('several files: no error toast', !(await errors()));
  await drop({ kind: 'files', files: [{ name: 'one.txt', text: 'again' }] });
  check('same name again gets "copy"', await waitFor('one copy.txt', 15_000));
  check(
    'original kept',
    fs.readFileSync(path.join(projectDir, dropDir, 'one.txt'), 'utf8') === '1',
  );

  // 2. A folder with an inner folder and an empty folder.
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
      { name: 'loose.md', text: '# hi' },
    ],
  });
  check('folder: inner file copied', await waitFor('site/css/app.css', 15_000));
  check('folder: top file copied', await waitFor('site/index.html', 1));
  check('folder: empty folder kept', await waitFor('site/empty', 1));
  check('folder: loose file beside it copied', await waitFor('loose.md', 1));
  check('folder: no error toast', !(await errors()));
  await row.click();
  await page.waitForTimeout(800);
  check(
    'folder shows in the tree',
    await page.getByText('site', { exact: true }).first().isVisible(),
  );
  await page.screenshot({ path: '/tmp/drops-tree.png' });

  // 3. A big file.
  const t0 = Date.now();
  await drop({ kind: 'files', files: [{ name: 'big.bin', size: BIG }] });
  const bigOk = await waitFor('big.bin', 240_000);
  let size = 0;
  if (bigOk) {
    const end = Date.now() + 120_000;
    while (
      Date.now() < end &&
      (size = fs.statSync(path.join(projectDir, dropDir, 'big.bin')).size) < BIG
    )
      await page.waitForTimeout(500);
  }
  check(
    `big file (${Math.round(BIG / 1048576)} MB) copied whole`,
    size === BIG,
    `${size} of ${BIG}`,
  );
  check('big file: no error toast', !(await errors()));
  console.log(`big file took ${((Date.now() - t0) / 1000).toFixed(1)}s`);
} finally {
  fs.rmSync(path.join(projectDir, dropDir), { recursive: true, force: true });
  if (projectId) await page.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  await browser.close();
}
console.log(`File Explorer drops: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
