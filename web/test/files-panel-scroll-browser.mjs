// Files Panel scrolling (owner's bug 2026-12-07): in List view you could scroll past the end until the
// column names covered the first row, and the column names moved while scrolling. Checks, in every view
// (Icons, List, Columns), at several window sizes and with the Files Panel in a Floating, a Tile and each
// Container (Top/Side/Right/Bottom Bar):
//   - a short folder (4 files) doesn't scroll at all, and every row shows in full;
//   - a long folder (80 files) scrolls exactly to its last row: the last row shows in full, nothing below it;
//   - List: the column names stay in the same spot while scrolling and never cover a row;
//   - after a reload the same is true (the view is kept).
// Run against an isolated fake Sink (never a real one):
//   node --import tsx server/test/fake-server.ts /tmp/fk 3091
//   SINK_URL=http://127.0.0.1:3091 SINK_STORAGE_DIR=/tmp/fk node web/test/files-panel-scroll-browser.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const shared = await import(pathToFileURL(path.join(here, '../../shared/dist/index.js')).href);
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const {
  createDefaultLayoutState,
  dropPanelOnTile,
  dropPanelOnContainer,
  updateContainerConfig,
  listAllTiles,
  toggleTileVisible,
} = shared;
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const storage = process.env.SINK_STORAGE_DIR ?? '/tmp/fk';
const shots = process.env.SHOTS_DIR ?? '/tmp/files-scroll-shots';
fs.mkdirSync(shots, { recursive: true });
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};

// Sample folders: "four" with 4 files, "many" with 80 files, "deep" whose subfolder has 80 files (for Columns).
const proj = fs.mkdtempSync(path.join(storage, 'projects', 'scrollcheck-'));
const projName = path.basename(proj);
const fill = (dir, n) => {
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 1; i <= n; i += 1)
    fs.writeFileSync(path.join(dir, `file-${String(i).padStart(3, '0')}.txt`), String(i));
};
fill(path.join(proj, 'four'), 4);
fill(path.join(proj, 'many'), 80);

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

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
      saveId: 'scroll-' + Date.now(),
    },
  });
  if (!response.ok()) throw new Error('PUT /api/layout ' + response.status());
}
const showTile = (layout, id) => {
  const t = listAllTiles(layout.mainTiles).find((x) => x.id === id);
  return t && !t.visible ? toggleTileVisible(layout, id) : layout;
};
const inContainer = (id) => () =>
  dropPanelOnContainer(
    updateContainerConfig(createDefaultLayoutState(), id, { enabled: true, visible: true }),
    'files',
    id,
    { kind: 'insert-section', index: 0 },
  );

const content = () => page.locator('[data-sink-files-content]');
const metrics = () =>
  content().evaluate((el) => {
    const box = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const header = el.parentElement
      .querySelector('[data-sink-files-list-header]')
      ?.getBoundingClientRect();
    const items = [...el.querySelectorAll('[data-sink-files-item]')].map((i) => ({
      name: i.getAttribute('data-sink-files-item').split('/').pop(),
      top: i.getBoundingClientRect().top,
      bottom: i.getBoundingClientRect().bottom,
    }));
    return {
      top: box.top + el.clientTop,
      bottom: box.top + el.clientTop + el.clientHeight,
      padTop: parseFloat(cs.paddingTop),
      padBottom: parseFloat(cs.paddingBottom),
      scrollTop: el.scrollTop,
      maxScroll: el.scrollHeight - el.clientHeight,
      clientHeight: el.clientHeight,
      header: header ? { top: header.top, bottom: header.bottom } : null,
      items,
    };
  });

async function openFolder(folder, view) {
  await page.evaluate(
    ([p, v]) => {
      localStorage.setItem('sink-files-loc', JSON.stringify({ root: 'projects', path: p }));
      localStorage.setItem(
        'sink-files-prefs',
        JSON.stringify({ view: v, sort: 'name', desc: false, showHidden: false }),
      );
    },
    [`${projName}/${folder}`, view],
  );
  await page.reload();
  await page.locator('[data-sink-main-area]').waitFor();
  await page.waitForTimeout(500);
}

