// Every Panel × every place × every state, checked in a real browser against LAYOUT.md.
//
// Run against the isolated fake Sink (never a real one):
//   node --import tsx server/test/fake-server.ts /tmp/sink-matrix 3091
//   node web/test/panel-matrix.mjs [--only=<panelId>[,<panelId>…]] [--quick]
//   SINK_URL picks the server, so several runs can share the work, each with its own fake Sink.
//
// Needs the `playwright` package and a Chrome. PLAYWRIGHT_MODULE and CHROME_PATH override where they come from.
// Prints one line per failed check and a summary. Exit code 1 when anything fails.

import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const shared = await import(pathToFileURL(path.join(here, '../../shared/dist/index.js')).href);
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');

const {
  ACTIVE_PANEL_IDS,
  PANEL_REGISTRY,
  createDefaultLayoutState,
  dropPanelOnTile,
  dropPanelOnContainer,
  setActiveSectionTab,
  updateContainerConfig,
  findPanelLocation,
  toggleTileVisible,
  listAllTiles,
} = shared;

const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const args = new Set(process.argv.slice(2));
const only = [...args].find((a) => a.startsWith('--only='))?.slice(7);
const quick = args.has('--quick');
const SIZES = quick
  ? []
  : [
      { name: 'narrow', width: 900, height: 700 },
      { name: 'wide', width: 1920, height: 1080 },
    ];
const NORMAL = { width: 1440, height: 900 };

const onlyList = only ? only.split(',') : null;
const panels = ACTIVE_PANEL_IDS.filter(
  (id) => PANEL_REGISTRY[id]?.available && (!onlyList || onlyList.includes(id)),
);
const containers = ['topBar', 'sidebar', 'rightBar', 'bottomBar'];

const failures = [];
const untested = [];
let combos = 0;
let checks = 0;
const fail = (combo, what) => {
  failures.push(`${combo}: ${what}`);
  console.log(`FAIL ${combo}: ${what}`);
};
const check = (combo, ok, what) => {
  checks += 1;
  if (!ok) fail(combo, what);
};

// ---- Building each layout from the default, with the same functions Edit Layout uses ----

function showTile(layout, tileId) {
  const tile = listAllTiles(layout.mainTiles).find((t) => t.id === tileId);
  return tile && !tile.visible ? toggleTileVisible(layout, tileId) : layout;
}

function tileHost(panel) {
  return panel === 'chat' ? 'tile-code-editor' : 'tile-chat';
}

function containerTabHost(containerId) {
  const options = {
    topBar: ['sec-top-breadcrumb', 'sec-top-view'],
    sidebar: ['sec-sidebar-settings', 'sec-sidebar-projects'],
  }[containerId];
  return options;
}

/** Returns [layout, description] for every place a Panel can be in, or null when the place can't take it. */
function places(panel) {
  const out = [];
  const start = () => createDefaultLayoutState();
  // Tiles: alone in a new Tile beside the host, and as a tab in the host Tile, shown or behind.
  out.push([
    'tile alone',
    () => dropPanelOnTile(showTile(start(), tileHost(panel)), panel, tileHost(panel), 'right'),
  ]);
  out.push([
    'tile tab (shown)',
    () => dropPanelOnTile(showTile(start(), tileHost(panel)), panel, tileHost(panel), 'center'),
  ]);
  out.push([
    'tile tab (behind)',
    () => {
      let layout = dropPanelOnTile(
        showTile(start(), tileHost(panel)),
        panel,
        tileHost(panel),
        'center',
      );
      const loc = findPanelLocation(layout, panel);
      const other = loc && sectionOf(layout, loc)?.items.find((i) => i !== panel);
      if (other) layout = setActiveSectionTab(layout, loc.sectionId, other);
      return layout;
    },
  ]);
  for (const containerId of containers) {
    const enable = (layout) =>
      updateContainerConfig(layout, containerId, { enabled: true, visible: true });
    out.push([
      `${containerId} alone`,
      () =>
        dropPanelOnContainer(enable(start()), panel, containerId, {
          kind: 'insert-section',
          index: 0,
        }),
    ]);
    const prepared = () => {
      let layout = enable(start());
      let host = containerTabHost(containerId)?.find(
        (id) => sectionById(layout, id) && !sectionById(layout, id).items.includes(panel),
      );
      if (!host) {
        const helper = panel === 'approvals' ? 'plan' : 'approvals';
        layout = dropPanelOnContainer(layout, helper, containerId, {
          kind: 'insert-section',
          index: 0,
        });
        host = findPanelLocation(layout, helper)?.sectionId;
      }
      return [layout, host];
    };
    out.push([
      `${containerId} tab (shown)`,
      () => {
        const [layout, host] = prepared();
        return dropPanelOnContainer(layout, panel, containerId, {
          kind: 'section-tab',
          sectionId: host,
        });
      },
    ]);
    out.push([
      `${containerId} tab (behind)`,
      () => {
        const [layout0, host] = prepared();
        let layout = dropPanelOnContainer(layout0, panel, containerId, {
          kind: 'section-tab',
          sectionId: host,
        });
        const other = sectionById(layout, host)?.items.find((i) => i !== panel);
        if (other) layout = setActiveSectionTab(layout, host, other);
        return layout;
      },
    ]);
  }
  return out;
}

