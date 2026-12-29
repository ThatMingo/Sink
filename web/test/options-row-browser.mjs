// In Edit Layout mode the options button of a Panel alone in its place shares the row of the Panel's title: nothing in
// the Panel moves down, and the button covers nothing (owner, 2026-12-28).
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/options-row-browser.mjs
// PLACE: tile, narrowTile, rightBar or floating, one of them per run (without it, all).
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
  dropPanelOnContainer,
  dropPanelOnTile,
  removePanelFromLayout,
  showPanelInFloating,
  updateContainerConfig,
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
fs.mkdirSync(projectDir, { recursive: true });
const inRepository = fs.existsSync(path.join(projectDir, '.git'));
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
let projectId = null;
const use = async (layout) => {
  await page.goto('about:blank');
  const saved = (await (await page.request.get(base + '/api/bootstrap')).json()).layout;
  const answer = await page.request.put(base + '/api/layout', {
    data: {
      layout: {
        ...layout,
        activeProjectId: projectId,
        expandedProjectIds: [projectId],
        activeSessionId: saved.activeSessionId ?? null,
      },
      baseRevision: saved.revision,
      saveId: `row${Date.now()}`,
    },
  });
  if (!answer.ok()) throw new Error(`the layout was not saved: ${answer.status()}`);
  await page.goto(base);
  await main.waitFor();
  await page.waitForTimeout(500);
};

/** The section that shows this Panel, by the section's id: where its first words are, and what its corner button covers. */
const look = (sectionId) =>
  page.evaluate((sectionId) => {
    const section = document.querySelector(`[data-section-id="${sectionId}"]`);
    if (!section || section.dataset.collapsed) return null;
    // The section's own button: the Code Editor has another one with the same name.
    const button = section.querySelector(':scope > span > button[aria-label$=" options"]');
    const shown = (el) => {
      const style = getComputedStyle(el);
      return style.visibility !== 'hidden' && Number(style.opacity) > 0;
    };
    /** The part of a box that no scrolling or clipping parent cuts off. */
    const cut = (box, el) => {
      let { left, top, right, bottom } = box;
      for (let p = el; p && p !== section.parentElement; p = p.parentElement) {
        if (!/(auto|scroll|hidden|clip)/.test(getComputedStyle(p).overflow)) continue;
        const b = p.getBoundingClientRect();
        left = Math.max(left, b.left);
        top = Math.max(top, b.top);
        right = Math.min(right, b.right);
        bottom = Math.min(bottom, b.bottom);
      }
      return right - left > 0.5 && bottom - top > 0.5 ? { left, top, right, bottom } : null;
    };
    const parts = [];
    const walker = document.createTreeWalker(section, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!node.data.trim() || el.closest('style') || button?.contains(el) || !shown(el)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        const box = cut(rect, el);
        if (box) parts.push({ name: node.data.trim().slice(0, 30), box });
      }
    }
    const words = parts.length ? Math.min(...parts.map(({ box }) => box.top)) : null;
    const first = parts.find(({ box }) => box.top === words)?.box ?? null;
    for (const el of section.querySelectorAll('button, input, textarea, [role=tab]')) {
      if (el === button || !shown(el) || /^Close /.test(el.ariaLabel ?? '')) continue;
      const box = cut(el.getBoundingClientRect(), el);
      if (box) parts.push({ name: el.ariaLabel || el.textContent, box });
    }
    if (!button) return { words, button: null };
    const b = button.getBoundingClientRect();
    const covered = parts
      .filter(
        ({ box }) =>
          box.left < b.right - 0.5 &&
          box.right > b.left + 0.5 &&
          box.top < b.bottom - 0.5 &&
          box.bottom > b.top + 0.5,
      )
      .map(({ name }) => name);
    const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
    return {
      words,
      button: true,
      // How far the button's middle is from the middle of the first words.
      off: first ? Math.abs((first.top + first.bottom) / 2 - (b.top + b.bottom) / 2) : null,
      covered: button.contains(hit) ? covered.join(', ') : 'the button itself is covered',
    };
  }, sectionId);

const enter = async () => {
  await page.keyboard.press('Alt+Shift+E');
  await page.locator('[data-edit-mode="true"]').first().waitFor();
  await page.waitForTimeout(250);
};
const leave = async () => {
  await page.getByRole('button', { name: 'Exit', exact: true }).first().click();
  await page.locator('[data-edit-mode="true"]').first().waitFor({ state: 'detached' });
  await page.waitForTimeout(250);
};
const sectionOf = (layout, id) =>
  [
    ...Object.values(layout.containers).flatMap((c) => c.sections),
    ...layout.floatings.flatMap((f) => f.sections),
  ].find((s) => s.items.includes(id))?.id;