/** Checks one view of one folder in the current place. */
async function checkView(where, view, folder, count) {
  const tag = `${where} ${view} ${folder}`;
  const firstName = 'file-001.txt';
  const lastName = `file-${String(count).padStart(3, '0')}.txt`;
  if (view === 'columns') {
    // The last column is the open folder; it scrolls on its own.
    const col = page.locator(`[data-sink-files-column="${projName}/${folder}"]`);
    await col.waitFor({ timeout: 5000 });
    // Its files too: an empty column has nothing to scroll.
    await col.locator(`[data-sink-files-item$="/${firstName}"]`).waitFor({ timeout: 5000 });
    const m = await col.evaluate((el) => ({
      maxScroll: el.scrollHeight - el.clientHeight,
      clientHeight: el.clientHeight,
    }));
    if (m.clientHeight < 40) {
      check(`${tag}: column has room`, false, `height ${m.clientHeight}`);
      return;
    }
    if (count * 24 + 8 <= m.clientHeight)
      check(
        `${tag}: a short column doesn't scroll`,
        m.maxScroll <= 1,
        `can scroll ${m.maxScroll}px`,
      );
    // With the mouse wheel, like a person.
    const at = await col.boundingBox();
    await page.mouse.move(at.x + at.width / 2, at.y + Math.min(at.height - 5, 40));
    const left = () => col.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
    for (let i = 0; i < 40 && (i === 0 || (await left()) > 0.5); i += 1) {
      await page.mouse.wheel(0, 240);
      await page.waitForTimeout(40);
    }
    const r = await col.evaluate((el, last) => {
      const b = el.getBoundingClientRect();
      const i = [...el.querySelectorAll('[data-sink-files-item]')]
        .find((x) => x.getAttribute('data-sink-files-item').endsWith('/' + last))
        ?.getBoundingClientRect();
      return {
        bottom: b.top + el.clientTop + el.clientHeight,
        item: i ? { top: i.top, bottom: i.bottom } : null,
      };
    }, lastName);
    const short = count * 24 + 8 <= m.clientHeight;
    check(
      `${tag}: the last file shows in full at the end`,
      r.item && r.item.bottom <= r.bottom + 0.5 && (short || r.item.top >= r.bottom - 24 - 4 - 8),
      JSON.stringify(r),
    );
    return;
  }
  const rowH = view === 'icons' ? 112 : 26;
  await content().waitFor();
  await page.locator(`[data-sink-files-item$="/${firstName}"]`).first().waitFor({ timeout: 5000 });
  let m = await metrics();
  if (m.clientHeight < 40) {
    check(`${tag}: list has room`, false, `height ${m.clientHeight}`);
    return;
  }
  const perRow =
    view === 'icons'
      ? Math.max(
          1,
          new Set(m.items.map((i) => Math.round(i.top))).size &&
            m.items.filter((i) => Math.round(i.top) === Math.round(m.items[0].top)).length,
        )
      : 1;
  const rows = Math.ceil(count / perRow);
  const needed = rows * rowH + m.padTop + m.padBottom - m.clientHeight;
  // Never scrolls further than its rows need (the bug: always about one row further).
  check(
    `${tag}: scrolls only as far as its rows need`,
    m.maxScroll <= Math.max(0, needed) + 1,
    `can scroll ${m.maxScroll}px, rows need ${Math.max(0, needed)}px`,
  );
  if (needed <= 0)
    check(`${tag}: a short folder doesn't scroll`, m.maxScroll <= 1, `can scroll ${m.maxScroll}px`);
  // At the top the first row shows in full, below the column names.
  const first = m.items.find((i) => i.name === firstName);
  check(
    `${tag}: first file shows in full at the top`,
    first && first.top >= m.top - 0.5 && first.bottom <= m.bottom + 0.5,
    JSON.stringify({ first, top: m.top }),
  );
  if (m.header)
    check(
      `${tag}: column names don't cover the first file`,
      first && first.top >= m.header.bottom - 0.5,
      JSON.stringify({ first, header: m.header }),
    );
  // Wheel down to the end; List's column names must not move at all.
  const box = await content().boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height - 5, 40));
  const headerTops = [];
  for (let i = 0; i < 40 && (m.scrollTop < m.maxScroll - 0.5 || i === 0); i += 1) {
    await page.mouse.wheel(0, 120);
    await page.waitForTimeout(40);
    m = await metrics();
    if (m.header) headerTops.push(Math.round(m.header.top * 10) / 10);
    // Files scrolled up are hidden by the list's own top edge; the names must sit wholly above that edge.
    if (m.header)
      check(
        `${tag}: column names never overlap the list`,
        m.header.bottom <= m.top + 0.5,
        JSON.stringify({ header: m.header, top: m.top }),
      );
  }
  if (view === 'list')
    check(
      `${tag}: column names stay still while scrolling`,
      new Set(headerTops).size === 1,
      headerTops.join(','),
    );
  const last = m.items.find((i) => i.name === lastName);
  check(
    `${tag}: the last file shows in full at the end`,
    last && last.bottom <= m.bottom + 0.5,
    JSON.stringify({ last, bottom: m.bottom }),
  );
  if (needed > 0)
    check(
      `${tag}: nothing but padding below the last file`,
      last && m.bottom - last.bottom <= m.padBottom + (rowH - (view === 'icons' ? 104 : 24)) + 1,
      JSON.stringify({ last, bottom: m.bottom }),
    );
  // Wheel back to the top: the first file shows again, in full, under the names.
  for (let i = 0; i < 40 && m.scrollTop > 0; i += 1) {
    await page.mouse.wheel(0, -200);
    await page.waitForTimeout(30);
    m = await metrics();
  }
  const firstAgain = m.items.find((i) => i.name === firstName);
  check(
    `${tag}: back at the top the first file shows in full`,
    firstAgain && firstAgain.top >= (m.header ? m.header.bottom : m.top) - 0.5,
    JSON.stringify({ firstAgain, header: m.header }),
  );
}