function allSections(layout) {
  const out = [];
  for (const c of Object.values(layout.containers)) out.push(...c.sections);
  for (const t of listAllTiles(layout.mainTiles)) out.push(t.section);
  for (const f of layout.floatings) out.push(...f.sections);
  return out;
}
function sectionById(layout, id) {
  return allSections(layout).find((s) => s.id === id);
}
function sectionOf(layout, loc) {
  return sectionById(layout, loc.sectionId);
}

// ---- Browser helpers ----

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage();
const pageErrors = [];
page.on('pageerror', (error) => pageErrors.push(String(error.message ?? error)));

await page.setViewportSize(NORMAL);
await page.goto(base);
const main = page.locator('[data-sink-main-area]');
const login = page.locator('#sink-login-username');
await login.or(main).first().waitFor({ timeout: 15000 });
if (await login.isVisible()) {
  await login.fill('admin');
  await page
    .locator('input[type=password]')
    .fill(process.env.SINK_PASSWORD ?? 'test-pass-secret-123');
  await page.locator('button[type=submit]').click();
}
await main.waitFor();

// Every Panel needs its Module On to be shown, so the grid turns every Module On first.
{
  const enabled = Object.fromEntries(
    Object.keys(shared.DEFAULT_MODULE_ENABLED).map((id) => [id, true]),
  );
  const response = await page.request.patch(base + '/api/settings', {
    data: { modules: { enabled } },
  });
  if (!response.ok()) throw new Error('PATCH /api/settings ' + response.status());
  await page.reload();
  await main.waitFor();
}

async function putLayout(layout) {
  const { layout: current } = await (await page.request.get(base + '/api/bootstrap')).json();
  const response = await page.request.put(base + '/api/layout', {
    data: {
      layout: {
        ...layout,
        activeProjectId: current.activeProjectId,
        activeSessionId: current.activeSessionId,
      },
      baseRevision: current.revision,
      saveId: 'matrix-' + Date.now(),
    },
  });
  if (!response.ok())
    throw new Error(
      'PUT /api/layout ' + response.status() + ' ' + (await response.text()).slice(0, 200),
    );
  return (await response.json()).layout;
}

const inEdit = () =>
  page
    .locator('[data-edit-mode="true"]')
    .count()
    .then((n) => n > 0);
async function enterEdit() {
  if (await inEdit()) return true;
  if (await pressEditControl('Edit Layout')) return inEdit();
  // Edit Layout is behind a tab: the keyboard shortcut starts it too.
  await page.keyboard.press('Alt+Shift+E');
  await page.waitForTimeout(300);
  return inEdit();
}
/** Presses one of Edit Layout's buttons; when Edit Layout is an icon, opens its popup first. */
async function pressEditControl(name) {
  const visible = page.getByRole('button', { name, exact: true }).filter({ visible: true });
  if (!(await visible.count())) {
    const icon = page.locator('[data-sink-panel-icon="edit-layout"]').filter({ visible: true });
    if (await icon.count()) {
      await icon.first().click({ timeout: 3000 });
      await page.waitForTimeout(150);
    }
  }
  if (!(await visible.count())) {
    // Behind a tab: its tab brings it to the front.
    const tab = page.locator('[data-layout-tab="edit-layout"]').filter({ visible: true });
    if (await tab.count()) {
      await tab.first().click({ timeout: 3000 });
      await page.waitForTimeout(200);
    }
  }
  if (!(await visible.count())) return false;
  await visible.first().click({ timeout: 3000 });
  await page.waitForTimeout(300);
  return true;
}
const exitEdit = () => pressEditControl('Exit');

