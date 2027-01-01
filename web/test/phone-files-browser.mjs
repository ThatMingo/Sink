// Run against an isolated server/test/fake-server.ts with WebKit available.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const { devices, webkit } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3375';
const screenshots = process.env.SINK_SCREENSHOTS ?? 'output/playwright/phone-files';
const fixtures = await mkdtemp(path.join(tmpdir(), 'sink-phone-files-'));
const browser = await webkit.launch();
const button = (parent, name) => parent.getByRole('button', { name, exact: true });
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const chunk = 8 * 1024 * 1024;

async function request(context, url, method = 'GET', data) {
  const response = await context.request.fetch(base + '/api' + url, { method, data });
  assert.ok(response.ok(), await response.text());
  return response.json();
}

async function pick(page, control, files) {
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), control.click()]);
  await picker.setFiles(files);
}

async function download(page, control, expectedName) {
  const [file] = await Promise.all([page.waitForEvent('download'), control.click()]);
  assert.equal(file.suggestedFilename(), expectedName);
  assert.equal(await file.failure(), null);
  return file.path();
}

try {
  await mkdir(screenshots, { recursive: true });
  const context = await browser.newContext({ ...devices['iPhone 15'], acceptDownloads: true });
  await request(context, '/auth/login', 'POST', {
    username: 'admin',
    password: 'test-pass-secret-123',
  });
  const storageState = await context.storageState();
  const { project } = await request(context, '/projects', 'POST', {
    mode: 'new',
    name: 'Release project',
  });
  const folder = path.join(project.path, 'Builds');
  await mkdir(folder);
  await mkdir(path.join(folder, 'node_modules'));
  await writeFile(path.join(folder, 'node_modules', 'skip.txt'), 'Leave this out');
  const notes = 'Release notes for the phone.\n';
  const picture = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0yQAAAAASUVORK5CYII=',
    'base64',
  );
  const photo = path.join(fixtures, 'Screenshot.png');
  const small = path.join(fixtures, 'Build notes.txt');
  await writeFile(path.join(project.path, 'Release notes.txt'), notes);
  await writeFile(photo, picture);
  await writeFile(small, notes);

  const page = await context.newPage();
  const screen = page.locator('.sink-phone-files');
  const row = (name) =>
    screen
      .locator('[data-sink-phone-transfer]')
      .filter({ has: page.getByText(name, { exact: true }) });
  await page.goto(base);
  await button(page, 'Files in Release project').click();
  await button(screen, 'Builds').click();
  await button(screen, 'Upload').waitFor();
  await pick(page, button(screen, 'Upload'), [photo, small]);
  await row('2 files').waitFor();
  await row('2 files').and(screen.locator('[data-state=done]')).waitFor();
  assert.deepEqual(await readFile(path.join(folder, 'Screenshot.png')), picture);
  assert.equal(await readFile(path.join(folder, 'Build notes.txt'), 'utf8'), notes);

  await button(screen, 'Back').click();
  await screen.getByRole('button', { name: /^Screenshot\.png/ }).click();
  await screen.getByRole('img', { name: 'Screenshot.png' }).waitFor();
  await page.waitForFunction(
    () => document.querySelector('.sink-phone-file-image')?.naturalWidth > 0,
  );
  assert.deepEqual(
    await readFile(await download(page, button(screen, 'Download'), 'Screenshot.png')),
    picture,
  );
  await row('Screenshot.png').and(screen.locator('[data-state=done]')).waitFor();
  await button(screen, 'Back').click();
  await button(screen, 'Back').click();

  // An SVG opens as its picture; the button switches to its code and back (owner, 2026-12-09).
  const drawing =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><path d="M0 0h40v20z"/></svg>';
  await writeFile(path.join(folder, 'Logo.svg'), drawing);
  await writeFile(path.join(folder, 'Broken.svg'), '<svg');
  await button(screen, 'Back').click();
  await button(screen, 'Builds').click();
  await screen.getByRole('button', { name: /^Logo\.svg/ }).click();
  await screen.getByRole('img', { name: 'Logo.svg' }).waitFor();
  await page.waitForFunction(
    () => document.querySelector('.sink-phone-file-image')?.naturalWidth > 0,
  );
  assert.ok((await screen.getByRole('img', { name: 'Logo.svg' }).boundingBox()).width > 100);
  await page.screenshot({ path: path.join(screenshots, 'svg-picture.png') });
  await button(screen, 'Show code').click();
  await screen.getByText(drawing).waitFor();
  assert.equal(await screen.getByRole('img', { name: 'Logo.svg' }).count(), 0);
  await page.screenshot({ path: path.join(screenshots, 'svg-code.png') });
  await button(screen, 'Show picture').click();
  await screen.getByRole('img', { name: 'Logo.svg' }).waitFor();
  await button(screen, 'Back').click();
  await screen.getByRole('button', { name: /^Broken\.svg/ }).click();
  await screen.getByText('<svg', { exact: true }).waitFor();
  await button(screen, 'Back').click();

  await button(screen, 'Download as zip').click();
  const zip = page.getByRole('dialog', { name: 'Download “Builds” as zip' });
  assert.equal(await zip.getByRole('checkbox').count(), 11);
  const zipped = await download(page, button(zip, 'Download'), 'Builds.zip');
  const zipPaths = execFileSync('unzip', ['-Z1', zipped], { encoding: 'utf8' }).trim().split('\n');
  assert.ok(zipPaths.some((name) => name.endsWith('Screenshot.png')));
  assert.ok(zipPaths.some((name) => name.endsWith('Build notes.txt')));
  assert.ok(!zipPaths.some((name) => name.includes('node_modules')));
  await row('Builds.zip').and(screen.locator('[data-state=done]')).waitFor();

  // A canceled small upload can be retried from the same row.
  const retryFile = path.join(fixtures, 'Can retry.txt');
  await writeFile(retryFile, 'Try again');
  await button(screen, 'Back').click();
  let holdUpload;
  const holdingUpload = new Promise((resolve) => {
    holdUpload = resolve;
  });
  await page.route('**/api/projects/*/fs/upload', (route) => holdUpload(route), { times: 1 });
  await screen.getByLabel('Choose photos or files').setInputFiles(retryFile);
  const heldUpload = await holdingUpload;
  const retryRow = row('Can retry.txt');
  await button(retryRow, 'Cancel').click();
  await heldUpload.abort().catch(() => {});
  assert.equal(await retryRow.getAttribute('data-state'), 'canceled');
  await button(retryRow, 'Retry').click();
  await retryRow.and(screen.locator('[data-state=done]')).waitFor();
  assert.equal(await readFile(path.join(folder, 'Can retry.txt'), 'utf8'), 'Try again');

  // Let one tus piece reach Sink and hold the next request while reloading.
  const big = path.join(fixtures, 'Phone test build.bin');
  const bytes = Buffer.alloc(40 * 1024 * 1024 + 19, 0x37);
  await writeFile(big, bytes);
  await button(screen, 'Back').click();
  let holdChunk;
  const holdingChunk = new Promise((resolve) => {
    holdChunk = resolve;
  });
  const intercept = (route) => {
    if (
      route.request().method() === 'PATCH' &&
      Number(route.request().headers()['upload-offset']) === chunk
    ) {
      holdChunk(route);
    } else {
      return route.continue();
    }
  };
  await page.route('**/api/uploads/**', intercept);
  await screen.getByLabel('Choose photos or files').setInputFiles(big);
  const pendingChunk = await holdingChunk;
  const bigRow = row('Phone test build.bin');
  const transferId = await bigRow.getAttribute('data-sink-phone-transfer');
  assert.ok(Number(await bigRow.getByRole('progressbar').getAttribute('value')) > 0);
  assert.ok(!(await readdir(folder)).includes(path.basename(big)));
  page.on('dialog', (dialog) => void dialog.accept());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await pendingChunk.abort().catch(() => {});
  await page.unroute('**/api/uploads/**', intercept);

  await button(page, 'Transfers').click();
  await bigRow.getByText(/Paused by a reload.*8\.0 MB/).waitFor();
  await pick(page, button(bigRow, 'Resume'), small);
  await screen
    .getByRole('alert')
    .getByText('Choose the same files you selected before the reload.')
    .waitFor();
  const startingOffsets = [];
  page.on('request', (req) => {
    if (req.method() === 'PATCH' && req.url().includes('/api/uploads/')) {
      startingOffsets.push(Number(req.headers()['upload-offset']));
    }
  });
  await pick(page, button(bigRow, 'Resume'), big);
  await bigRow.and(screen.locator('[data-state=done]')).waitFor();
  assert.equal(await bigRow.getAttribute('data-sink-phone-transfer'), transferId);
  assert.deepEqual(startingOffsets, [chunk, 2 * chunk, 3 * chunk, 4 * chunk, 5 * chunk]);
  assert.equal(sha(await readFile(path.join(folder, path.basename(big)))), sha(bytes));
  assert.deepEqual(
    (await readdir(folder)).filter((name) => name.startsWith('Phone test build')),
    [path.basename(big)],
  );
  console.log('40 MB upload resumed at 8 MB in the same row and the saved bytes match.');

  await button(screen, 'Back').click();
  const { session } = await request(context, '/sessions', 'POST', {
    projectId: project.id,
    harnessId: 'pi',
    text: 'Review the phone file link',
  });
  const projectToggle = button(page, project.name);
  if ((await projectToggle.getAttribute('aria-expanded')) === 'false') await projectToggle.click();
  await page
    .locator('.sink-phone-tree-session')
    .getByText('Review the phone file link', { exact: true })
    .click();
  const chat = page.locator('.sink-phone-chat');
  await button(chat, 'Release notes').click();
  await screen.locator('pre').getByText(notes.trim()).waitFor();
  await button(screen, 'Back').click();
  assert.equal(await chat.locator('img[src*="example.test"]').count(), 0);
  const step = chat.locator('.sink-phone-step-file').filter({ hasText: 'Release notes.txt' });
  if (!(await step.isVisible())) await chat.getByRole('button', { name: /Read 1 file/i }).click();
  await step.click();
  await screen.locator('pre').getByText(notes.trim()).waitFor();
  await button(screen, 'Back').click();
  assert.equal((await request(context, '/sessions/' + session.id)).session.id, session.id);

  for (const model of ['iPhone SE', 'iPhone 15', 'iPhone 15 Pro Max']) {
    for (const orientation of ['portrait', 'landscape']) {
      for (const colorScheme of ['light', 'dark']) {
        const profile = model + (orientation === 'landscape' ? ' landscape' : '');
        const name = `${model.toLowerCase().replaceAll(' ', '-')}-${orientation}-${colorScheme}`;
        const phone = await browser.newContext({ ...devices[profile], colorScheme, storageState });
        try {
          const view = await phone.newPage();
          const overlay = view.locator('.sink-phone-files');
          await view.goto(base);
          assert.equal(
            await view.locator('.sink-phone-page').getAttribute('data-theme'),
            colorScheme,
          );
          await button(view, 'Files in Release project').click();
          await button(overlay, 'Builds').click();
          await overlay.getByText('Phone test build.bin', { exact: true }).waitFor();
          await view.screenshot({ path: `${screenshots}/${name}-files.png`, scale: 'css' });
          await button(overlay, 'Transfers').click();
          await overlay.getByText('Builds.zip', { exact: true }).waitFor();
          const dimensions = await overlay.evaluate((el) => ({
            width: el.scrollWidth,
            viewport: innerWidth,
            height: el.clientHeight,
          }));
          assert.ok(
            dimensions.width <= dimensions.viewport &&
              dimensions.height <= devices[profile].viewport.height,
            JSON.stringify(dimensions),
          );
          await view.screenshot({ path: `${screenshots}/${name}-transfers.png`, scale: 'css' });
          console.log(`${profile}, ${colorScheme}: project files and Transfers passed`);
        } finally {
          await phone.close();
        }
      }
    }
  }
} finally {
  await browser.close();
  await rm(fixtures, { recursive: true, force: true });
}
