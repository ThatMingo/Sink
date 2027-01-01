// Small things you look at every day: each show/hide button shows its own bar, Agent Activity says how many work beside
// its title, a Panel's options say what they remove, and Running Processes leaves room for the names and lets its
// columns be dragged (LAYOUT.md, DESIGN.md "Plan, Agent Activity and Usage", "Run, Test and Running Processes").
//   SINK_URL=http://127.0.0.1:3091 node web/test/look-and-menus-browser.mjs     (fresh fake Sink, after npm run build)
// SHOTS: a folder for screenshots. The list of processes is made up here: a fake Sink has no servers with ports.
import path from 'node:path';
import {
  createDefaultLayoutState,
  dropPanelOnMainEdge,
  dropPanelOnTile,
  showPanelInFloating,
} from '../../shared/dist/index.js';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
let checks = 0;
const failures = [];
let page;
const check = (name, ok, what = '') => {
  checks += 1;
  if (!ok) {
    failures.push(name);
    console.log(`FAIL ${name}: ${what}`);
  }
};
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);
const viewport = { width: 1440, height: 900 };
const row = (id, name, ports, more = {}) => ({
  id,
  name,
  ports,
  projectId: null,
  projectName: 'demo-project',
  source: 'terminal',
  sourceLabel: 'Terminal',
  ramBytes: 182 * 1024 * 1024,
  stopKind: 'terminal',
  targetId: id,
  ...more,
});

