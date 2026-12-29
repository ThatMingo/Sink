// A file opens although its Panel was never placed in the layout: code left of the Chat, documents right of it
// (LAYOUT.md "Panels"; owner, 2026-12-27). Also during Edit Layout, and after a reload.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/open-without-place-browser.mjs
// SINK_PROJECT: a folder for the fake Sink to open (default /tmp/fk/projects/demo). SHOTS: a folder for screenshots.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const { createDefaultLayoutState, removePanelFromLayout } = await import(
  pathToFileURL(path.join(here, '../../shared/dist/index.js')).href
);
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const projectDir = process.env.SINK_PROJECT ?? '/tmp/fk/projects/demo';
let checks = 0;
let failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};
const stamp = Date.now();
const code = `open-${stamp}.ts`;
const doc = `open-${stamp}.md`;
fs.mkdirSync(projectDir, { recursive: true });
fs.writeFileSync(path.join(projectDir, code), 'export const opened = 1;\n');
fs.writeFileSync(path.join(projectDir, doc), '# Opened doc\n');

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(8000);
const main = page.locator('[data-sink-main-area]');
const shot = async (name) => {
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, name) });
};
const sections = () =>
  main.locator('[data-section-id]').evaluateAll((all) =>
    all
      .map((el) => ({ id: el.dataset.sectionId, box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && box.height > 0)
      .map(({ id, box }) => ({ id, x: Math.round(box.x), width: Math.round(box.width) }))
      .sort((a, b) => a.x - b.x),
  );
const names = async () => (await sections()).map(({ id }) => id).join(' ');
const bootstrap = async () =>
  (await (await page.request.get(base + '/api/bootstrap')).json()).layout;
let projectId = null;
/** Only the Chat in the main area, and no memory of where the others were. */
const onlyChat = async () => {
  await page.goto('about:blank');
  let layout = createDefaultLayoutState();
  for (const id of ['code-editor', 'preview', 'terminal'])
    layout = removePanelFromLayout(layout, id);
  const saved = await bootstrap();
  await page.request.put(base + '/api/layout', {
    data: {
      layout: { ...layout, lastPlace: {}, activeProjectId: projectId, activeSessionId: null },
      baseRevision: saved.revision,
      saveId: `open${Date.now()}`,
    },
  });
  await page.goto(base);
  await main.waitFor();
  await page.locator('[aria-label="File Explorer"]').first().click();
};
const openFile = async (name) => {
  await page.getByText(name, { exact: true }).first().dblclick();
  await page.waitForTimeout(900);
};
try {
  await page.goto(base);
  const login = page.locator('#sink-login-username');
  await login.or(main).first().waitFor();
  if (await login.isVisible()) {
    await login.fill('admin');
    await page
      .locator('input[type=password]')
      .fill(process.env.SINK_PASSWORD ?? 'test-pass-secret-123');
    await page.locator('button[type=submit]').click();
  }
  await main.waitFor();
  const added = await (
    await page.request.post(base + '/api/projects', { data: { path: projectDir } })
  ).json();
  projectId = added.project?.id;
  await page.request.patch(base + '/api/settings', {
    data: {
      modules: { enabled: { preview: true, 'code-editor': true, 'file-explorer': true } },
    },
  });

  await onlyChat();
  check('starts with only the Chat', (await names()) === 'sec-tile-chat', await names());
  await openFile(code);
  check(
    'code shows in the Code Editor',
    await page.locator('.cm-content').filter({ hasText: 'opened = 1' }).isVisible(),
  );
  check('left of the Chat', (await names()) === 'sec-tile-code-editor sec-tile-chat');
  await openFile(doc);
  check('the document shows', await page.getByRole('heading', { name: 'Opened doc' }).isVisible());
  const three = await sections();
  check(
    'right of the Chat',
    three.map(({ id }) => id).join(' ') === 'sec-tile-code-editor sec-tile-chat sec-tile-preview',
  );
  check(
    'each has room to work',
    three.every(({ width }) => width > 232),
    JSON.stringify(three),
  );
  check('no message to place a Panel', (await page.getByText(/with Add Panel/).count()) === 0);
  await shot('opened.png');

  // Hidden and opened again: the same place and size. The same after a reload.
  const view = (name) => page.getByRole('tab', { name, exact: true }).first();
  await view('Preview').click();
  await page.waitForTimeout(400);
  check('hidden from View', !(await names()).includes('preview'));
  await openFile(doc);
  check('same place and size', JSON.stringify(await sections()) === JSON.stringify(three));
  await page.waitForTimeout(800);
  await page.reload();
  await main.waitFor();
  await page.waitForTimeout(800);
  check('same after a reload', JSON.stringify(await sections()) === JSON.stringify(three));

  // Opened during Edit Layout: Save keeps it and doesn't call it a clash; so does Exit.
  for (const end of ['Save', 'Exit']) {
    await onlyChat();
    await page.getByRole('button', { name: 'Edit Layout' }).first().click();
    await openFile(code);
    check(`${end}: opens during Edit Layout`, (await names()).includes('sec-tile-code-editor'));
    await page.getByRole('button', { name: end, exact: true }).first().click();
    await page.waitForTimeout(1500);
    check(
      `${end}: Edit Layout ended`,
      (await page.getByRole('button', { name: 'Add Panel' }).count()) === 0,
    );
    check(
      `${end}: the Code Editor stays`,
      (await names()) === 'sec-tile-code-editor sec-tile-chat',
      await names(),
    );
  }
} catch (error) {
  failed += 1;
  console.log('FAIL', error);
  await shot('failed.png');
} finally {
  await page.request.post(base + '/api/layout/reset', { data: {} }).catch(() => {});
  if (projectId) await page.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  await browser.close();
  fs.rmSync(path.join(projectDir, code), { force: true });
  fs.rmSync(path.join(projectDir, doc), { force: true });
}
console.log(`${checks - failed}/${checks} checks passed`);
process.exit(failed ? 1 : 0);