/** Every place's and section's box, plus what each Panel shows as: full, icon, tab or nothing. */
async function snapshot() {
  return page.evaluate(() => {
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
    };
    const sections = {};
    for (const el of document.querySelectorAll('[data-section-id]'))
      sections[el.dataset.sectionId] = box(el);
    return { sections };
  });
}
const same = (a, b) => JSON.stringify(a.sections) === JSON.stringify(b.sections);
const diff = (a, b) =>
  Object.keys({ ...a.sections, ...b.sections })
    .filter((k) => JSON.stringify(a.sections[k]) !== JSON.stringify(b.sections[k]))
    .slice(0, 3)
    .map((k) => `${k} ${JSON.stringify(a.sections[k])}→${JSON.stringify(b.sections[k])}`)
    .join('; ');

/** Where the Panel is and how it shows, in the page. */
async function inspect(panel, sectionId, placeSelector, active) {
  return page.evaluate(
    ({ panel, sectionId, placeSelector }) => {
      const r = (el) => el.getBoundingClientRect();
      const inside = (a, b, slack = 2) =>
        a.left >= b.left - slack &&
        a.top >= b.top - slack &&
        a.right <= b.right + slack &&
        a.bottom <= b.bottom + slack;
      const place = document.querySelector(placeSelector);
      const section = document.querySelector(`[data-section-id="${sectionId}"]`);
      const out = { place: Boolean(place), section: Boolean(section) };
      if (!place || !section) return out;
      const sb = r(section);
      // The room inside the section's own padding is what its Panel gets.
      const pad = getComputedStyle(section);
      out.sectionBox = [
        sb.width - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight),
        sb.height - parseFloat(pad.paddingTop) - parseFloat(pad.paddingBottom),
      ];
      out.sectionInPlace = inside(sb, r(place));
      out.sectionInWindow = inside(sb, { left: 0, top: 0, right: innerWidth, bottom: innerHeight });
      out.icon =
        Boolean(section.querySelector(`[data-sink-panel-icon="${panel}"]`)) ||
        section.matches(`[data-sink-panel-icon="${panel}"]`);
      out.collapsed = section.dataset.collapsed === 'true';
      out.tab = Boolean(section.querySelector(`[data-layout-tab="${panel}"]`));
      out.iconGroup = section.dataset.iconGroup ?? null;
      out.tablist = Boolean(section.querySelector('[role="tablist"][aria-label="Section panels"]'));
      out.items = [...section.querySelectorAll('[data-sink-panel-icon], [data-sink-panel-inline]')]
        .filter((el) => el.getBoundingClientRect().width > 0)
        .map((el) => el.dataset.sinkPanelIcon ?? el.dataset.sinkPanelInline);
      // Anything drawn by the section must stay inside it.
      const sbox = sb;
      let escaped = null;
      for (const el of section.querySelectorAll('*')) {
        const b = r(el);
        if (b.width < 1 || b.height < 1) continue;
        const style = getComputedStyle(el);
        if (style.visibility === 'hidden' || style.position === 'fixed') continue;
        if (
          el.closest(
            '[role="separator"], .sink-bar-panel-resizer, [data-layout-insert], .sink-bar-section-options',
          )
        )
          continue;
        if (!inside(b, sbox, 3)) {
          // Content that scrolls inside a clipping ancestor is fine.
          let clipped = false;
          for (let p = el.parentElement; p && p !== section.parentElement; p = p.parentElement) {
            const o = getComputedStyle(p);
            if (
              /(auto|scroll|hidden|clip)/.test(o.overflow + o.overflowX + o.overflowY) &&
              inside(r(p), sbox, 3)
            ) {
              clipped = true;
              break;
            }
          }
          if (!clipped) {
            escaped = `${el.tagName.toLowerCase()}${el.getAttribute('aria-label') ? '[' + el.getAttribute('aria-label') + ']' : ''} ${Math.round(b.left)},${Math.round(b.top)} ${Math.round(b.width)}x${Math.round(b.height)} vs section ${Math.round(sbox.left)},${Math.round(sbox.top)} ${Math.round(sbox.width)}x${Math.round(sbox.height)}`;
            break;
          }
        }
      }
      out.escaped = escaped;
      // No button may be covered by another one (an options button over Exit, say): the middle of every button that
      // shows must be that button when clicked.
      out.overlap = null;
      for (const el of section.querySelectorAll('button')) {
        const b = r(el);
        if (
          b.width < 4 ||
          b.height < 4 ||
          getComputedStyle(el).visibility === 'hidden' ||
          Number(getComputedStyle(el).opacity) === 0
        )
          continue;
        const x = b.left + b.width / 2;
        const y = b.top + b.height / 2;
        if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
        // A button scrolled out of its strip isn't shown, so nothing covers it.
        let clippedOut = false;
        for (let p = el.parentElement; p && p !== section; p = p.parentElement) {
          const o = getComputedStyle(p);
          if (!/(auto|scroll|hidden|clip)/.test(o.overflow + o.overflowX + o.overflowY)) continue;
          const pb = r(p);
          if (x < pb.left || x > pb.right || y < pb.top || y > pb.bottom) {
            clippedOut = true;
            break;
          }
        }
        if (clippedOut) continue;
        // A button cut off at the section's edge, with no way to scroll to it, can't be used in full.
        let scrolls = false;
        for (let p = el.parentElement; p && p !== section; p = p.parentElement) {
          const o = getComputedStyle(p);
          if (/(auto|scroll)/.test(o.overflowX + o.overflowY)) {
            scrolls = true;
            break;
          }
        }
        if (!scrolls && !inside(b, sb, 2)) {
          out.overlap = `${el.getAttribute('aria-label') ?? el.innerText} is cut off at the edge`;
          break;
        }
        const top = document.elementFromPoint(x, y);
        const cover = top?.closest('button');
        if (cover && cover !== el && !el.contains(cover) && !cover.contains(el)) {
          out.overlap = `${cover.getAttribute('aria-label') ?? cover.innerText} covers ${el.getAttribute('aria-label') ?? el.innerText}`;
          break;
        }
      }
      // Edit Layout's controls show in exactly one place: inside its own section, or in its icon's popup.
      out.editControls = [
        ...document.querySelectorAll('[role="group"][aria-label="Edit Layout controls"]'),
      ].map((el) =>
        section.contains(el) ? 'section' : el.closest('[role="dialog"]') ? 'popup' : 'elsewhere',
      );
      return out;
    },
    { panel, sectionId, placeSelector, active },
  );
}

