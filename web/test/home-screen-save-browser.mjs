// Downloads in Sink opened from the iPhone's Home Screen stay inside Sink (issue #158): the file goes to the share
// sheet, never to the browser's own download. Needs a running fake server (SINK_URL) with a built web/dist.
// Chromium with iPhone emulation and a stand-in for iOS (navigator.standalone, the share sheet and its rules):
// it proves what Sink asks of iOS, not what a real iPhone then does.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SINK_SCREENSHOTS;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
let passed = 0;
const check = (name, ok, detail = '') => {
  assert.ok(ok, `${name} ${detail}`);
  passed += 1;
};

const first = await browser.newContext();
const send = async (method, url, data) => {
  const res = await first.request.fetch(`${base}/api${url}`, { method, data });
  assert.ok(res.ok(), `${url}: ${await res.text()}`);
  return res.json();
};
await send('POST', '/auth/login', { username: 'admin', password: 'test-pass-secret-123' });
const storageState = await first.storageState();
const name = `Phone save ${Date.now()}`;
const { project } = await send('POST', '/projects', { mode: 'new', name });
await writeFile(path.join(project.path, 'AGENTS.md'), '# Hello from the project\n');
await writeFile(path.join(project.path, 'photo.png'), 'not really a picture');

/** A plain PDF with one line of text on each page. */
const PDF_PAGES = 12;
function pdfFile() {
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    `<</Type/Pages/Count ${PDF_PAGES}/Kids[${Array.from({ length: PDF_PAGES }, (_, i) => `${4 + i * 2} 0 R`).join(' ')}]>>`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
  ];
  for (let i = 0; i < PDF_PAGES; i += 1) {
    const text = `BT /F1 48 Tf 60 700 Td (Page ${i + 1}) Tj ET`;
    objects.push(
      `<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R>>>>/Contents ${5 + i * 2} 0 R>>`,
      `<</Length ${text.length}>>stream\n${text}\nendstream`,
    );
  }
  let out = '%PDF-1.4\n';
  const at = objects.map((body, i) => {
    const start = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return start;
  });
  const table = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('');
  return `${out}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${table}\n%%EOF`;
}
await writeFile(path.join(project.path, 'plan.pdf'), pdfFile());
await writeFile(path.join(project.path, 'broken.pdf'), 'not a PDF');

/** iOS as Sink sees it. `answers`: what the share sheet does, one per opening. */
async function open({ standalone = true, share = true, answers = [], device = 'iPhone 15' } = {}) {
  const context = await browser.newContext({ ...devices[device], storageState });
  await context.addInitScript(
    ({ standalone, share, answers }) => {
      window.shared = [];
      Object.defineProperty(Navigator.prototype, 'standalone', { get: () => standalone });
      Object.defineProperty(Navigator.prototype, 'canShare', {
        value: share ? (data) => data.files?.every((f) => f instanceof File) === true : undefined,
      });
      Object.defineProperty(Navigator.prototype, 'share', {
        value: async ({ files }) => {
          const answer = answers.shift() ?? 'saved';
          const [file] = files;
          window.shared.push({
            answer,
            name: file.name,
            type: file.type,
            text: await file.slice(0, 1000).text(),
          });
          if (answer !== 'saved') throw new DOMException(answer, answer);
        },
      });
    },
    { standalone, share, answers },
  );
  const page = await context.newPage();
  page.downloads = 0;
  page.on('download', () => (page.downloads += 1));
  await page.goto(base);
  return page;
}
const button = (page, label) => page.getByRole('button', { name: label, exact: true });
const shared = (page) => page.evaluate(() => window.shared);
const frames = (page) => page.locator('[data-sink-transfer-download]').count();
const row = (page) => page.locator('[data-sink-phone-transfer]').first();

const openFiles = (page) => button(page, `Files in ${name}`).click();
async function openFile(page, file) {
  await openFiles(page);
  await page.locator('.sink-phone-file-entry', { hasText: file }).click();
}
/** Sink is still there: Back leads out of Transfers to the file again. */
async function stillInSink(page, what) {
  check(`${what}: no browser download`, page.downloads === 0 && (await frames(page)) === 0);
}