try {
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

  const places = [
    ['Floating 1440x900', null, { width: 1440, height: 900 }],
    ['Floating 1100x700', null, { width: 1100, height: 700 }],
    ['Floating 900x600', null, { width: 900, height: 600 }],
    [
      'Tile',
      () =>
        dropPanelOnTile(
          showTile(createDefaultLayoutState(), 'tile-chat'),
          'files',
          'tile-chat',
          'right',
        ),
      { width: 1440, height: 900 },
    ],
    ['Sidebar', inContainer('sidebar'), { width: 1440, height: 900 }],
    ['Right Bar', inContainer('rightBar'), { width: 1440, height: 900 }],
    ['Top Bar', inContainer('topBar'), { width: 1440, height: 900 }],
    ['Bottom Bar', inContainer('bottomBar'), { width: 1440, height: 900 }],
  ];
  for (const [where, build, size] of places) {
    await page.setViewportSize(size);
    if (build) await putLayout(build());
    else await page.request.post(base + '/api/layout/reset', { data: {} });
    await openFolder('four', 'list');
    if (!build) {
      await page.locator('[data-container-id="topBar"] [aria-label="Files"]').first().click();
    }
    // In a bar the Panel may show as an icon: open its popup.
    if ((await page.locator('[data-sink-files-panel]').count()) === 0) {
      const icon = page.locator('[aria-label="Files"]').filter({ visible: true }).first();
      if (await icon.count()) await icon.click();
    }
    const shown = await page
      .locator('[data-sink-files-panel]')
      .first()
      .waitFor({ timeout: 5000 })
      .then(
        () => true,
        () => false,
      );
    check(`${where}: the Files Panel shows`, shown);
    if (!shown) continue;
    const reopen = async (folder, view) => {
      await openFolder(folder, view);
      if ((await page.locator('[data-sink-files-panel]').count()) === 0)
        await page
          .locator('[data-container-id="topBar"] [aria-label="Files"]')
          .first()
          .click()
          .catch(() => {});
      if ((await page.locator('[data-sink-files-panel]').count()) === 0)
        await page
          .locator('[aria-label="Files"]')
          .filter({ visible: true })
          .first()
          .click()
          .catch(() => {});
      await page.locator('[data-sink-files-panel]').first().waitFor({ timeout: 5000 });
    };
    for (const view of ['list', 'icons', 'columns']) {
      for (const [folder, count] of [
        ['four', 4],
        ['many', 80],
      ]) {
        await reopen(folder, view);
        await checkView(where, view, folder, count);
      }
    }
    await reopen('many', 'list');
    await page.screenshot({
      path: `${shots}/${where.replace(/\W+/g, '-').toLowerCase()}-list.png`,
    });
  }
  check('no page errors', errors.length === 0, errors.join(' | '));
} finally {
  await page.request.post(base + '/api/layout/reset', { data: {} }).catch(() => {});
  await browser.close();
  fs.rmSync(proj, { recursive: true, force: true });
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