/** The titled Panels: the ones whose first row is a title. */
const TITLED = new Set([
  'plan',
  'steps',
  'approvals',
  'changed-files',
  'agent-activity',
  'server-stats',
  'usage',
  'git',
  'run',
  'test',
]);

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
  await use(createDefaultLayoutState());
  await page.locator('textarea').first().fill('hello');
  await page.keyboard.press('Enter');
  await page.getByText('Fake answer to: hello').first().waitFor();

  const panels = ACTIVE_PANEL_IDS.filter((id) => {
    const meta = PANEL_REGISTRY[id];
    return meta.available && !meta.iconOnly && !meta.inlineEditControls;
  });
  const places = {
    tile: (id) =>
      id === 'chat'
        ? createDefaultLayoutState()
        : dropPanelOnTile(
            removePanelFromLayout(createDefaultLayoutState(), id),
            id,
            'tile-chat',
            'right',
          ),
    rightBar: (id) =>
      dropPanelOnContainer(
        updateContainerConfig(removePanelFromLayout(createDefaultLayoutState(), id), 'rightBar', {
          enabled: true,
          visible: true,
        }),
        id,
        'rightBar',
        { kind: 'insert-section', index: 0 },
      ),
    floating: (id) =>
      showPanelInFloating(createDefaultLayoutState(), id, 'new', { width: 1440, height: 900 }),
  };
  places.narrowTile = places.tile;
  const looked = {};
  for (const [place, build] of Object.entries(places)) {
    if (process.env.PLACE && process.env.PLACE !== place) continue;
    // Edit Layout shows the hidden Tiles too: only a big window leaves every Tile room to show its Panel in full.
    await page.setViewportSize({ width: place === 'tile' ? 2800 : 1440, height: 900 });
    looked[place] = 0;
    for (const id of panels) {
      const name = `${id} in a ${place}`;
      await use(build(id));
      const saved = (await (await page.request.get(base + '/api/bootstrap')).json()).layout;
      const label = PANEL_REGISTRY[id].label;
      const sectionId =
        place === 'tile' || place === 'narrowTile'
          ? await main
              .getByRole('button', { name: `Close ${label}`, exact: true })
              .evaluate((el) => el.closest('[data-section-id]').dataset.sectionId)
          : sectionOf(saved, id);
      const before = await look(sectionId);
      check(`${name}: no options button outside Edit Layout`, !before?.button);
      await enter();
      const during = await look(sectionId);
      if (process.env.SHOTS)
        await page
          .locator(`[data-section-id="${sectionId}"]`)
          .screenshot({ path: path.join(process.env.SHOTS, `${place}-${id}.png`) });
      if (before && during) {
        looked[place] += 1;
        check(`${name}: has its options button`, during.button === true);
        check(`${name}: the button covers nothing`, during.covered === '', during.covered);
        // In a very narrow Tile the Git Panel's five buttons leave no room for the branch's name.
        const noRoom = place === 'narrowTile' && id === 'git' && inRepository;
        if (TITLED.has(id) && !noRoom) {
          check(
            `${name}: the title stays where it was`,
            Math.abs(before.words - during.words) < 0.6,
            `${before.words} -> ${during.words}`,
          );
          check(`${name}: title and button share a row`, during.off < 4, `${during.off} apart`);
        }
      }
      await leave();
      const after = await look(sectionId);
      check(`${name}: as before afterwards`, before?.words === after?.words);
    }
  }
  for (const [place, count] of Object.entries(looked))
    check(
      `${place}: enough Panels shown in full`,
      count >= panels.length - { tile: 0, floating: 0, rightBar: 3, narrowTile: 4 }[place],
      `${count} of ${panels.length}`,
    );

  // A right-click on something with a menu of its own opens the Panel's options in Edit Layout mode, and only those.
  await use(createDefaultLayoutState());
  const project = page
    .locator('[data-section-id="sec-sidebar-projects"]')
    .getByText('hello')
    .first();
  const options = page.getByRole('menu', { name: 'Panel options' });
  await project.click({ button: 'right' });
  await page.waitForTimeout(200);
  check('right-click outside Edit Layout: its own menu', (await options.count()) === 0);
  check('right-click outside Edit Layout: one menu', (await page.getByRole('menu').count()) === 1);
  await page.keyboard.press('Escape');
  await enter();
  await project.click({ button: 'right' });
  // The menu is loaded the first time it opens.
  await options.waitFor();
  await page.waitForTimeout(200);
  check("right-click in Edit Layout: the Panel's options", (await options.count()) === 1);
  check('right-click in Edit Layout: one menu', (await page.getByRole('menu').count()) === 1);
  await page.keyboard.press('Escape');
  await leave();

  // With tabs, the button sits in the tabs' row and covers no tab.
  await use(dropPanelOnTile(createDefaultLayoutState(), 'plan', 'tile-chat', 'center'));
  await enter();
  const tabs = await main
    .getByRole('tab', { name: 'Plan', exact: true })
    .last()
    .evaluate((el) => el.closest('[data-section-id]').dataset.sectionId);
  const button = await look(tabs);
  check('tabs: the button covers nothing', button.covered === '', button.covered);
} catch (error) {
  failed += 1;
  console.log('FAIL', error);
} finally {
  await page.request.post(base + '/api/layout/reset', { data: {} }).catch(() => {});
  if (projectId) await page.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  await browser.close();
}
console.log(`${checks - failed}/${checks} checks passed`);
process.exit(failed ? 1 : 0);