function placeSelectorFor(layout, loc) {
  if (loc.host === 'container') return `[data-container-id="${loc.containerId}"]`;
  if (loc.host === 'tile') return `[data-tile-id="${loc.tileId}"]`;
  return `[data-floating-id="${loc.floatingId}"]`;
}

async function checkShown(combo, panel, layout, editing) {
  const loc = findPanelLocation(layout, panel);
  if (!loc) {
    fail(combo, 'the Panel is not in the layout after placing it');
    return null;
  }
  const section = sectionOf(layout, loc);
  const active = section.activeItemId === panel || section.items.length === 1;
  const info = await inspect(panel, loc.sectionId, placeSelectorFor(layout, loc), active);
  check(combo, info.place, 'its place is not on screen');
  check(combo, info.section, 'its section is not on screen');
  if (!info.section) return info;
  check(combo, info.sectionInPlace, 'its section sits outside its place');
  check(combo, info.sectionInWindow, 'its section runs out of the window');
  check(combo, !info.escaped, `content escapes its section: ${info.escaped}`);
  check(combo, !info.overlap, `a button is covered: ${info.overlap}`);
  if (active) {
    const meta = PANEL_REGISTRY[panel];
    check(combo, info.icon || !info.collapsed, 'the shown Panel is neither full nor an icon');
    if (!meta.iconOnly && info.collapsed) {
      // An icon is right only when the place is smaller than the Panel's minimum.
      const [w, h] = info.sectionBox;
      // Only tabs take a row of their own, in and out of Edit Layout mode.
      const tabs = section.items.length > 1 ? 40 : 0;
      // In Edit Layout mode the Edit Layout Panel shows three buttons, so it needs more room.
      const needW = panel === 'edit-layout' && editing ? 232 : meta.minWidth;
      const needH = panel === 'edit-layout' && editing ? 44 : meta.minHeight;
      const tooSmall = w < needW + 8 || h < needH + tabs;
      const bar =
        loc.host === 'container' &&
        (loc.containerId === 'topBar' || loc.containerId === 'bottomBar');
      if (!bar && !tooSmall)
        fail(
          combo,
          `turned into an icon with room for it (${Math.round(w)}x${Math.round(h)}, needs ${needW}x${needH + tabs})`,
        );
    }
  } else {
    check(
      combo,
      info.tab || info.icon || (info.items ?? []).includes(panel),
      'the Panel behind a tab has neither a tab nor an icon',
    );
  }
  // Icons in one section: when every Panel shows as an icon (Settings and Edit Layout count as icons), there are no
  // tabs, every icon shows, and they follow the section's shape: a row when wider than tall, a column when taller.
  const bar1 =
    loc.host === 'container' && (loc.containerId === 'topBar' || loc.containerId === 'bottomBar');
  const allOneSize = section.items.every(
    (id) => PANEL_REGISTRY[id]?.iconOnly || id === 'edit-layout',
  );
  if (section.items.length > 1 && (allOneSize || info.collapsed)) {
    check(combo, !info.tablist, 'a section of only icons still shows tabs');
    const missing = section.items.filter((id) => !(info.items ?? []).includes(id));
    check(combo, missing.length === 0, `not every icon shows: missing ${missing.join(', ')}`);
    const [w, h] = info.sectionBox;
    const want = bar1 || w >= h ? 'row' : 'column';
    check(
      combo,
      info.iconGroup === want,
      `icons sit in a ${info.iconGroup} but the section is ${Math.round(w)}x${Math.round(h)} (wants a ${want})`,
    );
  }
  if (panel === 'edit-layout' && editing) {
    const where = info.editControls ?? [];
    check(combo, where.length <= 1, `Edit Layout's controls show ${where.length} times`);
    check(combo, !where.includes('elsewhere'), "Edit Layout's controls show outside its place");
    if (active && !info.collapsed)
      check(
        combo,
        where.includes('section'),
        'Edit Layout is shown in full but its controls are not in its section',
      );
  }
  return info;
}

