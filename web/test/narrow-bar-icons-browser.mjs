// A Sidebar or Right Bar too narrow for its Panels shows only icons, and they stand in the middle: every icon and the
// Settings gear, at every such width, in Edit Layout mode and after a reload. Align still places them elsewhere.
//   SINK_URL=http://127.0.0.1:3091 node web/test/narrow-bar-icons-browser.mjs
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const shared = await import(pathToFileURL(path.join(here, '../../shared/dist/index.js')).href);
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const failures = [];
const check = (ok, what) => {
  console.log(ok ? 'ok  ' : 'FAIL', what);
  if (!ok) failures.push(what);
};

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(base);
await page.locator('#sink-login-username').fill('admin');
await page
  .locator('input[type=password]')
  .fill(process.env.SINK_PASSWORD ?? 'test-pass-secret-123');
await page.locator('button[type=submit]').click();
const main = page.locator('[data-sink-main-area]');
await main.waitFor();

async function load(layout) {
  await page.goto('about:blank');
  const { layout: now } = await (await page.request.get(base + '/api/bootstrap')).json();
  const answer = await page.request.put(base + '/api/layout', {
    data: {
      layout: {
        ...layout,
        activeProjectId: now.activeProjectId,
        activeSessionId: now.activeSessionId,
      },
      baseRevision: now.revision,
      saveId: 'narrow-' + Date.now(),
    },
  });
  if (!answer.ok()) throw new Error('PUT /api/layout ' + answer.status());
  await page.goto(base);
  await main.waitFor();
  await page.waitForTimeout(500);
}

/** For every icon of the bar: the room left and right of it, and whether its section fits in the bar. */
const icons = (bar) =>
  page.evaluate((bar) => {
    const host = document.querySelector(`[data-container-id="${bar}"]`);
    const edge = host.getBoundingClientRect();
    return [...host.querySelectorAll('[data-sink-panel-icon] button')].map((button) => {
      const box = button.getBoundingClientRect();
      const section = button.closest('[data-section-id]').getBoundingClientRect();
      return {
        id: button.closest('[data-sink-panel-icon]').dataset.sinkPanelIcon,
        left: box.x - edge.x,
        right: edge.right - box.right,
        fits: section.x >= edge.x - 0.5 && section.right <= edge.right + 0.5,
      };
    });
  }, bar);
const said = (list) => list.map((i) => `${i.id} ${i.left}/${i.right}`).join(', ');
const centered = (list) => list.every((i) => Math.abs(i.left - i.right) <= 1 && i.fits);

async function dragTo(bar, name, width) {
  const box = await page.getByRole('separator', { name: `Resize ${name}` }).boundingBox();
  const host = await page.locator(`[data-container-id="${bar}"]`).boundingBox();
  const x = box.x + box.width / 2;
  await page.mouse.move(x, 500);
  await page.mouse.down();
  await page.mouse.move(x + (bar === 'sidebar' ? 1 : -1) * (width - host.width), 500, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(250);
}

/** The same three Panels as tabs of one section, with Settings under them, in either bar. */
function barLayout(bar) {
  let layout = shared.createDefaultLayoutState();
  if (bar === 'sidebar') return layout;
  layout = shared.updateContainerConfig(layout, bar, { enabled: true, visible: true });
  layout = shared.dropPanelOnContainer(layout, 'settings', bar, {
    kind: 'insert-section',
    index: 0,
  });
  layout = shared.dropPanelOnContainer(layout, 'git', bar, { kind: 'insert-section', index: 0 });
  const { sectionId } = shared.findPanelLocation(layout, 'git');
  return shared.dropPanelOnContainer(layout, 'file-explorer', bar, {
    kind: 'section-tab',
    sectionId,
  });
}

for (const [bar, name] of [
  ['sidebar', 'Sidebar'],
  ['rightBar', 'Right Bar'],
]) {
  await load(barLayout(bar));
  let list = await icons(bar);
  check(
    list.length === 1 && list[0].id === 'settings' && Math.abs(list[0].left - 14) <= 1,
    `${name}, wide: the Panels show in full and the gear stays at the left (${said(list)})`,
  );
  const many = bar === 'sidebar' ? 4 : 3;
  for (const width of [140, 100, 70, 40]) {
    await dragTo(bar, name, width);
    list = await icons(bar);
    check(list.length === many && centered(list), `${name} at ${width}: centered (${said(list)})`);
  }

  await dragTo(bar, name, 100);
  const before = await icons(bar);
  const same = (now) => JSON.stringify(now) === JSON.stringify(before);
  await page.keyboard.press('Alt+Shift+E');
  await page.locator('[data-edit-mode="true"]').first().waitFor();
  await page.waitForTimeout(300);
  check(same(await icons(bar)), `${name}: Edit Layout mode moves no icon`);

  // Align names where the icons are, and what is picked there wins, also the left.
  const first = page.locator(`[data-container-id="${bar}"] [data-sink-panel-icon] button`).first();
  await first.click({ button: 'right' });
  const align = page.getByRole('menuitem', { name: /^Align/ });
  check(/Top center/.test(await align.innerText()), `${name}: Align says "Top center"`);
  await align.click();
  await page
    .getByRole('menuitemradio', { name: 'Left' })
    .or(page.getByRole('menuitem', { name: 'Left' }))
    .first()
    .click();
  await page.waitForTimeout(300);
  list = await icons(bar);
  check(
    list.slice(0, -1).every((i) => Math.abs(i.left - 14) <= 1) && centered(list.slice(-1)),
    `${name}: Align Left moves that section to the left, and only that one (${said(list)})`,
  );
  await page.keyboard.press('Alt+Shift+E');
  await page.waitForTimeout(500);
  await page.reload();
  await main.waitFor();
  await page.waitForTimeout(500);
  check(
    same(await icons(bar)),
    `${name}: the same picture after leaving without Save and a reload`,
  );
}

// A bar with room for its Panels, split into sections too small for them, is not narrow: the icons stay at the left.
{
  let layout = shared.createDefaultLayoutState();
  layout = shared.updateContainerConfig(layout, 'rightBar', { enabled: true, visible: true });
  layout = shared.dropPanelOnContainer(layout, 'plan', 'rightBar', {
    kind: 'insert-section',
    index: 0,
  });
  for (const id of ['git', 'usage'])
    layout = shared.dropPanelOnContainer(layout, id, 'rightBar', {
      kind: 'insert-section',
      sectionId: shared.findPanelLocation(layout, 'plan').sectionId,
      side: 'right',
    });
  await load(layout);
  const list = await icons('rightBar');
  check(list.length === 3 && Math.abs(list[0].left - 14) <= 1, `Side by side in a wide bar: left`);
}

await page.request.post(base + '/api/layout/reset', { data: {} });
await browser.close();
console.log(`\nNarrow bar icons: ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
