// A frame round a Panel (docs/NEW DOCS/DESIGN.md: "An inner corner is the outer corner minus the padding between them"):
// the Settings window, a Floating and a Panel opened from its icon, in every corner style, light and dark. The frame's
// corner is as round as the Panel's in it plus the frame's width, so the frame is equally wide all the way round.
// Needs a running fake server with a fresh folder: SINK_URL (default http://127.0.0.1:3091), CHROME_PATH.
// Screenshots go to SINK_SCREENSHOTS (default /tmp/frame-corners).
import { mkdir } from 'node:fs/promises';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SINK_SCREENSHOTS ?? '/tmp/frame-corners';
await mkdir(shots, { recursive: true });
let checks = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  checks += 1;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${detail}`}`);
};
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);

/** Every corner of the frame that has a colored box right in it: both corners and the frame's width there. */
const frameCorners = (frame) =>
  frame.evaluate((outer) => {
    const box = outer.getBoundingClientRect();
    const found = [];
    for (const [corner, x, y] of [
      ['TopLeft', 'left', 'top'],
      ['TopRight', 'right', 'top'],
      ['BottomLeft', 'left', 'bottom'],
      ['BottomRight', 'right', 'bottom'],
    ]) {
      const inner = [...outer.querySelectorAll('*')].find((el) => {
        const r = el.getBoundingClientRect();
        const inX = Math.abs(r[x] - box[x]);
        return (
          r.width > 40 &&
          r.height > 40 &&
          inX > 0 &&
          inX <= 12 &&
          Math.abs(inX - Math.abs(r[y] - box[y])) < 0.5 &&
          getComputedStyle(el).backgroundColor !== 'rgba(0, 0, 0, 0)'
        );
      });
      if (!inner) continue;
      const round = (el) => parseFloat(getComputedStyle(el)[`border${corner}Radius`]);
      found.push({
        corner,
        outer: round(outer),
        inner: round(inner),
        width: Math.round(Math.abs(inner.getBoundingClientRect()[x] - box[x])),
      });
    }
    return found;
  });

try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
  });
  page.setDefaultTimeout(15_000);
  await page.request.post(base + '/api/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
  // The Files Floating is shown, and the Top Bar shows Usage as an icon.
  const { layout } = await (await page.request.get(base + '/api/bootstrap')).json();
  layout.floatings = layout.floatings
    .slice(0, 1)
    .map((f) => ({ ...f, visible: true, x: 500, y: 150 }));
  check('there is a Floating to look at', layout.floatings.length === 1);
  layout.containers.topBar.sections.push({
    id: 'sec-test-usage',
    items: ['usage'],
    activeItemId: 'usage',
    weight: 0,
  });
  await page.request.put(base + '/api/layout', { data: { layout } });

  for (const theme of ['dark', 'light']) {
    for (const corners of ['rounded', 'soft', 'square']) {
      await page.request.patch(base + '/api/settings', {
        data: { appearance: { theme, corners } },
      });
      await page.goto(base);
      await page.locator(`html[data-corners="${corners}"]`).waitFor();
      const look = async (name, frame) => {
        await frame.waitFor();
        const seen = await frameCorners(frame);
        check(
          `${name}, ${corners}, ${theme}: the frame's corners fit the Panel's`,
          seen.length >= 2 && seen.every((c) => c.inner > 0 && c.outer === c.inner + c.width),
          JSON.stringify(seen),
        );
        const box = await frame.boundingBox();
        await page.screenshot({
          path: `${shots}/${name}-${corners}-${theme}.png`,
          clip: { x: box.x + box.width - 90, y: box.y + box.height - 70, width: 110, height: 90 },
        });
      };
      await look('Floating', page.locator('[data-floating-id]').first());
      await page
        .locator('[data-section-id="sec-test-usage"] [data-sink-panel-icon-trigger="true"]')
        .first()
        .click();
      await look('Panel from its icon', page.getByRole('dialog', { name: 'Usage', exact: true }));
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
      await look(
        'Settings',
        page.getByRole('dialog', { name: 'Settings', exact: true }).locator('> div'),
      );
    }
  }
} finally {
  await browser.close();
}
console.log(`${checks} checks, ${failed} failed`);
if (failed) process.exitCode = 1;
