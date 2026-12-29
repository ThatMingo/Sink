// Soft edges (owner, 2026-12-28): lists fade over 20 px at the top and bottom, only on a side with more to scroll.
// Checks, Light and Dark, on the Sidebar, both lists of Settings, the File Explorer and the Files Panel:
// - the pixels: a row at a cut edge is fainter there, and the scrollbar beside it is as strong as without the fade;
// - at the top nothing is faded at the top, at the end nothing at the bottom, and a list that fits isn't faded, also when it was scrolled and then came to fit;
// - a dialog opened from inside a list of Settings covers the whole window;
// - Reduce transparency shows plain edges.
// Menus, dialogs and the phone: soft-edges-menus-browser.mjs.
// Run against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=<its folder>/projects node web/test/soft-edges-browser.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const { createDefaultLayoutState, dropPanelOnTile, listAllTiles, toggleTileVisible } = await import(
  pathToFileURL(path.join(here, '../../shared/dist/index.js')).href
);
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const projects = process.env.SINK_PROJECTS_DIR ?? '/tmp/sink-fake/projects';
const shots = process.env.SHOTS_DIR;
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) failed += 1;
  if (!ok || process.env.VERBOSE)
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${JSON.stringify(info)}`);
};
const demo = path.join(projects, 'soft-edges');
fs.mkdirSync(demo, { recursive: true });
for (let i = 0; i < 90; i += 1)
  fs.writeFileSync(path.join(demo, `file-${String(i).padStart(2, '0')}.txt`), 'x\n');

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
  // Scrollbars that take room, as with a mouse.
  ignoreDefaultArgs: ['--hide-scrollbars'],
});
const login = (ctx) =>
  ctx.request.post(base + '/api/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
const frames = (page) =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
/** How far each end is faded now, and whether anything is masked at all. */
const edges = async (list) =>
  list.evaluate((el) => {
    const c = getComputedStyle(el);
    // As in soft-edges.css: never more than --soft-edge-most, which is 0 for a list that fits.
    const now = (name) =>
      `${Math.min(...[name, '--soft-edge-most'].map((n) => parseFloat(c.getPropertyValue(n) || '0')))}px`;
    return {
      top: now('--soft-edge-top'),
      bottom: now('--soft-edge-bottom'),
      masked: c.maskImage !== 'none',
      room: el.scrollHeight - el.clientHeight,
    };
  });
const scroll = async (page, list, to) => {
  await list.evaluate((el, w) => {
    const end = el.scrollHeight - el.clientHeight;
    el.scrollTop = w === 'top' ? 0 : w === 'end' ? end + 10 : end / 2;
  }, to);
  await frames(page);
};
/** The share of pixels (0 to 100) that clearly differ between two pictures. */
const difference = (page, a, b) =>
  page.evaluate(
    async (pictures) => {
      const [x, y] = await Promise.all(
        pictures.map(async (p) => {
          const bytes = Uint8Array.from(atob(p), (c) => c.charCodeAt(0));
          const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
          const g = new OffscreenCanvas(image.width, image.height).getContext('2d');
          g.drawImage(image, 0, 0);
          return g.getImageData(0, 0, image.width, image.height).data;
        }),
      );
      let differ = 0;
      for (let k = 0; k < x.length; k += 4)
        if ([0, 1, 2].some((c) => Math.abs(x[k + c] - y[k + c]) > 25)) differ += 1;
      return (differ / (x.length / 4)) * 100;
    },
    [a, b],
  );
/** The first and last 16 px of the list, its middle and its scrollbar: how much the fade changes each. The list gets a
 *  red ground for this, so a gap between two rows shows it too. */
const pixels = async (page, list) => {
  await list.evaluate((el) => (el.style.background = 'red'));
  const box = await list.boundingBox();
  const bar = await list.evaluate((el) => el.offsetWidth - el.clientWidth);
  const strip = async (y, onBar) => {
    const clip = onBar
      ? { x: box.x + box.width - bar, y, width: bar, height: 16 }
      : { x: box.x, y, width: box.width - bar, height: 16 };
    return (await page.screenshot({ clip })).toString('base64');
  };
  const take = async () => {
    const end = box.y + box.height - 16;
    const out = {
      top: await strip(box.y, false),
      bottom: await strip(end, false),
      middle: await strip(box.y + box.height / 2, false),
    };
    return bar
      ? { ...out, barTop: await strip(box.y, true), barBottom: await strip(end, true) }
      : out;
  };
  await frames(page);
  const faded = await take();
  await list.evaluate((el) => el.style.setProperty('mask-image', 'none', 'important'));
  await frames(page);
  const plain = await take();
  await list.evaluate((el) => {
    el.style.removeProperty('mask-image');
    el.style.background = '';
  });
  await frames(page);
  const out = {};
  for (const k of Object.keys(faded)) out[k] = await difference(page, faded[k], plain[k]);
  return out;
};

const checkList = async (page, name, list) => {
  await list.waitFor();
  // Whatever just opened has come to rest, so two pictures differ by the fade alone.
  await page.waitForTimeout(500);
  await scroll(page, list, 'top');
  const top = await edges(list);
  if (!(top.room > 60)) {
    check(`${name}: is longer than its place`, false, top);
    return;
  }
  check(
    `${name}: at the top only the bottom fades`,
    top.top === '0px' && top.bottom === '20px',
    top,
  );
  await scroll(page, list, 'middle');
  const mid = await edges(list);
  check(`${name}: in the middle both fade`, mid.top === '20px' && mid.bottom === '20px', mid);
  await page.mouse.move(700, 5);
  await page.waitForTimeout(300);
  const px = await pixels(page, list);
  check(`${name}: rows at the edges are fainter`, px.top > 0.5 && px.bottom > 0.5, px);
  check(
    `${name}: the middle and the scrollbar are as before`,
    px.middle === 0 && px.barTop < 12 && px.barBottom < 12,
    px,
  );
  if (shots) await page.screenshot({ path: `${shots}/${name.replaceAll(' ', '-')}.png` });
  await scroll(page, list, 'end');
  const end = await edges(list);
  check(`${name}: at the end only the top fades`, end.top === '20px' && end.bottom === '0px', end);
};

try {
  let projectId;
  for (const scheme of ['light', 'dark']) {
    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 620 },
      colorScheme: scheme,
    });
    const page = await ctx.newPage();
    await login(ctx);
    projectId ??= (
      await (await ctx.request.post(base + '/api/projects', { data: { path: demo } })).json()
    ).project?.id;
    if (scheme === 'light')
      for (let i = 0; i < 24; i += 1)
        await ctx.request.post(base + '/api/sessions', {
          data: { projectId, harnessId: 'claude', text: `chat ${i}` },
        });
    // The Files Panel beside the Chat, showing the folder with 90 files.
    const now = (await (await ctx.request.get(base + '/api/bootstrap')).json()).layout;
    let layout = createDefaultLayoutState();
    const chat = listAllTiles(layout.mainTiles).find((t) => t.id === 'tile-chat');
    if (!chat.visible) layout = toggleTileVisible(layout, 'tile-chat');
    layout = dropPanelOnTile(layout, 'files', 'tile-chat', 'right');
    await ctx.request.put(base + '/api/layout', {
      data: {
        layout: { ...layout, activeProjectId: projectId, activeSessionId: null },
        baseRevision: now.revision,
        saveId: `soft-${scheme}`,
      },
    });
    await page.addInitScript(() => {
      localStorage.setItem(
        'sink-files-loc',
        JSON.stringify({ root: 'projects', path: 'soft-edges' }),
      );
      localStorage.setItem(
        'sink-files-prefs',
        JSON.stringify({ view: 'list', sort: 'name', desc: false, showHidden: false }),
      );
    });
    await page.goto(base);
    const sidebar = page.locator('[aria-label="Projects and sessions"] .sink-soft-edges');
    await sidebar.waitFor();
    const rows = page.locator('[aria-label="Projects and sessions"] [role=button]');
    const first = rows.filter({ hasText: 'chat 1' }).first();
    if (!(await first.isVisible())) await rows.filter({ hasText: 'soft-edges' }).first().click();
    await first.waitFor();
    // Until every chat has answered: their dots move while they work.
    await page.waitForFunction(async () => {
      const b = await (await fetch('/api/bootstrap')).json();
      return b.sessions.every((s) => s.status !== 'working' && s.status !== 'running');
    });
    await page.waitForTimeout(500);
    await checkList(page, `Sidebar ${scheme}`, sidebar);
    await page.locator('[data-sink-files-item]').first().waitFor();
    await checkList(page, `Files Panel ${scheme}`, page.locator('[data-sink-files-content]'));
    await page.locator('[aria-label="File Explorer"]').first().click();
    await page.getByText('file-00.txt', { exact: true }).first().waitFor();
    await checkList(page, `File Explorer ${scheme}`, page.locator('[data-sink-file-tree]').first());

    await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
    const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
    await settings.waitFor();
    const lists = settings.locator('.sink-soft-edges');
    await checkList(page, `Settings page ${scheme}`, lists.nth(1));
    await page.setViewportSize({ width: 1440, height: 300 });
    await checkList(page, `Settings menu ${scheme}`, lists.nth(0));
    await page.setViewportSize({ width: 1440, height: 1200 });
    await frames(page);
    const fits = await edges(lists.nth(0));
    check(
      `Settings menu ${scheme}: fits, so nothing fades`,
      fits.room === 0 && fits.top === '0px' && fits.bottom === '0px',
      fits,
    );
    await page.setViewportSize({ width: 1440, height: 620 });

    // A dialog that belongs to a row of the list, put where Settings puts its own: over the whole window, uncut.
    const dialog = await lists.nth(1).evaluate((el) => {
      const overlay = document.createElement('div');
      overlay.className = 'sink-overlay';
      el.append(overlay);
      const r = overlay.getBoundingClientRect();
      const out = {
        whole: r.width === innerWidth && r.height === innerHeight,
        mask: getComputedStyle(el).maskImage,
      };
      overlay.remove();
      return out;
    });
    check(`Settings ${scheme}: a dialog isn't cut`, dialog.whole && dialog.mask === 'none', dialog);

    await page.evaluate(() =>
      document.documentElement.setAttribute('data-reduced-transparency', 'true'),
    );
    const plain = await edges(lists.nth(1));
    check(`Reduce transparency ${scheme}: plain edges`, !plain.masked, plain);
    await ctx.close();
  }
} finally {
  await browser.close();
}
console.log(`${checks - failed}/${checks} checks passed`);
process.exit(failed ? 1 : 0);
