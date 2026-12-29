// Tile sizes survive a reload, also for Tiles inside a row in a row (owner, 2026-12-05: sizes went back on every
// refresh). Run against an isolated fake Sink: node web/test/tile-sizes-reload.mjs  (SINK_URL, PLAYWRIGHT_MODULE)
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
const page = await browser.newPage({ viewport: { width: 1728, height: 996 } });
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};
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
const tile = (id) => ({
  kind: 'tile',
  id: 'tile-' + id,
  visible: true,
  section: { id: 'sec-tile-' + id, items: [id], activeItemId: id, weight: 1 },
});
const sizes = () =>
  page.$$eval('[data-tile-id]', (els) =>
    Object.fromEntries(
      els
        .map((e) => [e.getAttribute('data-tile-id'), Math.round(e.getBoundingClientRect().width)])
        .filter(([, w]) => w > 0),
    ),
  );
const view = (name) =>
  page
    .locator('[data-container-id="topBar"]')
    .getByRole('button', { name, exact: true })
    .or(page.locator('[data-container-id="topBar"]').getByRole('tab', { name, exact: true }))
    .first();
for (const hide of [null, 'Code Editor']) {
  const label = hide ? `with ${hide} hidden` : 'all shown';
  const layout = (await (await page.request.get(base + '/api/bootstrap')).json()).layout;
  layout.mainTiles = {
    kind: 'split',
    id: 'split-main-row',
    direction: 'row',
    weights: [0.5, 0.25, 0.25],
    children: [
      {
        kind: 'split',
        id: 'split-l',
        direction: 'row',
        weights: [0.5, 0.5],
        children: [tile('code-editor'), tile('preview')],
      },
      tile('chat'),
      {
        kind: 'split',
        id: 'split-r',
        direction: 'column',
        weights: [0.5, 0.5],
        children: [tile('terminal'), tile('steps')],
      },
    ],
  };
  await page.request.put(base + '/api/layout', { data: { layout } });
  await page.reload();
  await main.waitFor();
  await page.waitForTimeout(1500);
  if (hide) {
    await view(hide).click();
    await page.waitForTimeout(800);
  }
  const start = await sizes();
  if (!hide)
    check(
      `${label}: saved shares are drawn as saved`,
      Math.abs(start['tile-code-editor'] - start['tile-chat']) <= 2,
      JSON.stringify(start),
    );
  const seps = page.getByRole('separator', { name: 'Resize tiles' });
  const verticals = [];
  for (let i = 0; i < (await seps.count()); i++)
    if ((await seps.nth(i).getAttribute('aria-orientation')) === 'vertical')
      verticals.push(seps.nth(i));
  for (const [idx, dx] of [
    [0, 120],
    [verticals.length - 1, -80],
  ]) {
    const b = await verticals[idx].boundingBox();
    await page.mouse.move(b.x + 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + 2 + dx, b.y + b.height / 2, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(600);
  }
  const before = await sizes();
  check(
    `${label}: the drag resized Tiles`,
    JSON.stringify(before) !== JSON.stringify(start),
    JSON.stringify(before),
  );
  await page.waitForTimeout(1500);
  await page.reload();
  await main.waitFor();
  await page.waitForTimeout(2000);
  const after = await sizes();
  for (const [id, w] of Object.entries(before))
    check(
      `${label}: ${id} keeps its width after reload`,
      Math.abs((after[id] ?? 0) - w) <= 2,
      `${w} → ${after[id]}`,
    );
  if (hide) {
    await view(hide).click();
    await page.waitForTimeout(500);
  }
}
console.log(`Tile sizes after reload: ${checks} checks, ${failed} failed`);
await browser.close();
process.exit(failed ? 1 : 0);