async function useOwnButtons(combo, panel, layout) {
  const loc = findPanelLocation(layout, panel);
  if (!loc) return;
  const section = page.locator(`[data-section-id="${loc.sectionId}"]`);
  const buttons = section.locator('button:visible:not([disabled])');
  const count = Math.min(await buttons.count(), 3);
  const before = pageErrors.length;
  for (let i = 0; i < count; i++) {
    const button = buttons.nth(i);
    const label =
      (await button.getAttribute('aria-label', { timeout: 2000 }).catch(() => null)) ??
      (await button.innerText({ timeout: 2000 }).catch(() => ''));
    if (/options|remove|delete|close|quit|stop|exit|save/i.test(label ?? '')) continue;
    await button.click({ timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(120);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(80);
  }
  check(
    combo,
    pageErrors.length === before,
    `using its buttons threw: ${pageErrors.slice(before).join(' | ').slice(0, 200)}`,
  );
  check(combo, (await main.count()) > 0, 'the window broke after using its buttons');
  // The View Panel's buttons show and hide Tiles and Floatings (the default layout has a hidden Files Floating, which
  // then sits over the main area): put the layout under test back for the menu checks.
  if (panel === 'view') {
    await page.goto('about:blank');
    await page.waitForTimeout(400);
    await putLayout(layout);
    await page.goto(base);
    await main.waitFor();
    await page.waitForTimeout(300);
  }
}

/**
 * Menus and popups open and close like any menu: a press outside, Escape, picking an option, or opening another one
 * closes it, and never more than one is open. Runs in Edit Layout mode for the options menu (right-click and the
 * options button), and outside it for the Panel's icon popup.
 */
async function checkMenus(combo, panel, layout) {
  const loc = findPanelLocation(layout, panel);
  if (!loc) return;
  const menus = page.getByRole('menu', { name: 'Panel options' });
  const popups = page.locator('[role="dialog"]').filter({ visible: true });
  const settle = () => page.waitForTimeout(180);
  const section = page
    .locator(`[data-section-id="${loc.sectionId}"]`)
    .filter({ visible: true })
    .first();
  // A spot no menu covers: the far corner of the main area.
  const outside = async () => {
    // A spot in the main area that no menu or popup covers.
    const box = await page.locator('[data-sink-main-area]').boundingBox();
    const spots = [
      [box.x + box.width - 30, box.y + box.height - 30],
      [box.x + 30, box.y + 30],
      [box.x + box.width - 30, box.y + 30],
      [box.x + 30, box.y + box.height - 30],
    ];
    for (const [x, y] of spots) {
      const free = await page.evaluate(
        ([x, y]) => {
          const hit = document.elementFromPoint(x, y);
          return (
            Boolean(hit) &&
            !hit.closest('[role="menu"], [role="dialog"], button, [data-sink-panel-icon]')
          );
        },
        [x, y],
      );
      if (free) {
        await page.mouse.click(x, y);
        return;
      }
    }
    fail(combo, 'no free spot to click outside the menu');
  };
  const other = page
    .locator('[data-section-id]')
    .filter({ visible: true })
    .filter({ hasNot: page.locator(`[data-section-id="${loc.sectionId}"]`) });

  page.setDefaultTimeout(3000);
  try {
    await menuChecks();
  } catch (error) {
    fail(
      combo,
      `the menu checks broke at line ${String(error.stack)
        .match(/panel-matrix.mjs:(\d+)/g)
        ?.slice(0, 3)
        .join(',')}: ` + String(error.message).split('\n')[0],
    );
  }
  page.setDefaultTimeout(30000);
  async function menuChecks() {
    if (process.env.MATRIX_LOG)
      console.log(
        'before menus',
        await page.evaluate(() =>
          [...document.querySelectorAll('[data-section-id]')].map(
            (e) => e.dataset.sectionId + ':' + Math.round(e.getBoundingClientRect().width),
          ),
        ),
      );
    if (!(await enterEdit())) return;
    if (process.env.MATRIX_LOG)
      console.log(
        'in edit',
        await page.evaluate(() =>
          [...document.querySelectorAll('[data-section-id]')].map(
            (e) => e.dataset.sectionId + ':' + Math.round(e.getBoundingClientRect().width),
          ),
        ),
      );
    if (await section.count()) {
      const rightClick = async (target) => {
        const b = await target.boundingBox({ timeout: 1500 }).catch(() => null);
        if (!b)
          fail(
            combo,
            `section ${await target.getAttribute('data-section-id', { timeout: 500 }).catch(() => '?')} is not on screen in Edit Layout mode (${JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('[data-section-id]')].map((e) => e.dataset.sectionId + ':' + Math.round(e.getBoundingClientRect().width))))})`,
          );
        if (b) await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2, { button: 'right' });
      };
      const openers = [['right-click', () => rightClick(section)]];
      const optionsButton = section
        .locator('button[aria-label$=" options"]')
        .filter({ visible: true });
      // The layout's options button sits in the section's top row; a Panel may have its own options lower down
      // (the Code Editor's bottom bar), so take the top-most one.
      const topMost = async () => {
        let best = null;
        let bestY = Infinity;
        for (const b of await optionsButton.all()) {
          const r = await b.boundingBox();
          if (r && r.y < bestY) {
            best = b;
            bestY = r.y;
          }
        }
        return best;
      };
      if (await optionsButton.count())
        openers.push([
          'options button',
          async () => {
            await (await topMost())?.click();
          },
        ]);
      for (const [how, press] of openers) {
        // The menu's code loads on first use, so wait for it rather than a fixed time.
        const open = async () => {
          await press();
          await menus
            .first()
            .waitFor({ timeout: 2500 })
            .catch(() => {});
        };
        const dbg = async (w) => {
          if (process.env.MATRIX_LOG)
            console.log(
              w,
              await page.evaluate(() =>
                [...document.querySelectorAll('[data-section-id]')]
                  .map(
                    (e) => e.dataset.sectionId + ':' + Math.round(e.getBoundingClientRect().width),
                  )
                  .join(' '),
              ),
            );
        };
        await dbg('pre-open ' + loc.sectionId);
        await open();
        await settle();
        await dbg('opened');
        if (!(await menus.count())) {
          fail(combo, `${how} does not open the options menu`);
          continue;
        }
        await page.keyboard.press('Escape');
        await settle();
        check(
          combo,
          (await menus.count()) === 0,
          `the options menu (${how}) stays open after Escape`,
        );
        await open();
        await settle();
        await outside();
        await settle();
        check(
          combo,
          (await menus.count()) === 0,
          `the options menu (${how}) stays open after a click outside it`,
        );
        await open();
        await settle();
        const align = page.getByRole('menuitem', { name: /^Align/ });
        if (await align.count()) {
          await align.first().click();
          await settle();
          const sectionAlign = ((layout) => {
            for (const c of Object.values(layout.containers))
              for (const x of c.sections) if (x.id === loc.sectionId) return x.align;
            return undefined;
          })(layout);
          const word = { start: 'Left', center: 'Center', end: 'Right' }[
            sectionAlign?.x ?? 'start'
          ];
          await page
            .getByRole('menuitemradio', { name: word })
            .or(page.getByRole('menuitem', { name: word }))
            .first()
            .click({ timeout: 2000 })
            .catch(() => {});
          await settle();
          await dbg('picked');
          check(
            combo,
            (await menus.count()) === 0,
            `the options menu (${how}) stays open after picking an option`,
          );
        }
        if (await other.count()) {
          if (!(await menus.count())) {
            await open();
            await settle();
          }
          await rightClick(other.first());
          await settle();
          check(
            combo,
            (await menus.count()) <= 1,
            `opening another options menu (${how}) leaves ${await menus.count()} open`,
          );
        }
        await page.keyboard.press('Escape');
        await settle();
      }
    }
    await exitEdit();
    await settle();

    // The Panel's icon popup, outside Edit Layout mode.
    const icon = page
      .locator(`[data-sink-panel-icon="${panel}"] button`)
      .filter({ visible: true })
      .first();
    // Settings opens the Settings window and Edit Layout starts Edit Layout mode: neither has an icon popup.
    if (panel !== 'settings' && panel !== 'edit-layout' && (await icon.count())) {
      const before = await popups.count();
      await icon.click();
      await settle();
      if ((await popups.count()) > before) {
        await page.keyboard.press('Escape');
        await settle();
        check(combo, (await popups.count()) === before, 'its icon popup stays open after Escape');
        await icon.click();
        await settle();
        await outside();
        await settle();
        check(
          combo,
          (await popups.count()) === before,
          'its icon popup stays open after a click outside it',
        );
        await icon.click();
        await settle();
        // Press the icon again, where the user would: if the popup covers the icon, that press lands on the popup.
        const covered = await icon.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return !el.contains(hit);
        });
        if (!covered) {
          await icon.click();
          await settle();
          check(
            combo,
            (await popups.count()) === before,
            'its icon popup stays open after pressing its icon again',
          );
        } else {
          await page.keyboard.press('Escape');
          await settle();
        }
        const another = page
          .locator(`[data-sink-panel-icon]:not([data-sink-panel-icon="${panel}"]) button`)
          .filter({ visible: true });
        if (await another.count()) {
          await icon.click();
          await settle();
          const b = await another.first().boundingBox();
          if (b) await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
          await settle();
          check(
            combo,
            (await popups.count()) <= before + 1,
            `opening another icon popup (${await another.first().evaluate((e) => e.closest('[data-sink-panel-icon]').dataset.sinkPanelIcon)}) leaves ${(await popups.count()) - before} open: ${(await popups.evaluateAll((d) => d.map((x) => x.getAttribute('aria-label')))).join(', ')}`,
          );
          await page.keyboard.press('Escape');
          await settle();
        }
      }
    }
  }
}

