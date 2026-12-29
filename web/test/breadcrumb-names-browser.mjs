// Names in the Top Bar show in full while there is room (owner, 2026-12-27): the Breadcrumb grows up to half of the bar (384 px in a
// small one), gives way first in a narrow window, and its full names show when the mouse rests on them.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=/tmp/fk/projects node web/test/breadcrumb-names-browser.mjs
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};
const folder = path.join(process.env.SINK_PROJECTS_DIR ?? '/tmp/fk/projects', 'second-project-x');
fs.mkdirSync(folder, { recursive: true });
const title = 'explain five shapes';
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
let projectId;
try {
  await page.request.post(base + '/api/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
  projectId = (
    await (await page.request.post(base + '/api/projects', { data: { path: folder } })).json()
  ).project.id;
  await page.request.post(base + '/api/layout/reset', { data: {} });
  await page.goto(base);
  await page.locator('[data-sink-main-area]').waitFor();
  await page.waitForTimeout(1000);
  await page
    .locator('[data-container-id="sidebar"]')
    .getByText('second-project-x', { exact: true })
    .first()
    .click();
  const composer = page.locator('[data-sink-composer-input="true"]').first();
  await composer.fill(title);
  await composer.press('Enter');
  const session = page.locator('nav[aria-label="Breadcrumb"] button').nth(1);
  await session.waitFor();
  const look = () =>
    page.evaluate(() => {
      const nav = document.querySelector('nav[aria-label="Breadcrumb"]');
      const names = [...nav.querySelectorAll('button > span:last-child')];
      const box = (id) =>
        document.querySelector(`[data-section-id="sec-top-${id}"]`).getBoundingClientRect();
      return {
        cut: names.map((n) => n.scrollWidth > n.clientWidth + 1),
        // Also a part of a pixel too little cuts letters, which the rounded widths above don't show.
        lost: names.map((n) => {
          const range = document.createRange();
          range.selectNodeContents(n);
          const short = range.getBoundingClientRect().width - n.getBoundingClientRect().width;
          return short > 0.02 ? short : 0;
        }),
        texts: names.map((n) => n.textContent),
        width: Math.round(box('breadcrumb').width),
        end: Math.round(window.innerWidth - box('edit-layout').right),
      };
    });
  const wide = await look();
  check('no name is cut at 1440', !wide.cut.some(Boolean), JSON.stringify(wide));
  check('it needed more than the old 256', wide.width > 256 && wide.width <= 720, `${wide.width}`);
  check('the project shows its full name', (await page.getByTitle('second-project-x').count()) > 0);
  check(
    'the session shows its full name',
    (await session.getAttribute('title')) === wide.texts[1],
    await session.getAttribute('title'),
  );
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.waitForTimeout(400);
  const middle = await look();
  check('nor at 1100', !middle.cut.some(Boolean), JSON.stringify(middle));
  await page.setViewportSize({ width: 600, height: 900 });
  await page.waitForTimeout(400);
  const narrow = await look();
  check('in a narrow window it gives way', narrow.width < wide.width, JSON.stringify(narrow));
  check(
    'the buttons stay at the right end',
    narrow.end === wide.end && middle.end === wide.end,
    `${wide.end} ${middle.end} ${narrow.end}`,
  );

  // A width someone dragged stays, and only the session's name is cut in it. Dragged back, the names are whole again.
  await page.setViewportSize({ width: 1440, height: 900 });
  const drag = async (by) => {
    await page.getByRole('button', { name: 'Edit Layout', exact: true }).first().click();
    const edge = page.getByRole('separator', { name: 'Resize Breadcrumb' });
    await edge.waitFor();
    const box = await edge.boundingBox();
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + by, y, { steps: 8 });
    await page.mouse.up();
    await page.getByRole('button', { name: 'Save', exact: true }).first().click();
    await edge.waitFor({ state: 'detached' });
    await page.waitForTimeout(400);
    const saved = await look();
    await page.reload();
    await session.waitFor();
    await page.waitForTimeout(1000);
    return { saved: saved.width, ...(await look()) };
  };
  const dragged = await drag(-40);
  check(
    'a dragged width stays after a reload',
    dragged.width < wide.width - 20 && dragged.width === dragged.saved,
    `${wide.width} ${dragged.saved} ${dragged.width}`,
  );
  check(
    'only the session name is cut in it',
    !dragged.cut[0] && dragged.lost[0] === 0 && dragged.cut[1],
    JSON.stringify(dragged),
  );
  const back = await drag(37);
  check(
    'dragged back to about its names, it is exactly as wide as they are',
    back.width === wide.width && !back.cut.some(Boolean),
    `${wide.width} ${back.width}`,
  );

  // A very long name takes half of the bar at most, so there is always free space beside it.
  const text =
    'explain how a sorting network differs from quicksort and which one is faster on a card';
  const made = await page.request.post(base + '/api/sessions', {
    data: { projectId, harnessId: 'pi', text },
  });
  const chat = (await made.json()).session;
  await page.locator('[data-container-id="sidebar"]').getByText(chat.title).first().click();
  await page.waitForTimeout(800);
  const long = await look();
  const bar = await page.locator('[data-container-id="topBar"]').boundingBox();
  check(
    'a long name uses the free space, up to half of the bar',
    long.width > 384 && long.width <= bar.width / 2,
    `${long.width} of ${bar.width}`,
  );
} finally {
  if (projectId) await page.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  await browser.close();
  fs.rmSync(folder, { recursive: true, force: true });
}
console.log(`${checks - failed} of ${checks} checks passed`);
process.exit(failed ? 1 : 0);