async function savesAtOnce() {
  const page = await open();
  await openFile(page, 'AGENTS.md');
  await button(page, 'Download').click();
  await row(page).getByText('Done').waitFor();
  const [file] = await shared(page);
  check(
    'the file itself is shared',
    file.text === '# Hello from the project\n',
    JSON.stringify(file),
  );
  check('with its name', file.name === 'AGENTS.md');
  await stillInSink(page, 'a small file');
  check('nothing left to save', (await button(page, 'Save').count()) === 0);
  await button(page, 'Back').click();
  await button(page, 'Download').waitFor();
  check('Back works after it', true);
  await page.context().close();
}

async function asksForATap() {
  const page = await open({ answers: ['NotAllowedError', 'AbortError', 'saved'] });
  await openFile(page, 'photo.png');
  await button(page, 'Download').click();
  await row(page).getByText('Ready to save').waitFor();
  if (shots) {
    await mkdir(shots, { recursive: true });
    await page.screenshot({ path: `${shots}/ready-to-save.png` });
  }
  await button(page, 'Save').click();
  await page.waitForFunction(() => window.shared.length === 2);
  check('closing the sheet keeps Save', await button(page, 'Save').isVisible());
  await button(page, 'Save').click();
  await button(page, 'Save').waitFor({ state: 'detached' });
  const all = await shared(page);
  check('a picture says it is one', all.length === 3 && all[2].type === 'image/png');
  await stillInSink(page, 'a late file');
  await page.context().close();
}

async function zip() {
  const page = await open();
  await openFiles(page);
  await button(page, 'Download as zip').click();
  await page
    .getByRole('dialog')
    .last()
    .getByRole('button', { name: 'Download', exact: true })
    .click();
  await row(page).getByText('Done').waitFor();
  const [file] = await shared(page);
  check(
    'a folder is shared as a zip',
    file.name.endsWith('.zip') && file.type === 'application/zip',
  );
  check('it is a zip', file.text.startsWith('PK'));
  await stillInSink(page, 'a zip');
  await page.context().close();
}

async function fails() {
  const page = await open();
  await openFile(page, 'AGENTS.md');
  await page.route('**/fs/download?**', (route) =>
    route.fulfill({ status: 404, json: { error: 'That file is gone.' } }),
  );
  await button(page, 'Download').click();
  await row(page).getByText('Failed: That file is gone.').waitFor();
  await page.unroute('**/fs/download?**');
  await button(page, 'Retry').click();
  await row(page).getByText('Done').waitFor();
  check('Retry after a failure shares the file', (await shared(page)).length === 1);
  await stillInSink(page, 'a failed file');
  await page.context().close();
}

async function cancels() {
  const page = await open();
  await openFile(page, 'AGENTS.md');
  await page.route('**/fs/download?**', () => {});
  await button(page, 'Download').click();
  await button(page, 'Cancel').click();
  await button(page, 'Cancel').waitFor({ state: 'detached' });
  await page.waitForTimeout(300);
  check('a canceled download shares nothing', (await shared(page)).length === 0);
  await page.context().close();
}

/** What only iOS's own screen can take is said before Sink goes away, and still possible. */
async function leaves(what, options, prepare, words) {
  const page = await open(options);
  await prepare?.(page);
  await openFile(page, 'AGENTS.md');
  await button(page, 'Download').click();
  await row(page).getByText(words).waitFor();
  check(
    `${what}: says how to come back`,
    await row(page).getByText('swipe from the left edge to come back').isVisible(),
  );
  await stillInSink(page, what);
  if (shots) await page.screenshot({ path: `${shots}/${what.replace(/\W+/g, '-')}.png` });
  const opened = page
    .context()
    .waitForEvent('request', (r) => r.url().includes('/fs/download'))
    .then((r) => ({ url: r.url() }));
  const [file] = await Promise.all([
    page.context().waitForEvent('page'),
    button(page, 'Open file').click(),
  ]);
  const url = new URL((await opened).url);
  check(
    `${what}: Open file opens it in a window of its own`,
    url.pathname.endsWith('/fs/download') && file !== page,
    url.href,
  );
  // Chromium counts the new window's download as this page's own, so only the old way (a hidden frame) is looked for.
  check(`${what}: Sink's own window stays as it is`, (await frames(page)) === 0);
  check(`${what}: Sink still shows Transfers`, await button(page, 'Back').isVisible());
  await page.context().close();
}