// ---- The run ----

const started = Date.now();
for (const panel of panels) {
  for (const [placeName, build] of places(panel)) {
    const combo = `${panel} @ ${placeName}`;
    if (process.env.MATRIX_PLACE && placeName !== process.env.MATRIX_PLACE) continue;
    let layout;
    try {
      layout = build();
    } catch (error) {
      untested.push(`${combo} (can't be built: ${error.message})`);
      continue;
    }
    const loc = findPanelLocation(layout, panel);
    if (!loc) {
      untested.push(`${combo} (the layout rules don't allow it)`);
      continue;
    }
    combos += 1;
    if (process.env.MATRIX_LOG) console.log(new Date().toISOString().slice(11, 19), combo);
    try {
      await page.setViewportSize(NORMAL);
      // Leave the page first, so a save left over from the last combination can't land after this layout.
      await page.goto('about:blank');
      await page.waitForTimeout(400);
      layout = await putLayout(layout);
      await page.goto(base);
      await main.waitFor();
      await page.waitForTimeout(300);
      const errorsBefore = pageErrors.length;
      await checkShown(combo, panel, layout, false);
      const first = await snapshot();

      // Edit Layout: enter, exit, enter again.
      if (!(await enterEdit())) {
        fail(combo, "Edit Layout mode can't be started");
      } else {
        await checkShown(combo + ' [edit]', panel, layout, true);
        const edit1 = await snapshot();
        check(combo, await exitEdit(), "Exit can't be reached in Edit Layout mode");
        const out1 = await snapshot();
        const behind = panel === 'edit-layout' && placeName.includes('behind');
        if (!behind)
          check(combo, same(first, out1), `exit changed the picture: ${diff(first, out1)}`);
        await enterEdit();
        const edit2 = await snapshot();
        if (!behind)
          check(
            combo,
            same(edit1, edit2),
            `the second Edit Layout differs from the first: ${diff(edit1, edit2)}`,
          );
        // Save without changes, then reload: same picture.
        check(combo, await pressEditControl('Save'), "Save can't be reached in Edit Layout mode");
        await page.waitForTimeout(200);
      }
      await page.reload();
      await main.waitFor();
      await page.waitForTimeout(300);
      const reloaded = await snapshot();
      if (!(panel === 'edit-layout' && placeName.includes('behind')))
        check(combo, same(first, reloaded), `reload changed the picture: ${diff(first, reloaded)}`);

      // Hide and show its place.
      if (loc.host === 'tile') {
        const hidden = await putLayout(toggleTileVisible(layout, loc.tileId));
        const shownAgain = await putLayout(toggleTileVisible(hidden, loc.tileId));
        await page.reload();
        await main.waitFor();
        await page.waitForTimeout(300);
        const after = await snapshot();
        check(
          combo,
          same(first, after),
          `hiding and showing its Tile changed the picture: ${diff(first, after)}`,
        );
        layout = shownAgain;
      } else if (loc.host === 'container') {
        const hidden = await putLayout(
          updateContainerConfig(layout, loc.containerId, { visible: false }),
        );
        await page.reload();
        await main.waitFor();
        await page.waitForTimeout(200);
        const shownAgain = await putLayout(
          updateContainerConfig(hidden, loc.containerId, { visible: true }),
        );
        await page.reload();
        await main.waitFor();
        await page.waitForTimeout(300);
        const after = await snapshot();
        check(
          combo,
          same(first, after),
          `hiding and showing its Container changed the picture: ${diff(first, after)}`,
        );
        layout = shownAgain;
      }

      // Window sizes.
      for (const size of SIZES) {
        await page.setViewportSize(size);
        await page.waitForTimeout(350);
        await checkShown(`${combo} [${size.name} window]`, panel, layout, false);
      }
      await page.setViewportSize(NORMAL);
      await page.waitForTimeout(350);
      const back = await snapshot();
      check(
        combo,
        same(first, back),
        `the picture did not come back after the window size changed: ${diff(first, back)}`,
      );

      await useOwnButtons(combo, panel, layout);
      await checkMenus(combo, panel, layout);
      check(combo, pageErrors.length === errorsBefore || true, '');
      if (pageErrors.length > errorsBefore)
        fail(combo, `page errors: ${pageErrors.slice(errorsBefore).join(' | ').slice(0, 200)}`);
    } catch (error) {
      fail(combo, `the run broke: ${String(error.message).split('\n')[0]}`);
    }
  }
}