try {
  const ctx = await browser.newContext({
    viewport,
    deviceScaleFactor: process.env.SHOTS ? 2 : 1,
  });
  ctx.setDefaultTimeout(8000);
  const { request } = ctx;
  await request.post(base + '/api/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
  const boot = async () => (await request.get(base + '/api/bootstrap')).json();
  const start = await boot();
  const projectId = start.projects.find((p) => p.name === 'demo-project').id;
  const ask = async (text) =>
    (
      await (
        await request.post(base + '/api/sessions', {
          data: { projectId, harnessId: 'claude', text, model: 'mac/demo' },
        })
      ).json()
    ).session.id;
  const quiet = await ask('hello there');
  await request.patch(base + '/api/settings', {
    data: { modules: { enabled: { 'running-processes': true } } },
  });
  page = await ctx.newPage();
  const processes = [
    row('a', 'npm run dev -- --host', [5173]),
    row('b', 'node server/dist/index.js', [3000, 3001, 24678], { startedBy: 'a' }),
    row('c', 'python3 -m http.server', []),
  ];
  await page.route('**/api/processes', (route) => route.fulfill({ json: { processes } }));
  const use = async (layout) => {
    await page.goto('about:blank');
    const saved = (await boot()).layout;
    const put = await request.put(base + '/api/layout', {
      data: {
        layout: {
          ...layout,
          activeProjectId: projectId,
          activeSessionId: quiet,
          expandedProjectIds: [projectId],
        },
        baseRevision: saved.revision,
        saveId: `look-${Date.now()}`,
      },
    });
    if (!put.ok()) throw new Error(`The layout was refused: ${await put.text()}`);
    await page.goto(base);
    await page.locator('[data-sink-main-area]').waitFor();
    await page.waitForTimeout(600);
  };
  const shot = async (name, target = page) => {
    if (process.env.SHOTS) await target.screenshot({ path: path.join(process.env.SHOTS, name) });
  };

  // 1. The show/hide buttons: every bar has a drawing of its own.
  const all = createDefaultLayoutState();
  for (const bar of Object.values(all.containers)) {
    bar.enabled = true;
    bar.visible = true;
    bar.autoHide = false;
  }
  await use(all);
  const buttons = page.locator('[data-container-buttons]');
  const drawings = await buttons
    .getByRole('button')
    .evaluateAll((list) =>
      list.map((el) => [el.ariaLabel, el.querySelector('svg path').getAttribute('d')]),
    );
  check('three buttons: the Top Bar has none', drawings.length === 3, JSON.stringify(drawings));
  check(
    'no two buttons look the same',
    new Set(drawings.map(([, d]) => d)).size === drawings.length,
    JSON.stringify(drawings),
  );
  await shot('buttons.png', buttons);

  // 2. Agent Activity: only working agents, then one that waits too.
  await use(dropPanelOnMainEdge(createDefaultLayoutState(), 'agent-activity', 'right'));
  await ask('a long one');
  const activity = page.locator(
    '[data-sink-main-area] section[aria-label="Agent Activity"]:not([data-tile-id])',
  );
  const working = activity.locator('[aria-label="Working"]');
  await working.locator('button').first().waitFor();
  const text = async () => (await activity.innerText()).split('\n').map((line) => line.trim());
  let lines = await text();
  check('no line "Working 1"', !lines.includes('Working 1'), lines.join(' | '));
  check('the number stands beside the title', lines[1] === '1', lines.join(' | '));
  await shot('activity-working.png', activity);
  await ask('please approve this');
  await activity.locator('[aria-label="Waiting for you"] button').first().waitFor();
  lines = await text();
  check(
    'with one waiting, both groups have their names',
    lines.includes('Waiting for you 1') && lines.includes('Working 1') && lines[1] !== '1',
    lines.join(' | '),
  );
  await shot('activity-both.png', activity);

  // 3. A Panel's options say what they remove.
  const removeEntries = async (panel) => {
    const menu = page.getByRole('menu', { name: 'Panel options' });
    await menu.waitFor();
    const names = await menu.getByRole('menuitem', { name: /^Remove/ }).allInnerTexts();
    const cut = await menu
      .getByRole('menuitem', { name: /^Remove/ })
      .locator('span')
      .evaluateAll((list) => list.some((el) => el.scrollWidth > el.clientWidth + 1));
    check(`${panel}: no entry is cut off`, !cut);
    return names;
  };
  const removals = async (panel) => {
    await page
      .getByRole('button', { name: `${panel} options` })
      .filter({ visible: true })
      .last()
      .click();
    return removeEntries(panel);
  };
  const edit = () => page.getByRole('button', { name: 'Edit Layout' }).first().click();
  let layout = dropPanelOnMainEdge(createDefaultLayoutState(), 'plan', 'right');
  await use(layout);
  await edit();
  let names = await removals('Plan');
  check('one Panel in a Tile: one entry', names.join() === 'Remove Plan', names.join());
  await shot('remove-one.png');
  await page.keyboard.press('Escape');

  const tileOf = (node, panel) =>
    node.kind === 'tile'
      ? node.section.items.includes(panel) && node.id
      : node.children.map((child) => tileOf(child, panel)).find(Boolean);
  const planTile = (l) => tileOf(l.mainTiles, 'plan');
  layout = dropPanelOnTile(layout, 'usage', planTile(layout), 'center');
  await use(layout);
  await edit();
  names = await removals('Usage');
  check('two: both', names.join() === 'Remove Usage,Remove Tile with both Panels', names.join());
  await page.keyboard.press('Escape');

  layout = dropPanelOnTile(layout, 'steps', planTile(layout), 'center');
  await use(layout);
  await edit();
  names = await removals('Steps');
  check(
    'three: all 3',
    names.join() === 'Remove Steps,Remove Tile with all 3 Panels',
    names.join(),
  );
  await shot('remove-three.png');
  await page.getByRole('menuitem', { name: 'Remove Tile with all 3 Panels' }).click();
  await page.locator('[data-layout-tab="steps"]').waitFor({ state: 'detached' });
  check('the Tile is gone', (await page.locator('[data-layout-tab="plan"]').count()) === 0);

  // A Floating counts the Panels of all its sections.
  const places = { width: viewport.width, height: viewport.height };
  layout = showPanelInFloating(createDefaultLayoutState(), 'plan', 'new', places);
  const floatingId = layout.floatings.at(-1).id;
  layout = showPanelInFloating(layout, 'usage', floatingId, places);
  layout = showPanelInFloating(layout, 'running-processes', floatingId, places);
  await use(layout);
  await edit();
  const floating = page.getByRole('dialog', { name: /^Floating: Plan/ });
  await floating
    .getByRole('button', { name: / options$/ })
    .first()
    .click();
  names = await removeEntries('Floating');
  check('a Floating says how many', names[1] === 'Remove Floating with all 3 Panels', names.join());
  await shot('remove-floating.png');
  await page.getByRole('menuitem', { name: /^Remove Floating/ }).click();
  await floating.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Exit', exact: true }).first().click();

  // 4. Running Processes, narrow and wide. The window is wide enough for a Tile of 520.
  await page.setViewportSize({ width: 1900, height: 900 });
  await use(dropPanelOnMainEdge(createDefaultLayoutState(), 'running-processes', 'right'));
  const name = page.getByText('npm run dev -- --host', { exact: true });
  await name.waitFor();
  const narrow = async (width) => {
    // The Panel's own box, made narrower: how a Tile gets its width is not what is tested here.
    await name.evaluate((el, wide) => {
      let box = el;
      while (!box.querySelector('.sink-soft-edges')) box = box.parentElement;
      box.style.width = `${wide}px`;
    }, width);
  };
  const columns = () =>
    page.locator('.sink-column-edge').evaluateAll((edges) => {
      const header = edges[0].parentElement.parentElement;
      const wide = (el) => Math.round(el.getBoundingClientRect().width);
      const left = (el) => Math.round(el.getBoundingClientRect().left);
      const rows = [...header.nextElementSibling.children];
      return {
        name: wide(header.children[0]),
        port: wide(header.children[1]),
        ram: wide(header.children[2]),
        lined: rows.every((r) =>
          [1, 2].every((i) => {
            const cell = r.children[i];
            return left(cell) === left(header.children[i]);
          }),
        ),
        inside: header.scrollWidth <= header.clientWidth,
        ramCut: rows.some((r) => r.children[2].scrollWidth > r.children[2].clientWidth),
      };
    });
  const drag = async (which, by) => {
    const box = await page.getByRole('separator', { name: `Resize ${which} column` }).boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + by, y, { steps: 5 });
    await page.mouse.up();
  };
  await narrow(300);
  await shot('processes-narrow.png');
  let now = await columns();
  check('narrow: the name keeps its room', now.name >= 88, JSON.stringify(now));
  check('narrow: nothing sticks out', now.inside && now.lined && !now.ramCut, JSON.stringify(now));
  await narrow(520);
  const before = await columns();
  check(
    'wide: the name has the most room',
    before.name > before.port + before.ram,
    JSON.stringify(before),
  );
  await drag('Port', -40);
  now = await columns();
  check(
    'Port gets wider, the name gives',
    now.port === before.port + 40 && now.name === before.name - 40,
    JSON.stringify([before, now]),
  );
  await drag('RAM', -30);
  now = await columns();
  check(
    'RAM gets wider, Port keeps its width',
    now.ram === before.ram + 30 && now.port === before.port + 40,
    JSON.stringify([before, now]),
  );
  check('the rows follow the heading', now.lined && now.inside, JSON.stringify(now));
  await shot('processes-dragged.png');
  await drag('Port', -2000);
  now = await columns();
  check(
    'dragged too far: the name keeps its room',
    now.name >= 88 && now.inside,
    JSON.stringify(now),
  );
  await drag('Port', 2000);
  now = await columns();
  check(
    'dragged the other way: Port keeps its button',
    now.port >= 68 && now.inside,
    JSON.stringify(now),
  );
  await narrow(300);
  await drag('RAM', -500);
  now = await columns();
  check(
    'narrow and dragged: still in order',
    now.name >= 88 && now.inside && now.lined,
    JSON.stringify(now),
  );
  await page.reload();
  await name.waitFor();
  await narrow(520);
  const kept = await columns();
  check('a reload keeps the widths', kept.ram === now.ram, JSON.stringify([now, kept]));
  await page.getByRole('separator', { name: 'Resize Port column' }).dblclick();
  await page.getByRole('separator', { name: 'Resize RAM column' }).dblclick();
  now = await columns();
  check(
    'a double-click brings back the first widths',
    now.port === before.port && now.ram === before.ram,
    JSON.stringify([before, now]),
  );
} catch (error) {
  failures.push(String(error));
  console.log('FAIL', error);
  if (process.env.SHOTS)
    await page?.screenshot({ path: path.join(process.env.SHOTS, 'failed.png') });
} finally {
  await browser.close();
}
console.log(`${checks} checks, ${failures.length} failed`);
if (failures.length) process.exit(1);
