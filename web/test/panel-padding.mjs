// Every Panel sits the same distance from the edge: in a Sidebar or Right Bar the Container pads its sections, so a
// Panel adds no padding of its own; in a Tile the Panel's own padding (10) applies.
//   SINK_URL=http://127.0.0.1:3091 node web/test/panel-padding.mjs
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const shared = await import(pathToFileURL(path.join(here, '../../shared/dist/index.js')).href);
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const failures = [];
const {
  createDefaultLayoutState,
  dropPanelOnContainer,
  dropPanelOnTile,
  findPanelLocation,
  ACTIVE_PANEL_IDS,
  PANEL_REGISTRY,
} = shared;
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const b = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await b.newPage();
await page.setViewportSize({ width: 1600, height: 1000 });
await page.goto(base);
const login = page.locator('#sink-login-username');
const main = page.locator('[data-sink-main-area]');
await login.or(main).first().waitFor();
if (await login.isVisible()) {
  await login.fill('admin');
  await page.locator('input[type=password]').fill('test-pass-secret-123');
  await page.locator('button[type=submit]').click();
}
await main.waitFor();
async function put(l) {
  await page.goto('about:blank');
  await page.waitForTimeout(200);
  const { layout: cur } = await (await page.request.get(base + '/api/bootstrap')).json();
  await page.request.put(base + '/api/layout', {
    data: {
      layout: { ...l, activeProjectId: cur.activeProjectId, activeSessionId: cur.activeSessionId },
      baseRevision: cur.revision,
      saveId: 'i' + Date.now(),
    },
  });
  await page.goto(base);
  await main.waitFor();
  await page.waitForTimeout(700);
}
const measure = (sid) =>
  page.evaluate((sid) => {
    const s = document.querySelector(`[data-section-id="${sid}"]`);
    if (!s) return null;
    const r = s.getBoundingClientRect();
    let minX = 1e9,
      minY = 1e9;
    for (const e of s.querySelectorAll('*')) {
      const q = e.getBoundingClientRect();
      if (q.width < 2 || q.height < 2) continue;
      const cs = getComputedStyle(e);
      const vis =
        (e.childElementCount === 0 && e.textContent.trim()) ||
        e.tagName === 'BUTTON' ||
        e.tagName === 'INPUT' ||
        e.tagName === 'svg';
      if (!vis || cs.visibility === 'hidden') continue;
      minX = Math.min(minX, q.x);
      minY = Math.min(minY, q.y);
    }
    return { dx: Math.round(minX - r.x), dy: Math.round(minY - r.y), w: Math.round(r.width) };
  }, sid);
const enabled = Object.fromEntries(
  Object.keys(shared.DEFAULT_MODULE_ENABLED).map((id) => [id, true]),
);
await page.request.patch(base + '/api/settings', { data: { modules: { enabled } } });
const ids = ACTIVE_PANEL_IDS.filter(
  (id) =>
    PANEL_REGISTRY[id]?.available &&
    !PANEL_REGISTRY[id].iconOnly &&
    !['edit-layout', 'breadcrumb', 'view', 'composer'].includes(id),
);
for (const id of ids) {
  let l = createDefaultLayoutState();
  const out = [];
  for (const where of ['sidebar', 'tile']) {
    let m = l;
    if (where === 'sidebar') {
      if (findPanelLocation(m, id)?.containerId !== 'sidebar' || id !== 'projects-sessions')
        m = dropPanelOnContainer(m, id, 'sidebar', {
          kind: 'insert-section',
          sectionId: findPanelLocation(m, 'settings').sectionId,
          side: 'top',
        });
    } else
      m = dropPanelOnTile(
        m,
        id,
        findPanelLocation(m, 'chat').tileId,
        id === 'chat' ? 'center' : 'right',
      );
    if (id === 'chat' && where === 'tile') m = l;
    await put(m);
    const loc = findPanelLocation(m, id);
    const m2 = loc ? await measure(loc.sectionId) : null;
    out.push(where + ' ' + JSON.stringify(m2));
    if (id !== 'chat' && m2) {
      if (where === 'sidebar' && m2.dx > 8)
        failures.push(
          `${id} in the Sidebar starts ${m2.dx}px from its section's edge (at most 8: the Container already pads it)`,
        );
      if (where === 'tile' && m2.dx < 10)
        failures.push(
          `${id} in a Tile starts ${m2.dx}px from its edge (at least the Panel padding, 10)`,
        );
    }
  }
  console.log(id.padEnd(18), out.join('  '));
}
await page.request.post(base + '/api/layout/reset', { data: {} });
await b.close();
for (const f of failures) console.log('FAIL', f);
console.log(`Panel padding: ${ids.length} Panels, ${failures.length} failed`);
if (failures.length) process.exitCode = 1;