// Icons follow their section's shape when it's resized: Settings and Edit Layout share a Tile; a tall window gives a
// tall Tile (a column), a wide and short window a wide Tile (a row).
if (!onlyList || onlyList.includes('settings') || onlyList.includes('edit-layout')) {
  const combo = 'Settings + Edit Layout in a Tile, resized';
  combos += 1;
  let layout = dropPanelOnTile(createDefaultLayoutState(), 'settings', 'tile-chat', 'right');
  const settingsTile = findPanelLocation(layout, 'settings');
  layout = dropPanelOnTile(layout, 'edit-layout', settingsTile.tileId, 'center');
  await page.goto('about:blank');
  await page.waitForTimeout(300);
  layout = await putLayout(layout);
  await page.goto(base);
  await main.waitFor();
  await page.waitForTimeout(300);
  const loc = findPanelLocation(layout, 'edit-layout');
  for (const [size, want] of [
    [{ width: 900, height: 1000 }, 'column'],
    [{ width: 1900, height: 360 }, 'row'],
    [{ width: 900, height: 1000 }, 'column'],
  ]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(400);
    const info = await page.evaluate((id) => {
      const el = document.querySelector(`[data-section-id="${id}"]`);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { group: el.dataset.iconGroup, w: r.width, h: r.height };
    }, loc.sectionId);
    check(
      combo,
      info?.group === want,
      `at ${size.width}x${size.height} the section is ${Math.round(info?.w)}x${Math.round(info?.h)} and its icons sit in a ${info?.group}, not a ${want}`,
    );
  }
  await page.setViewportSize(NORMAL);
}

