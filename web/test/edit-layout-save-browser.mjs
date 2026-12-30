// Save in Edit Layout mode always saves (LAYOUT.md "Edit Layout mode": "without asking anything"), also after a
// divider was dragged or a Tile hidden while a Panel had moved, and also with a second window open.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/edit-layout-save-browser.mjs
// SHOTS: a folder for screenshots.
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
let checks = 0;
let failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
const page = await context.newPage();
page.setDefaultTimeout(8000);
const shot = async (name) => {
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, name) });
};
const mainOf = (win) => win.locator('[data-sink-main-area]');
const button = (win, name) => win.getByRole('button', { name, exact: true }).first();
const saved = async () => (await (await page.request.get(base + '/api/bootstrap')).json()).layout;
const drag = async (win, from, to) => {
  await win.mouse.move(from.x, from.y);
  await win.mouse.down();
  await win.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
  await win.mouse.move(to.x, to.y, { steps: 5 });
  await win.waitForTimeout(100);
};
const center = async (locator) => {
  const box = await locator.boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
/** Drags a Panel from Add Panel to one side of a Tile. */
const placeBeside = async (win, name, tile, side) => {
  const target = win.locator(`[data-tile-id="tile-${tile}"]`);
  await button(win, 'Add Panel').click();
  const row = win.getByRole('dialog', { name: 'Add Panel' }).getByText(name, { exact: true });
  await row.scrollIntoViewIfNeeded();
  await drag(win, await center(row), await center(target));
  const zone = target.locator(`[data-layout-zone="${side}"]`);
  const to = await center(zone);
  await win.mouse.move(to.x, to.y, { steps: 4 });
  await win.mouse.up();
  await win.waitForTimeout(300);
};
/** Drags the first upright (or lying) divider of the main area. */
const dragDivider = async (win, by, kind = 'dv-horizontal', nth = 0) => {
  const sash = mainOf(win)
    .locator(`.dv-split-view-container.${kind} > .dv-sash-container > .dv-sash.dv-enabled`)
    .nth(nth);
  const from = await center(sash);
  const to =
    kind === 'dv-horizontal' ? { x: from.x + by, y: from.y } : { x: from.x, y: from.y + by };
  await drag(win, from, to);
  await win.mouse.up();
  await win.waitForTimeout(700);
};
/** Shows or hides a Tile from the View Panel. In Edit Layout its options button covers part of the last entries. */
const view = (win, name) =>
  win
    .getByRole('tab', { name, exact: true })
    .first()
    .click({ position: { x: 5, y: 12 } });
/** Every Tile's place on the screen: what the user arranged. */
const picture = (win) =>
  mainOf(win)
    .locator('[data-tile-id]')
    .evaluateAll((all) =>
      all
        .map((el) => ({ id: el.dataset.tileId, box: el.getBoundingClientRect() }))
        .filter(({ box }) => box.width > 0 && box.height > 0)
        .map(({ id, box }) => `${id}:${[box.x, box.y, box.width, box.height].map(Math.round)}`)
        .sort()
        .join(' '),
    );
const fresh = async () => {
  await button(page, 'Exit')
    .click({ timeout: 500 })
    .catch(() => {});
  await page.request.post(base + '/api/layout/reset', { data: {} });
  await page.waitForTimeout(300);
  await button(page, 'Edit Layout').click();
  await button(page, 'Add Panel').waitFor();
};
const saveWorks = async (name) => {
  const before = await saved();
  await button(page, 'Save').click();
  await page.waitForTimeout(900);
  const errors = await page.getByText('Could not save layout').count();
  if (errors) await shot(`${name.replace(/\W+/g, '-')}.png`);
  check(`${name}: no error`, errors === 0);
  check(`${name}: Edit Layout ended`, (await button(page, 'Add Panel').count()) === 0);
  const after = await saved();
  check(`${name}: saved`, after.revision > before.revision);
  check(`${name}: the moved Panel is saved`, JSON.stringify(after.mainTiles).includes('"usage"'));
  const shown = await picture(page);
  await page.reload();
  await mainOf(page).waitFor();
  await page.waitForTimeout(800);
  check(`${name}: the same after a reload`, (await picture(page)) === shown, shown);
};

try {
  await page.goto(base);
  const login = page.locator('#sink-login-username');
  await login.or(mainOf(page)).first().waitFor();
  if (await login.isVisible()) {
    await login.fill('admin');
    await page
      .locator('input[type=password]')
      .fill(process.env.SINK_PASSWORD ?? 'test-pass-secret-123');
    await page.locator('button[type=submit]').click();
  }
  await mainOf(page).waitFor();

  await fresh();
  await placeBeside(page, 'Usage', 'preview', 'right');
  await saveWorks('One window, a Panel moved');

  await fresh();
  await placeBeside(page, 'Usage', 'preview', 'right');
  await dragDivider(page, 90);
  await saveWorks('One window, a Panel moved and a divider dragged');

  await fresh();
  await dragDivider(page, 60);
  await placeBeside(page, 'Usage', 'preview', 'right');
  await dragDivider(page, -40);
  await dragDivider(page, 50, 'dv-horizontal', 1);
  await saveWorks('One window, dividers dragged before and after');

  await fresh();
  await placeBeside(page, 'Usage', 'preview', 'left');
  await view(page, 'Preview');
  await page.waitForTimeout(300);
  await dragDivider(page, 60);
  await view(page, 'Terminal');
  await page.waitForTimeout(300);
  await saveWorks('One window, Tiles shown and a divider dragged');

  // A second window, such as the browser tab Sink was installed from.
  const second = await context.newPage();
  second.setDefaultTimeout(8000);
  await second.setViewportSize({ width: 1300, height: 800 });
  await second.goto(base);
  await mainOf(second).waitFor();

  await fresh();
  await placeBeside(page, 'Usage', 'preview', 'right');
  await saveWorks('A second window that does nothing');

  await fresh();
  await placeBeside(page, 'Usage', 'preview', 'right');
  await view(second, 'Preview');
  await second.waitForTimeout(900);
  await dragDivider(second, 80);
  await saveWorks('A second window that changed the same part');
} catch (error) {
  failed += 1;
  console.log('FAIL', error);
  await shot('failed.png');
} finally {
  await page.request.post(base + '/api/layout/reset', { data: {} }).catch(() => {});
  await browser.close();
}
console.log(`${checks - failed}/${checks} checks passed`);
process.exit(failed ? 1 : 0);