async function elsewhere() {
  const page = await open({ standalone: false });
  await openFile(page, 'AGENTS.md');
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    button(page, 'Download').click(),
  ]);
  check('Safari’s tab keeps its own download', file.suggestedFilename() === 'AGENTS.md');
  check('and no share sheet', (await shared(page)).length === 0);
  await page.context().close();
}

/** A Mac's Dock app is `standalone` too, but iOS's file screen doesn't exist there. */
async function macDock() {
  const page = await open({ device: 'Desktop Chrome' });
  await page.getByRole('tab', { name: 'File Explorer', exact: true }).first().click();
  await page.getByText('AGENTS.md', { exact: true }).first().click({ button: 'right' });
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByText('Download', { exact: true }).first().click(),
  ]);
  check('a Mac’s Dock app keeps its own download', file.suggestedFilename() === 'AGENTS.md');
  check('and no share sheet there', (await shared(page)).length === 0);
  await page.context().close();
}

/** A PDF shows inside Sink, so Back is always there. */
async function pdf() {
  const page = await open({ share: false });
  await openFile(page, 'plan.pdf');
  const pages = page.locator('.sink-phone-pdf canvas');
  await page.locator('.sink-phone-pdf canvas[data-drawn]').first().waitFor();
  check('every page has its place', (await pages.count()) === PDF_PAGES);
  const ink = () =>
    pages.first().evaluate((el) => {
      const { data } = el.getContext('2d').getImageData(0, 0, el.width, el.height);
      return data.some((v, i) => i % 4 === 0 && v < 100);
    });
  check('the first page is drawn', await ink());
  check('pages far away take no memory', (await pages.last().evaluate((el) => el.width)) === 0);
  await pages.last().scrollIntoViewIfNeeded();
  await page.locator('.sink-phone-pdf canvas').last().and(page.locator('[data-drawn]')).waitFor();
  check('the last page is drawn once it shows', true);
  await page.waitForFunction(() => document.querySelector('.sink-phone-pdf canvas').width === 0);
  if (shots) await page.screenshot({ path: `${shots}/pdf.png` });
  check(
    'full screen is still possible',
    (await page.getByRole('link', { name: 'Full screen' }).count()) === 1,
  );
  await button(page, 'Back').click();
  await page.locator('.sink-phone-file-entry', { hasText: 'broken.pdf' }).click();
  await page.getByText('Couldn’t preview this file.').waitFor();
  check('a broken PDF says so', true);
  await page.context().close();
}

const big = (page) =>
  page.route('**/fs/tree?**', async (route) => {
    const response = await route.fetch();
    const tree = await response.json();
    for (const entry of tree.entries) entry.size = 300 * 1024 * 1024;
    await route.fulfill({ response, json: tree });
  });

try {
  const parts = {
    savesAtOnce,
    asksForATap,
    zip,
    fails,
    cancels,
    big: () => leaves('a file over 200 MB', {}, big, 'up to 200 MB'),
    http: () => leaves('an http address', { share: false }, null, 'needs an https:// address'),
    elsewhere,
    macDock,
    pdf,
  };
  // One after the other: Transfers shows every download of this server, the newest first.
  const failed = [];
  for (const [part, run] of Object.entries(parts))
    await run().catch((err) => failed.push(`${part}: ${err.message}`));
  assert.deepEqual(failed, []);
  console.log(`home screen save: ${passed} checks passed`);
} finally {
  await browser.close();
}