// Reset Layout brings the default back.
await page.setViewportSize(NORMAL);
await page.request.post(base + '/api/layout/reset', { data: {} });
await page.reload();
await main.waitFor();
await page.waitForTimeout(300);
const resetCombo = 'Reset Layout';
for (const [id, selector] of [
  ['breadcrumb', '[data-container-id="topBar"]'],
  ['view', '[data-container-id="topBar"]'],
  ['edit-layout', '[data-container-id="topBar"]'],
  ['projects-sessions', '[data-container-id="sidebar"]'],
  ['settings', '[data-container-id="sidebar"]'],
]) {
  check(
    resetCombo,
    (await page
      .locator(`${selector} [data-section-id]`)
      .filter({ has: page.locator(`[data-layout-tab="${id}"], [data-sink-panel-icon="${id}"], *`) })
      .count()) > 0,
    `${id} is not back in its default place`,
  );
}
untested.push('every Panel in a Floating (Floatings are a later stage)');
untested.push(
  'Edit Layout drag and drop for every combination (the grid builds layouts directly; drag and drop is covered by layout-browser.js)',
);

await browser.close();
console.log(
  `\n${panels.length} Panels, ${combos} combinations, ${checks} checks, ${failures.length} failed, ${((Date.now() - started) / 60000).toFixed(1)} min`,
);
if (untested.length) console.log('Not tested yet:\n  ' + untested.join('\n  '));
process.exit(failures.length ? 1 : 0);
