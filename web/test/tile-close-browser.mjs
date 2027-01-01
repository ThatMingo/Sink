// The x of a Tile hides it, the same as its View entry, and it comes back in the same place and size. The x of a
// Floating does the same (LAYOUT.md "Tiles", "Floatings"; owner, 2026-12-27).
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/tile-close-browser.mjs
// SINK_PROJECT: a folder for the fake Sink to open (default /tmp/fk/projects/demo). SHOTS: a folder for screenshots.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const {
  ACTIVE_PANEL_IDS,
  DEFAULT_MODULE_ENABLED,
  PANEL_REGISTRY,
  createDefaultLayoutState,
  dropPanelOnTile,
  removePanelFromLayout,
  showPanelInFloating,
  toggleTileVisible,
} = await import(pathToFileURL(path.join(here, '../../shared/dist/index.js')).href);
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
const code = `close-${stamp}.ts`;
const doc = `close-${stamp}.md`;
fs.mkdirSync(projectDir, { recursive: true });
fs.writeFileSync(path.join(projectDir, code), 'export const kept = 1;\n');
fs.writeFileSync(path.join(projectDir, doc), '# Shown doc\n');

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: process.env.SHOTS ? 2 : 1,
});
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
      .map(({ id, box }) => [id, box.x, box.y, box.width, box.height].map(String).join(' ')),
  );
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const bootstrap = async () =>
  (await (await page.request.get(base + '/api/bootstrap')).json()).layout;
let projectId = null;
const use = async (layout, blank = false) => {
  await page.goto('about:blank');
  const saved = await bootstrap();
  await page.request.put(base + '/api/layout', {
    data: {
      layout: {
        ...layout,
        activeProjectId: projectId,
        expandedProjectIds: [projectId],
        activeSessionId: blank ? null : (saved.activeSessionId ?? null),
      },
      baseRevision: saved.revision,
      saveId: `close${Date.now()}`,
    },
  });
  await page.goto(base);
  await main.waitFor();
  await page.waitForTimeout(600);
};
const closeButton = (label) => main.getByRole('button', { name: `Close ${label}`, exact: true });
const view = (name) =>
  page.locator('[role=tablist][aria-label^="Visible"]').getByRole('tab', { name, exact: true });
