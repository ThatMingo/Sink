// Files Panel (SINK-WEB.md "Files Panel"): opens from its View entry in a hidden Floating; places;
// Icons / List / Columns; thumbnails (images, PDF); Sink's private files never shown; links into the other
// root open there; New Folder, Rename (asks outside a project), Delete (asks, with the full path), Upload,
// drag-move onto a folder, Quick Look, search below, Download as zip in Transfers; place and view kept on reload.
// Run against an isolated fake Sink whose data folder is <dir>/data (Storage is <dir>):
//   SINK_URL=http://127.0.0.1:3091 SINK_STORAGE_DIR=/tmp/fk node web/test/files-panel-browser.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const storage = process.env.SINK_STORAGE_DIR ?? '/tmp/fk';
const shots = process.env.SHOTS_DIR ?? '/tmp/files-panel-shots';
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

// Sample files: a project folder with images, a PDF and text; a home with a sign-in folder and a link to Projects.
const projectsDir = path.join(storage, 'projects');
const proj = fs.mkdtempSync(path.join(projectsDir, 'filescheck-'));
const projName = path.basename(proj);
const media = path.join(proj, 'media');
fs.mkdirSync(path.join(media, 'nested'), { recursive: true });
const png = (w, h, rgb) => {
  const raw = Buffer.concat(
    Array.from({ length: h }, () =>
      Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3).map((_, i) => rgb[i % 3])]),
    ),
  );
  const chunk = (t, d) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(d.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(t), d])) >>> 0);
    return Buffer.concat([len, Buffer.from(t), d, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
};
fs.writeFileSync(path.join(media, 'red.png'), png(120, 80, [220, 60, 60]));
fs.writeFileSync(path.join(media, 'notes.md'), '# Notes\n\nHello from the Files Panel.\n');
fs.writeFileSync(
  path.join(media, 'doc.pdf'),
  `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 400]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 60>>stream
BT /F1 36 Tf 40 300 Td (Hello PDF) Tj ET 0 0 1 rg 40 60 200 150 re f
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>
%%EOF`,
);
fs.writeFileSync(path.join(media, 'nested', 'deep-target.txt'), 'deep');
const home = path.join(storage, 'home');
const homeExisted = fs.existsSync(home);
fs.mkdirSync(path.join(home, '.ssh'), { recursive: true });
fs.writeFileSync(path.join(home, '.ssh', 'id_test'), 'secret');
const scratch = fs.mkdtempSync(path.join(home, 'scratch-'));
const scratchName = path.basename(scratch);
fs.writeFileSync(path.join(scratch, 'a.txt'), 'A');
const linkPath = path.join(home, 'projects-link-test');
if (!fs.existsSync(linkPath)) fs.symlinkSync(projectsDir, linkPath);

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  acceptDownloads: true,
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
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
  await page.evaluate(() => {
    localStorage.removeItem('sink-files-loc');
    localStorage.removeItem('sink-files-prefs');
  });
  await page.reload();
  await main.waitFor();
  await page.waitForTimeout(800);

  const panel = page.locator('[data-sink-files-panel]');
  const item = (p) => page.locator(`[data-sink-files-item="${p}"]`).first();
  const viewEntry = page.locator('[data-container-id="topBar"] [aria-label="Files"]').first();

  // 1. Hidden by default; its View entry shows and hides it.
  check('Files is not shown at first', (await panel.count()) === 0);
  check('the View Panel has a Files entry', await viewEntry.isVisible());
  await viewEntry.click();
  await panel.waitFor();
  check('clicking the entry shows the Files Floating', await panel.isVisible());
  const placeIds = await page
    .locator('[data-sink-files-place]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-sink-files-place')));
  check(
    'places list Projects, Storage and Home',
    placeIds.includes('projects') && placeIds.includes('storage') && placeIds.includes('home'),
    placeIds.join(','),
  );

  // 2. Navigate into the project; Icons view with thumbnails.
  await item(projName).waitFor();
  await item(projName).dblclick();
  await item(`${projName}/media`).dblclick();
  await item(`${projName}/media/red.png`).waitFor();
  await page
    .waitForFunction(
      () => document.querySelector('[data-sink-files-thumb="pdf"][data-loaded="pdf"]'),
      null,
      { timeout: 15000 },
    )
    .catch(() => {});
  check(
    'an image shows as a picture',
    (await item(`${projName}/media/red.png`).locator('img').count()) === 1,
  );
  check(
    'a PDF shows its first page',
    (await page.locator('[data-sink-files-thumb="pdf"][data-loaded="pdf"]').count()) === 1,
  );
  const crumbs = await page.locator('[data-sink-files-crumb]').allInnerTexts();
  check(
    'the path shows Projects > project > media',
    crumbs.join('>') === `Projects>${projName}>media`,
    crumbs.join('>'),
  );
  await page.screenshot({ path: `${shots}/1-icons.png` });

  // 3. List view, sorting by size.
  await panel.locator('[aria-label="List"]').click();
  await page.locator('[data-sink-files-sort="size"]').click();
  const order = await page
    .locator('[data-sink-files-content="list"] [data-sink-files-item]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-sink-files-item').split('/').pop()));
  check(
    'List sorts by size, folders first, biggest first',
    order[0] === 'nested' && order[1] === 'doc.pdf',
    order.join(','),
  );
  await page.screenshot({ path: `${shots}/2-list.png` });

  // 4. Columns view, a chosen file previews in its own column.
  await panel.locator('[aria-label="Columns"]').click();
  await item(`${projName}/media/notes.md`).click();
  check(
    'Columns shows one column per level',
    (await page.locator('[data-sink-files-column]').count()) === 3,
  );
  check(
    'a chosen file previews in the last column',
    await page.locator('[data-sink-files-preview]').isVisible(),
  );
  await page.screenshot({ path: `${shots}/3-columns.png` });

  // 5. Quick Look (Space) shows a text file.
  await page.keyboard.press(' ');
  await page.locator('[data-sink-files-quicklook]').waitFor();
  check(
    'Quick Look shows the text',
    (await page.locator('[data-sink-files-quicklook] pre').innerText()).includes(
      'Hello from the Files Panel',
    ),
  );
  await page.screenshot({ path: `${shots}/4-quicklook.png` });
  await page.keyboard.press('Escape');
  check('Esc closes Quick Look', (await page.locator('[data-sink-files-quicklook]').count()) === 0);
  // 5b. Quick Look shows a PDF in the browser's own viewer, though the file comes in a sealed box (audit finding 16).
  await item(`${projName}/media/doc.pdf`).click();
  await page.keyboard.press(' ');
  await page.locator('[data-sink-files-quicklook] iframe').waitFor();
  // Chrome draws a PDF with its own viewer, which shows up as one more frame.
  const pdfViewer = () =>
    page
      .frames()
      .some((f) => f.url().startsWith('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/'));
  let pdfShown = false;
  for (let i = 0; i < 30 && !pdfShown; i += 1) {
    await page.waitForTimeout(200);
    pdfShown = pdfViewer();
  }
  check(
    'Quick Look shows a PDF in the viewer',
    pdfShown,
    page
      .frames()
      .map((f) => f.url())
      .join(' '),
  );
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${shots}/4b-quicklook-pdf.png` });
  await page.keyboard.press('Escape');

  // 6. Search finds a file in folders below.
  await panel.locator('[aria-label="Icons"]').click();
  await panel.locator('input[placeholder="Search"]').fill('deep-target');
  await page
    .locator('[data-sink-files-found]')
    .waitFor({ timeout: 5000 })
    .catch(() => {});
  check(
    'search finds a file in a folder below',
    (await page
      .locator(
        `[data-sink-files-found] [data-sink-files-item="${projName}/media/nested/deep-target.txt"]`,
      )
      .count()) === 1,
  );
  await panel.locator('input[placeholder="Search"]').fill('');

  // 7. Storage: Sink's data folder and sign-in folders never show, even with hidden files on.
  await page.locator('[data-sink-files-place="storage"]').click();
  await page.locator('[data-sink-files-more]').click();
  await page.getByRole('menuitemcheckbox', { name: 'Hidden Files' }).click();
  await page.keyboard.press('Escape');
  await item('home').waitFor();
  check('Storage does not show Sink’s data folder', (await item('data').count()) === 0);
  await item('home').dblclick();
  await item(`home/${scratchName}`).waitFor();
  check(
    'Home does not show .ssh, even with hidden files shown',
    (await item('home/.ssh').count()) === 0,
  );
  await page.screenshot({ path: `${shots}/5-home.png` });

  // 8. A link into Projects opens there.
  await item('home/projects-link-test').dblclick();
  await page.waitForTimeout(500);
  const crumbs2 = await page.locator('[data-sink-files-crumb]').allInnerTexts();
  check(
    'a link to the projects folder opens Projects',
    crumbs2.join('>') === 'Projects',
    crumbs2.join('>'),
  );
  await page.locator('[data-sink-files-back]').click();
  await item(`home/${scratchName}`).waitFor();
  check(
    'Back returns to Home',
    (await page.locator('[data-sink-files-crumb]').allInnerTexts()).join('>') === 'Storage>home',
  );

  // 9. New Folder, then Rename (outside a project, so it asks and names the full path), drag-move, Delete.
  await item(`home/${scratchName}`).dblclick();
  await item(`home/${scratchName}/a.txt`).waitFor();
  await page.locator('[data-sink-files-new-folder]').click();
  // The name field has the focus, with "untitled folder" in it.
  await page.waitForTimeout(200);
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('made-here');
  await page.keyboard.press('Enter');
  await item(`home/${scratchName}/made-here`)
    .waitFor({ timeout: 5000 })
    .catch(() => {});
  check('New Folder makes the folder', fs.existsSync(path.join(scratch, 'made-here')));

  await item(`home/${scratchName}/a.txt`).click();
  await page.keyboard.press('F2');
  await page.locator('[data-sink-files-rename]').fill('b.txt');
  await page.keyboard.press('Enter');
  await page
    .locator('[data-sink-files-confirm]')
    .waitFor({ timeout: 3000 })
    .catch(() => {});
  const renameAsk =
    (await page
      .locator('[data-sink-files-confirm]')
      .innerText()
      .catch(() => '')) ?? '';
  check(
    'Rename outside a project asks first with the full path',
    renameAsk.includes(path.join(scratch, 'a.txt')) &&
      renameAsk.includes(path.join(scratch, 'b.txt')),
    renameAsk,
  );
  await page.getByRole('button', { name: 'Rename' }).click();
  await item(`home/${scratchName}/b.txt`)
    .waitFor({ timeout: 5000 })
    .catch(() => {});
  check(
    'Rename renames',
    fs.existsSync(path.join(scratch, 'b.txt')) && !fs.existsSync(path.join(scratch, 'a.txt')),
  );

  await item(`home/${scratchName}/b.txt`).dragTo(item(`home/${scratchName}/made-here`));
  await page
    .locator('[data-sink-files-confirm]')
    .waitFor({ timeout: 3000 })
    .catch(() => {});
  const moveAsk = await page
    .locator('[data-sink-files-confirm]')
    .innerText()
    .catch(() => '');
  check(
    'Moving outside a project asks first',
    moveAsk.includes(path.join(scratch, 'made-here')),
    moveAsk,
  );
  await page.getByRole('button', { name: 'Move' }).click();
  await page.waitForTimeout(800);
  check(
    'dragging onto a folder moves into it',
    fs.existsSync(path.join(scratch, 'made-here', 'b.txt')),
  );

  await item(`home/${scratchName}/made-here`).click();
  await page.keyboard.press('Delete');
  await page
    .locator('[data-sink-files-confirm]')
    .waitFor({ timeout: 3000 })
    .catch(() => {});
  const delAsk = await page
    .locator('[data-sink-files-confirm]')
    .innerText()
    .catch(() => '');
  check('Delete asks with the full path', delAsk.includes(path.join(scratch, 'made-here')), delAsk);
  await page.screenshot({ path: `${shots}/6-delete-asks.png` });
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.waitForTimeout(800);
  check('Delete deletes', !fs.existsSync(path.join(scratch, 'made-here')));

  // 10. Upload from the picker lands here and shows in Transfers.
  await page.locator('[data-sink-files-upload]').click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Upload Files…' }).click();
  await (
    await chooser
  ).setFiles([{ name: 'up.txt', mimeType: 'text/plain', buffer: Buffer.from('uploaded') }]);
  await item(`home/${scratchName}/up.txt`)
    .waitFor({ timeout: 10000 })
    .catch(() => {});
  check(
    'Upload lands in the open folder',
    fs.existsSync(path.join(scratch, 'up.txt')) &&
      fs.readFileSync(path.join(scratch, 'up.txt'), 'utf8') === 'uploaded',
  );

  // 11. Download as zip shows in Transfers.
  await page.locator('[data-sink-files-download]').click();
  await page
    .getByRole('button', { name: /Download/ })
    .last()
    .click();
  await page.waitForTimeout(1500);
  const transfers = await page.request.get(base + '/api/transfers');
  const list = (await transfers.json()).transfers;
  check(
    'Download This Folder as Zip runs in Transfers',
    list.some((t) => t.name === `${scratchName}.zip` && t.zip),
    JSON.stringify(list.map((t) => t.name)),
  );

  // 12. Place and view kept through a reload; the Floating stays shown.
  await panel.locator('[aria-label="List"]').click();
  await page.waitForTimeout(1200);
  await page.reload();
  await main.waitFor();
  await page.waitForTimeout(1200);
  const shownAfter = await panel.isVisible().catch(() => false);
  if (!shownAfter) await viewEntry.click();
  await panel.waitFor();
  check(
    'the folder is kept through a reload',
    (await page.locator('[data-sink-files-crumb]').allInnerTexts()).join('>') ===
      `Storage>home>${scratchName}`,
  );
  check(
    'the view is kept through a reload',
    (await page.locator('[data-sink-files-content="list"]').count()) === 1,
  );
  await viewEntry.click();
  await page.waitForTimeout(400);
  check('clicking the View entry again hides Files', (await panel.count()) === 0);
  check('no page errors', errors.length === 0, errors.join(' | '));
} finally {
  try {
    await page.request.delete(base + '/api/transfers');
    await page.request.post(base + '/api/layout/reset', { data: {} });
    await page.evaluate(() => {
      localStorage.removeItem('sink-files-loc');
      localStorage.removeItem('sink-files-prefs');
    });
  } catch {
    /* ignore */
  }
  await browser.close();
  fs.rmSync(proj, { recursive: true, force: true });
  fs.rmSync(scratch, { recursive: true, force: true });
  fs.rmSync(linkPath, { force: true });
  fs.rmSync(path.join(home, '.ssh'), { recursive: true, force: true });
  if (!homeExisted) fs.rmSync(home, { recursive: true, force: true });
}
console.log(`Files Panel: ${checks} checks, ${failed} failed`);
if (failed) process.exitCode = 1;
