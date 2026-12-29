// Sink installed as an app fills the window's title strip (web/src/lib/title-strip.ts). A browser under test has no such
// strip, so this page gets a stand-in for Chrome's: the sizes of a Mac's window (from Chrome's source, 2026-12-28) and
// of a Windows or Linux one. Every bar is shown and hidden in every combination, and nothing of Sink may lie under the
// window's own buttons, nor in a part that moves the window. The Sidebar, the Right Bar and the Tiles start at one height
// under the top row, its buttons are in its middle, and the browser is told the color around its own buttons. Then the
// strip goes away (a browser tab, full screen) and all is as before. The top row is the same there.
// Needs a fake Sink: node --import tsx server/test/fake-server.ts /tmp/sink-strip 3091
import process from 'node:process';
import {
  dropPanelOnContainer,
  findPanelLocation,
  updateContainerConfig,
} from '../../shared/dist/index.js';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS;

let checks = 0;
const failures = [];
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failures.push(name);
    console.log(`FAIL ${name}: ${info}`);
  }
};

const b = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
try {
  const context = await b.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: shots ? 2 : 1,
    colorScheme: process.env.SCHEME ?? 'dark',
  });
  await context.addInitScript(() => {
    const strip = new EventTarget();
    let now = null;
    strip.getTitlebarAreaRect = () =>
      now ? new DOMRect(now.left, 0, innerWidth - now.left - now.right, now.height) : new DOMRect();
    Object.defineProperty(strip, 'visible', { get: () => Boolean(now) });
    Object.defineProperty(navigator, 'windowControlsOverlay', { value: strip });
    window.setStrip = (next) => {
      now = next;
      strip.dispatchEvent(new Event('geometrychange'));
    };
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  await page.goto(base);
  await page.locator('#sink-login-username').fill('admin');
  await page.locator('input[type=password]').fill('test-pass-secret-123');
  await page.locator('button[type=submit]').click();
  await page.locator('[data-sink-main-area]').waitFor();

  const settle = () => page.waitForTimeout(150);
  /** Where everything of Sink's is, to compare a window without a strip before and after. */
  const places = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[data-container-id], [data-section-id], button')]
        .filter((el) => el.checkVisibility())
        .map((el) => {
          const r = el.getBoundingClientRect();
          return [r.x, r.y, r.width, r.height].map(Math.round).join(' ');
        }),
    );
  /** What of Sink's lies under the window's buttons, and which button lies in a part that moves the window. */
  const wrong = (strip) =>
    page.evaluate(({ left, right, height }) => {
      const corners = [
        ['the window’s buttons', 0, left],
        ['the menu', innerWidth - right, innerWidth],
      ].filter(([, from, to]) => to > from);
      const found = [];
      const name = (el) =>
        el.getAttribute('aria-label') ||
        el.textContent.trim().slice(0, 30) ||
        `${el.dataset.sectionId ?? ''} ${el.className} in ${el.parentElement.className}`;
      for (const el of document.querySelectorAll('button, input, textarea, a, [data-section-id]')) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || !el.checkVisibility()) continue;
        // An empty section is a Spacer's or a drop place: it shows nothing.
        if (
          el.matches('[data-section-id]') &&
          !el.textContent.trim() &&
          !el.querySelector('button')
        )
          continue;
        for (const [what, from, to] of corners)
          if (r.left < to - 1 && r.right > from + 1 && r.top < height - 1)
            found.push(`${name(el)} under ${what} (${Math.round(r.left)}, ${Math.round(r.top)})`);
        if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1)
          found.push(`${name(el)} outside the window (${Math.round(r.top)})`);
      }
      // The browser goes through the page in order: a later "no-drag" takes its place out of an earlier "drag".
      const drags = [...document.querySelectorAll('.sink-window-drag')];
      const inDrag = (r) =>
        drags.some((d) => {
          const a = d.getBoundingClientRect();
          return (
            r.left < a.right - 1 &&
            r.right > a.left + 1 &&
            r.top < a.bottom - 1 &&
            r.bottom > a.top + 1
          );
        });
      const walls = [...document.querySelectorAll('*')].filter(
        (el) => getComputedStyle(el).getPropertyValue('-webkit-app-region') === 'no-drag',
      );
      for (const el of document.querySelectorAll('button, input, textarea, a, [data-section-id]')) {
        const r = el.getBoundingClientRect();
        if (!r.width || !el.checkVisibility() || !inDrag(r)) continue;
        const wall = walls.find((w) => w === el || w.contains(el));
        if (!wall || drags.some((d) => wall.compareDocumentPosition(d) & 4))
          found.push(`${name(el)} moves the window`);
      }
      return found;
    }, strip);

  /** Everything under the top row starts at one height, and what is in the row stands in its middle. */
  const uneven = () =>
    page.evaluate(() => {
      const top = (el) => Math.round(el.getBoundingClientRect().top * 10) / 10;
      const found = [];
      const under = [
        ...document.querySelectorAll('.sink-side-panel'),
        [...document.querySelectorAll('.sink-tile-surface')].sort((a, b) => top(a) - top(b))[0],
      ].map(top);
      if (under.some((y) => y !== 44)) found.push(`starts at ${under.join(', ')}`);
      for (const el of document.querySelectorAll(
        '.sink-container-buttons button, [data-container-id="topBar"] button',
      )) {
        const r = el.getBoundingClientRect();
        if (r.height && Math.abs(r.top + r.bottom - 44) > 1)
          found.push(`${el.getAttribute('aria-label') || el.textContent} at ${r.top}–${r.bottom}`);
      }
      return found;
    });
  /** The color the browser paints behind its own buttons, and the page's color beside them. */
  const colors = () =>
    page.evaluate(() => {
      const ctx = document.createElement('canvas').getContext('2d');
      const read = (...layers) => {
        for (const layer of layers) {
          ctx.fillStyle = layer;
          ctx.fillRect(0, 0, 1, 1);
        }
        return [...ctx.getImageData(0, 0, 1, 1).data].join(' ');
      };
      const dim = [...document.querySelectorAll('.sink-overlay')];
      const back = (el) => getComputedStyle(el).backgroundColor;
      return {
        browser: read(document.querySelector('meta[data-sink-window-color]').content),
        page: read(...[document.querySelector('.sink-workspace'), ...dim].map(back)),
        dimmed: dim.length > 0,
      };
    });

  const layout = await page.evaluate(
    async () => (await (await fetch('/api/bootstrap')).json()).layout,
  );
  let nowOn;
  /** Shows these bars. The Sidebar and the Right Bar by their buttons, as a person would; the Top Bar in the layout. */
  const setBars = async (shown) => {
    const topBar = shown.includes('top bar');
    if (nowOn !== topBar) {
      const { layout } = await (await context.request.get(`${base}/api/bootstrap`)).json();
      let next = updateContainerConfig(layout, 'topBar', { enabled: topBar });
      next = updateContainerConfig(next, 'rightBar', { enabled: true });
      if (!findPanelLocation(next, 'usage'))
        next = dropPanelOnContainer(next, 'usage', 'rightBar', {
          kind: 'insert-section',
          index: 0,
        });
      const saved = await context.request.put(`${base}/api/layout`, { data: { layout: next } });
      check('the layout is saved', saved.ok(), String(saved.status()));
      await page.reload();
      await page.locator('[data-sink-main-area]').waitFor();
      nowOn = topBar;
    }
    for (const bar of ['sidebar', 'right bar']) {
      const want = shown.includes(bar) ? 'Show' : 'Hide';
      const button = page.getByRole('button', { name: `${want} ${bar}`, exact: true });
      if (await button.count()) await button.first().click();
    }
    await settle();
  };
  const view = await page
    .getByRole('tablist', { name: 'Visible floatings and tiles' })
    .first()
    .boundingBox();
  check(
    'the View Panel is 34 tall, in the middle of the row',
    view.height === 34 && view.y === 5,
    JSON.stringify(view),
  );
  check('there is a layout', Boolean(layout?.containers), JSON.stringify(layout).slice(0, 80));

  const strips = {
    mac: { left: 86, right: 64, height: 38 },
    'windows and linux': { left: 0, right: 192, height: 28 },
  };
  // The Top Bar has no button, and its old keys do nothing.
  await setBars(['sidebar', 'top bar']);
  check(
    'the Top Bar can’t be hidden',
    (await page.getByRole('button', { name: 'Hide top bar' }).count()) === 0,
  );
  await page.keyboard.press('Alt+Shift+ArrowUp');
  await settle();
  check('nor by its old keys', await page.locator('[data-container-id="topBar"]').isVisible());

  for (const topBar of [true, false]) {
    for (let n = 0; n < 4; n += 1) {
      const shown = [
        ...(n & 1 ? [] : ['sidebar']),
        ...(n & 2 ? [] : ['right bar']),
        ...(topBar ? ['top bar'] : []),
      ];
      await setBars(shown);
      const before = await places();
      const name = shown.join(', ') || 'no bars';
      const picture = `${topBar ? 'top' : 'off'}-${n}.png`;
      if (topBar) {
        const crooked = await uneven();
        check(`browser, ${name}: one height`, !crooked.length, crooked.join('; '));
        const across = await page.locator('[data-container-id="topBar"]').boundingBox();
        check(
          `browser, ${name}: the Top Bar is across the window`,
          across.x === 6 && across.width === 1440 - 12,
          JSON.stringify(across),
        );
      }
      if (shots) await page.screenshot({ path: `${shots}/browser-${picture}` });
      for (const [system, strip] of Object.entries(strips)) {
        await page.evaluate((s) => window.setStrip(s), strip);
        await settle();
        const what = `${system}, ${name}`;
        const found = await wrong(strip);
        check(`${what}: nothing under the window’s buttons`, found.length === 0, found.join('; '));
        const drags = await page.locator('.sink-window-drag').count();
        check(`${what}: the window can be moved`, drags > 0);
        const crooked = await uneven();
        check(`${what}: one height under the top row`, !crooked.length, crooked.join('; '));
        const color = await colors();
        check(`${what}: one color`, color.browser === color.page, JSON.stringify(color));
        if (shots) await page.screenshot({ path: `${shots}/${system.split(' ')[0]}-${picture}` });
        await page.evaluate(() => window.setStrip(null));
        await settle();
      }
      check(
        `${name}: without the strip everything is where it was`,
        JSON.stringify(await places()) === JSON.stringify(before),
      );
      check(
        `${name}: and nothing moves the window`,
        (await page.locator('.sink-window-drag').count()) === 0,
      );
    }
  }
  await setBars(['sidebar', 'top bar']);

  // A dialog dims the page, so the browser's own corners go with it, and come back.
  await page.evaluate((s) => window.setStrip(s), strips.mac);
  await settle();
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('dialog', { name: 'Settings' }).waitFor();
  let color = await colors();
  check('Settings: one color', color.dimmed && color.browser === color.page, JSON.stringify(color));
  if (shots) await page.screenshot({ path: `${shots}/mac-settings.png` });
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: 'Settings' }).waitFor({ state: 'detached' });
  color = await colors();
  check('Settings closed: one color', !color.dimmed && color.browser === color.page);

  // Edit Layout mode, a popup over the strip, and the narrowest Sidebar.
  await page.evaluate((s) => window.setStrip(s), strips.mac);
  await settle();
  await page.getByRole('button', { name: 'Edit Layout', exact: true }).first().click();
  await settle();
  let found = await wrong(strips.mac);
  check('Edit Layout mode', found.length === 0, found.join('; '));
  if (shots) await page.screenshot({ path: `${shots}/mac-edit.png` });
  await page.getByRole('button', { name: 'Exit', exact: true }).first().click();
  await settle();
  const handle = page.getByRole('separator', { name: 'Resize Sidebar' });
  const box = await handle.boundingBox();
  await page.mouse.move(box.x + 4, 500);
  await page.mouse.down();
  await page.mouse.move(20, 500, { steps: 8 });
  await page.mouse.up();
  await settle();
  found = await wrong(strips.mac);
  check('the narrowest Sidebar', found.length === 0, found.join('; '));
  if (shots) await page.screenshot({ path: `${shots}/mac-narrow.png` });

  // What is scrolled out of sight. The browser takes the whole box of whatever says "no-drag", also where a list cuts it
  // off, so a button up there in the Chat would keep the window from moving, at some places and after some scrolling.
  await page.setViewportSize({ width: 1440, height: 420 });
  const write = page.locator('[data-sink-composer-input="true"]');
  for (let n = 1; n <= 3; n += 1) {
    await write.fill(`hello ${n}`);
    await page.keyboard.press('Enter');
    await page.getByText(`hello ${n}`, { exact: true }).first().waitFor();
    await page
      .getByRole('button', { name: 'Copy reply' })
      .nth(n - 1)
      .waitFor({ state: 'attached' });
  }
  const scrolled = await page.evaluate(async () => {
    const row = document.querySelector('.sink-window-drag').getBoundingClientRect();
    const inRow = (r) =>
      r.width > 0 && r.top < row.bottom - 1 && r.bottom > row.top + 1 && r.left < row.right;
    /** The part of its box that shows: cut off by every list and Panel around it. */
    const shown = (el) => {
      const r = el.getBoundingClientRect();
      let [top, bottom] = [r.top, r.bottom];
      for (let up = el.parentElement; up; up = up.parentElement) {
        if (getComputedStyle(up).overflowY === 'visible') continue;
        const cut = up.getBoundingClientRect();
        top = Math.max(top, cut.top);
        bottom = Math.min(bottom, cut.bottom);
      }
      return { left: r.left, right: r.right, width: r.width, top, bottom };
    };
    const lists = [...document.querySelectorAll('[data-section-id] *')].filter(
      (el) =>
        /auto|scroll/.test(getComputedStyle(el).overflowY) &&
        el.scrollHeight > el.clientHeight + 100,
    );
    const holes = new Set();
    let passed = 0;
    for (const list of lists)
      for (let at = 0; at <= list.scrollHeight - list.clientHeight; at += 16) {
        list.scrollTop = at;
        await new Promise(requestAnimationFrame);
        for (const el of list.querySelectorAll('*')) {
          if (!inRow(el.getBoundingClientRect()) || inRow(shown(el))) continue;
          if (el.matches('button, a')) passed += 1;
          if (getComputedStyle(el).getPropertyValue('-webkit-app-region') === 'no-drag')
            holes.add(el.getAttribute('aria-label') || el.textContent.trim().slice(0, 30));
        }
      }
    return { lists: lists.length, passed, holes: [...holes] };
  });
  check('buttons were scrolled under the row', scrolled.passed > 0, JSON.stringify(scrolled));
  check(
    'what is scrolled out of sight doesn’t keep the window from moving',
    scrolled.holes.length === 0,
    scrolled.holes.join('; '),
  );
} finally {
  await b.close();
}
console.log(`Sink in the window's title strip: ${checks} checks, ${failures.length} failed`);
if (failures.length) process.exitCode = 1;
