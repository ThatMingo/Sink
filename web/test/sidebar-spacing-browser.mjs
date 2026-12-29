// The Sidebar's top and its rows, measured (owner, 2026-12-27):
//  - the show/hide buttons stay at one spot, whatever is shown or hidden, and keep the keyboard's focus;
//  - nothing lies under them; the Sidebar's tabs stand close to its top, which is under the top row;
//  - a project starts left of its chats; helper chats stand in line with their fold arrow.
//   node --import tsx server/test/fake-server.ts /tmp/fk 3091   (fresh folder)
//   SINK_URL=http://127.0.0.1:3091 node web/test/sidebar-spacing-browser.mjs
// Screenshots go to $SHOTS (default /tmp/sidebar-spacing).
import fs from 'node:fs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS ?? '/tmp/sidebar-spacing';
fs.mkdirSync(shots, { recursive: true });
let checks = 0;
const failures = [];
const check = (name, ok, what = '') => {
  checks += 1;
  if (!ok) failures.push(name);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${what}`);
};
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);

try {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 2,
    colorScheme: 'dark',
  });
  await ctx.request.post(base + '/api/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
  const projects = await (await ctx.request.get(base + '/api/projects')).json();
  const projectId = (projects.projects ?? projects).find((p) => p.name === 'demo-project')?.id;
  await ctx.request.post(base + '/api/sessions', {
    data: { projectId, harnessId: 'claude', text: 'ask codex: medieval village with a castle' },
  });
  const page = await ctx.newPage();
  await page.goto(base);
  const tree = page.locator('[aria-label="Projects and sessions"]');
  const project = tree.locator('[role=button][draggable=true]').filter({ hasText: 'demo-project' });
  const fold = tree.locator('[data-sink-helpers]').first();
  await project.waitFor();
  await page.waitForTimeout(1500);
  if (!(await fold.isVisible())) await project.click();
  await fold.click();
  await page.waitForTimeout(500);

  const box = (target) => target.first().boundingBox();
  const bars = page.locator('[data-container-buttons]');
  const toggle = (name) => bars.getByRole('button', { name: new RegExp(`(Hide|Show) ${name}`) });
  const at = async () => {
    const { x, y } = await box(toggle('sidebar'));
    return `${x},${y}`;
  };
  const shot = (name) => page.screenshot({ path: `${shots}/${name}.png` });

  const home = await at();
  const buttons = await box(bars);
  const tabs = await box(page.locator('[data-container-id=sidebar] [aria-label="Section panels"]'));
  const top = (await box(page.locator('[data-container-id=sidebar]'))).y;
  check('the Sidebar starts under the buttons', top >= buttons.y + buttons.height, `${top}`);
  const gap = tabs.y - top;
  check('tabs stand close to its top', gap >= 10 && gap <= 18, `gap ${gap}`);
  check('the tab row is 30 tall', tabs.height === 30, `${tabs.height}`);

  // Where the letters, badges and names start.
  const left = await tree.evaluate((root) => {
    const rows = [...root.querySelectorAll('[role=button], [data-sink-helpers]')];
    const start = (el) => el?.getBoundingClientRect().left;
    const name = (row) =>
      start([...row.querySelectorAll('span')].find((s) => s.style.textOverflow === 'ellipsis'));
    const foldAt = rows.findIndex((r) => r.hasAttribute('data-sink-helpers'));
    return {
      project: name(rows.find((r) => r.draggable)),
      chat: name(rows[foldAt - 1]),
      arrow: start(rows[foldAt].querySelector('svg')),
      helperDot: start(rows[foldAt + 1].querySelector('[title]')),
      helper: name(rows[foldAt + 1]),
    };
  });
  check('a project starts left of its chats', left.project < left.chat, JSON.stringify(left));
  check('helper chats are in line with their arrow', Math.abs(left.helperDot - left.arrow) <= 1);
  check('and still stand right of their chat', left.helper > left.chat);
  await shot('open');

  // Every mix of Sidebar and Right Bar, twice around, by the buttons themselves. With the Top Bar Off too: there the
  // buttons are over the Sidebar or the main area.
  const setBar = async (id, patch) => {
    const { layout } = await (await ctx.request.get(base + '/api/bootstrap')).json();
    Object.assign(layout.containers[id], patch);
    const saved = await ctx.request.put(base + '/api/layout', { data: { layout } });
    check(`${id} is set`, saved.ok(), `${saved.status()}`);
    await page.reload();
    await bars.waitFor();
    await page.waitForTimeout(500);
  };
  await setBar('rightBar', { enabled: true, visible: true });
  check('one more bar moves no button', (await at()) === home);
  for (const round of [1, 2]) {
    if (round === 2) await setBar('topBar', { enabled: false });
    const spot = await at();
    for (const name of ['sidebar', 'right bar', 'sidebar', 'right bar']) {
      await toggle(name).click();
      await page.waitForTimeout(250);
      const open = await page
        .locator('[data-container-id]')
        .evaluateAll((all) => all.map((el) => el.dataset.containerId).join('+'));
      check(
        `the buttons stay (${round}, shown: ${open || 'none'})`,
        (await at()) === spot,
        await at(),
      );
      const focused = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
      check('the pressed button keeps the focus', focused?.endsWith(name), focused);
      const b = await box(bars);
      const covered = await page.evaluate(
        ({ right, bottom }) =>
          [...document.querySelectorAll('[data-section-id], [data-tile-id]')]
            .map((el) => el.querySelector('.sink-tile-surface') ?? el)
            .filter((el) => {
              const r = el.getBoundingClientRect();
              return r.width && r.left < right - 1 && r.top < bottom - 1;
            }).length,
        { right: b.x + b.width, bottom: b.y + b.height },
      );
      check('nothing lies under the buttons', covered === 0, `${covered}`);
      if (round === 1) await shot(`shown-${open.replaceAll('+', '-') || 'none'}`);
    }
  }

  await setBar('topBar', { enabled: true });
  await setBar('rightBar', { enabled: false });
  // Edit Layout: in, out and in again. The buttons and the tabs stay.
  for (const round of [1, 2]) {
    await page.getByRole('button', { name: 'Edit Layout', exact: true }).first().click();
    await page.waitForTimeout(400);
    check(`the buttons stay in Edit Layout (${round})`, (await at()) === home);
    const y = (await box(page.locator('[data-container-id=sidebar] [aria-label="Section panels"]')))
      .y;
    check(`the tabs stay in Edit Layout (${round})`, y === tabs.y, `${y}`);
    if (round === 1) await shot('edit-layout');
    await page.getByRole('button', { name: /^Exit/ }).first().click();
    await page.waitForTimeout(300);
  }
  await page.reload();
  await fold.waitFor();
  await page.waitForTimeout(500);
  check('the buttons stay after a reload', (await at()) === home);

  // The narrowest Sidebar: the buttons don't cover what is next to it.
  const edge = await box(page.getByRole('separator', { name: 'Resize Sidebar' }));
  await page.mouse.move(edge.x + 4, 400);
  await page.mouse.down();
  await page.mouse.move(20, 400, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  check('the narrowest Sidebar moves no button', (await at()) === home);
  await setBar('topBar', { enabled: false });
  const side = await box(page.locator('[data-container-id=sidebar]'));
  const narrow = await box(bars);
  check(
    'without a Top Bar the buttons fit in the narrowest Sidebar',
    narrow.x + narrow.width <= side.x + side.width,
    `${narrow.x + narrow.width} in ${side.x + side.width}`,
  );
  check('the first button still shows in full', narrow.width >= 30, `${narrow.width}`);
  await shot('narrow');
} finally {
  await browser.close();
}
console.log(`${checks - failures.length} of ${checks} checks passed`);
if (failures.length) process.exit(1);