/** Nothing else is under the x, and the x covers no other button. */
const free = (button) =>
  button.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    const tile = el.closest('[data-section-id]');
    const covered = [...tile.querySelectorAll('button, input, [role=tab]')]
      .filter((o) => o !== el && !el.contains(o))
      .filter((o) => {
        const q = o.getBoundingClientRect();
        return (
          q.width > 0 &&
          q.left < r.right - 0.5 &&
          q.right > r.left + 0.5 &&
          q.top < r.bottom - 0.5 &&
          q.bottom > r.top + 0.5
        );
      })
      .map((o) => o.ariaLabel || o.textContent);
    return el.contains(hit) ? covered.join(', ') : 'the x itself is covered';
  });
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
      modules: {
        enabled: Object.fromEntries(Object.keys(DEFAULT_MODULE_ENABLED).map((id) => [id, true])),
      },
    },
  });
  await use(createDefaultLayoutState(), true);
  await page.locator('textarea').first().fill('hello');
  await page.keyboard.press('Enter');
  await page.getByText('Fake answer to: hello').first().waitFor();

  // 1. Every Panel in a Tile of its own, except the ones that are only a button.
  for (const id of ACTIVE_PANEL_IDS) {
    const meta = PANEL_REGISTRY[id];
    if (meta.iconOnly || meta.inlineEditControls || id === 'view') continue;
    let layout = createDefaultLayoutState();
    if (id !== 'chat')
      layout = dropPanelOnTile(removePanelFromLayout(layout, id), id, 'tile-chat', 'right');
    await use(layout);
    const before = await sections();
    const x = closeButton(meta.label);
    check(`${id}: has an x`, (await x.count()) === 1);
    if ((await x.count()) !== 1) continue;
    const covers = await free(x);
    check(`${id}: the x has its own room`, covers === '', covers);
    await x.click();
    await page.waitForTimeout(250);
    check(
      `${id}: the x hides it`,
      (await sections()).length === before.length - 1 && (await x.count()) === 0,
    );
    check(
      `${id}: View says hidden`,
      (await view(meta.label).getAttribute('aria-selected')) === 'false',
    );
    await view(meta.label).click();
    await page.waitForTimeout(250);
    check(`${id}: back in the same place and size`, same(await sections(), before));
  }

  // 2. A Tile with tabs: the x closes the whole Tile, and covers no tab.
  await use(dropPanelOnTile(createDefaultLayoutState(), 'plan', 'tile-chat', 'center'));
  const tabbed = await sections();
  check('tabs: the x has its own room', (await free(closeButton('Chat, Plan'))) === '');
  await closeButton('Chat, Plan').click();
  await page.waitForTimeout(400);
  check('tabs: the whole Tile is hidden, also the last one', (await sections()).length === 0);
  await page.waitForTimeout(800);
  await page.reload();
  await main.waitFor();
  await page.waitForTimeout(500);
  check('hidden after a reload', (await sections()).length === 0);
  await page.locator('[aria-label^="Project"]').first().click();
  await page
    .locator('[data-section-id="sec-sidebar-projects"]')
    .getByText('hello', { exact: true })
    .first()
    .click();
  await page.waitForTimeout(500);
  check('picking a session brings the Chat back', same(await sections(), tabbed));

  // 3. Unsaved code and a running shell survive. The buttons that really close something look different.
  await use(createDefaultLayoutState());
  await page.locator('[aria-label="File Explorer"]').first().click();
  await page.getByText(code, { exact: true }).first().dblclick();
  await main.locator('.cm-content').click();
  await page.keyboard.type('// unsaved');
  await closeButton('Code Editor').click();
  await main.locator('.cm-content').waitFor({ state: 'detached' });
  await view('Code Editor').click();
  await main.locator('.cm-content').waitFor();
  check(
    'unsaved code is still there',
    (await main.locator('.cm-content').innerText()).includes('// unsaved'),
  );
  await view('Terminal').click();
  await page.getByRole('button', { name: 'New shell' }).first().click();
  await main.locator('.xterm').click();
  await page.keyboard.type('sleep 1; echo still-$((40+2))');
  await page.keyboard.press('Enter');
  check('Terminal: the x covers nothing', (await free(closeButton('Terminal'))) === '');
  await closeButton('Terminal').click();
  await page.waitForTimeout(1800);
  await view('Terminal').click();
  await page.waitForTimeout(900);
  check('the shell kept running', (await main.locator('.xterm').innerText()).includes('still-42'));
  await page.getByText(doc, { exact: true }).first().dblclick();
  await page.getByRole('heading', { name: 'Shown doc' }).waitFor();
  check('Preview: the x covers nothing', (await free(closeButton('Preview'))) === '');
  const name = await main.getByTitle(doc).boundingBox();
  const closeDoc = await main.getByRole('button', { name: 'Close document' }).boundingBox();
  check('Close document sits right after the name', closeDoc.x - (name.x + name.width) < 14);
  await shot('tiles.png');
  await main.getByRole('button', { name: 'Close document' }).click();
  check('Close document leaves Preview open', await closeButton('Preview').isVisible());

  // 4. No x in Edit Layout mode: the options button has its place.
  await page.getByRole('button', { name: 'Edit Layout' }).first().click();
  await page.getByRole('button', { name: 'Add Panel' }).first().waitFor();
  check('no x in Edit Layout mode', (await closeButton('Chat').count()) === 0);
  await page.getByRole('button', { name: 'Exit', exact: true }).first().click();
  await closeButton('Chat').waitFor();

  // 5. A Floating's x hides it too, and what opens in it brings it back.
  let floated = showPanelInFloating(createDefaultLayoutState(), 'code-editor', 'new', {
    width: 1440,
    height: 900,
  });
  floated = toggleTileVisible(floated, 'tile-chat', true);
  await use(floated);
  const floating = page.getByRole('dialog', { name: 'Floating: Code Editor' });
  await floating.waitFor();
  const place = await floating.boundingBox();
  check(
    'a Floating has one x and no Hide',
    (await floating.getByRole('button', { name: 'Close floating' }).count()) === 1 &&
      (await floating.getByRole('button', { name: 'Hide floating' }).count()) === 0,
  );
  await floating.getByRole('button', { name: 'Close floating' }).click();
  await floating.waitFor({ state: 'detached' });
  await page.locator('[aria-label="File Explorer"]').first().click();
  await page.getByText(code, { exact: true }).first().dblclick();
  await floating.waitFor();
  check('opening a file brings it back in place', same(await floating.boundingBox(), place));
  await page.getByRole('button', { name: 'Edit Layout' }).first().click();
  await floating.getByRole('button', { name: 'Code Editor options' }).last().click();
  await page.getByRole('menuitem', { name: 'Remove Code Editor' }).click();
  await floating.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Save', exact: true }).first().click();
  await page.waitForTimeout(800);
  check(
    'removing its only Panel takes the Floating out of View',
    (await view('Code Editor').count()) === 0,
  );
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
