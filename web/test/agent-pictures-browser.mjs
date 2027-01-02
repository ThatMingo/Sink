// The pictures of an agent in the Chat: one it looked at shows when its step is opened, is fetched only then, and opens
// large; one that is gone leaves its line. Those it made show under its reply, also from /tmp, and a link to one there
// opens it (CHAT.md, "Pictures from agents"). On the desktop and the phone.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/agent-pictures-browser.mjs
// SHOTS: a folder for screenshots.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const { createDefaultLayoutState } = await import(
  new URL('../../shared/dist/index.js', import.meta.url).href
);
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS;
let checks = 0;
let failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`);
};
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);
const desktop = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: shots ? 2 : 1,
});
const call = async (url, options = {}) => {
  const res = await desktop.request.fetch(`${base}/api${url}`, { method: 'POST', ...options });
  if (!res.ok()) throw new Error(`${url}: ${await res.text()}`);
  return res.json();
};

let projectId = null;
let sessionId = null;
let manyId = null;
try {
  await call('/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
  const { project } = await call('/projects', {
    data: { mode: 'new', name: `Agent pictures ${Date.now()}` },
  });
  projectId = project.id;
  const { session } = await call('/sessions', {
    data: { projectId, harnessId: 'claude', text: 'look at the picture' },
  });
  const showFirst = (activeSessionId) =>
    call('/bootstrap', { method: 'GET' }).then(({ layout }) =>
      call('/layout', {
        method: 'PUT',
        data: {
          layout: { ...createDefaultLayoutState(), activeProjectId: projectId, activeSessionId },
          baseRevision: layout.revision,
          saveId: `ap${Date.now()}`,
        },
      }),
    );
  await showFirst(session.id);

  sessionId = session.id;
  const outside = path.join(os.tmpdir(), `sink-fake-${session.id}`);
  const ended = async () =>
    !(await call(`/sessions/${session.id}`, { method: 'GET' })).session.activeTurnId;
  for (let i = 0; i < 50 && !(await ended()); i += 1) await new Promise((r) => setTimeout(r, 100));
  fs.rmSync(path.join(outside, 'gone.png'));

  const look = async (page, where, press) => {
    page.setDefaultTimeout(8000);
    const asked = [];
    page.on('request', (r) => r.url().includes('/pictures/') && asked.push(r.url()));
    await page.goto(where === 'desktop' ? base : `${base}/?phone-session=${session.id}`);
    await page.getByText('The sun is there.').first().waitFor();
    const made = page.locator('[data-turn-pictures]');
    await made.getByText(/^Changed or deleted since: .*gone\.png$/).waitFor();
    const names = await made
      .getByRole('img')
      .evaluateAll((all) =>
        Promise.all(
          all.map((el) =>
            el.decode().then(() => `${el.alt} ${el.clientWidth > 99 && el.clientHeight > 99}`),
          ),
        ),
      );
    check(
      `${where}: the pictures it made, not the one it only looked at`,
      names.join() === 'logo.svg true,night.png true',
      names.join(),
    );
    if (shots) await page.screenshot({ path: path.join(shots, `made-${where}.png`) });
    await press(page.locator('[data-sink-file-href]').filter({ hasText: 'a shot' }));
    const linked = page.getByRole('dialog', { name: 'night.png' });
    await linked.getByRole('img').waitFor();
    check(`${where}: a link to one in /tmp opens it`, true);
    await press(linked.getByRole('button', { name: 'Close preview' }));
    await linked.waitFor({ state: 'detached' });
    await press(made.getByRole('img', { name: 'logo.svg' }));
    const logo = page.getByRole('dialog', { name: 'logo.svg' }).getByRole('img');
    await logo.waitFor();
    check(`${where}: an SVG opens large`, (await logo.boundingBox()).width > 250);
    check(
      `${where}: the SVG's address is not Sink's own`,
      (await logo.getAttribute('src')).startsWith('data:'),
    );
    check(`${where}: no script of an SVG runs`, (await page.title()) !== 'ran');
    await press(page.getByRole('button', { name: 'Close preview' }));
    // The work folds when the turn is done.
    const row = page.locator('[data-step-id] button').first();
    if (!(await row.isVisible())) await press(page.locator('[data-work] > button').first());
    await row.waitFor();
    check(
      `${where}: nothing is fetched while the step is closed`,
      !asked.some((url) => url.includes('/steps/')),
    );
    await press(row);
    const small = page.locator('[data-step-id]').getByRole('img', { name: 'title-screen.png' });
    await page
      .locator('[data-step-id]')
      .getByText(/^The title screen\s\[Picture: PNG, \d+ KB\]$/)
      .waitFor();
    check(
      `${where}: one picture, and the line of the one that is gone`,
      (await small.count()) === 1,
    );
    const box = await small.evaluate(async (el) => {
      await el.decode();
      const { width, height } = el.getBoundingClientRect();
      return { width, height, loaded: el.naturalWidth };
    });
    check(
      `${where}: it shows small and whole`,
      box.loaded === 480 &&
        box.height === (where === 'desktop' ? 180 : 150) &&
        Math.abs(box.width / box.height - 1.6) < 0.02,
      JSON.stringify(box),
    );
    if (shots) await page.screenshot({ path: path.join(shots, `step-${where}.png`) });
    await press(small);
    const large = page.getByRole('dialog', { name: 'title-screen.png' });
    await large.getByRole('img').waitFor();
    const wide = (await large.getByRole('img').boundingBox()).width;
    check(`${where}: it opens large`, wide > box.width, `${wide}`);
    await press(large.getByRole('button', { name: 'Close preview' }));
    await large.waitFor({ state: 'detached' });
  };
  await look(await desktop.newPage(), 'desktop', (at) => at.click());
  const phone = await browser.newContext({
    ...devices['iPhone 15'],
    storageState: await desktop.storageState(),
  });
  await look(await phone.newPage(), 'phone', (at) => at.tap());

  // A reply with more pictures than fit: 13 in the project, one of them an SVG as large as the PNGs, and two more.
  const { session: many } = await call('/sessions', {
    data: { projectId, harnessId: 'claude', text: 'look at the picture, many' },
  });
  manyId = many.id;
  for (let i = 0; i < 50; i += 1) {
    if (!(await call(`/sessions/${many.id}`, { method: 'GET' })).session.activeTurnId) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  await showFirst(many.id);
  const inRow = async (page, where, press) => {
    page.setDefaultTimeout(8000);
    await page.goto(where === 'desktop' ? base : `${base}/?phone-session=${many.id}`);
    const row = page.locator('.sink-picture-row').last();
    const small = row.getByRole('img');
    await row.getByRole('img', { name: 'shot-01.png' }).waitFor();
    await page.waitForFunction(
      () => document.querySelectorAll('.sink-chat-picture:not([data-waits])').length > 2,
    );
    const sizes = await row.evaluate((el) =>
      [...el.querySelectorAll('button.sink-chat-picture')].slice(0, 2).map((button) => {
        const [b, i] = [button, button.querySelector('img')].map((n) => n.getBoundingClientRect());
        return [b.width, i.width, b.height, i.height].map(Math.round);
      }),
    );
    const tall = where === 'desktop' ? 180 : 150;
    check(
      `${where}: SVG and PNG are equally large, and a button is as large as its picture`,
      JSON.stringify(sizes) ===
        JSON.stringify(Array(2).fill([tall * 1.6, tall * 1.6, tall, tall].map(Math.round))),
      JSON.stringify(sizes),
    );
    const width = await row.evaluate((el) => {
      const scroller = el.querySelector('.sink-picture-row-scroller');
      return {
        scrolls: scroller.scrollWidth > scroller.clientWidth,
        page: document.documentElement.scrollWidth - innerWidth,
        more: 'moreEnd' in scroller.dataset,
        back: 'moreStart' in scroller.dataset,
        tall: el.getBoundingClientRect().height,
      };
    });
    check(
      `${where}: one row that scrolls sideways, and shows that there is more`,
      width.scrolls && width.more && !width.back && width.page <= 0 && width.tall === tall,
      JSON.stringify(width),
    );
    if (shots) await page.screenshot({ path: path.join(shots, `row-${where}.png`) });
    if (where === 'desktop') {
      const gap = await small.first().boundingBox();
      await page.mouse.click(gap.x + gap.width + 4, gap.y + 40);
      check(
        'desktop: a click between two opens none',
        (await page.getByRole('dialog').count()) === 0,
      );
      await row.hover();
      await row.getByRole('button', { name: 'More pictures' }).click();
      const back = row.getByRole('button', { name: 'Pictures before' });
      await back.waitFor();
      check('desktop: the arrow at the end of the row scrolls it', true);
      // A real click, which also fails when a picture lies over the arrow.
      const clicked = await back.click({ timeout: 3000 }).then(
        () => true,
        () => false,
      );
      const scroller = row.locator('.sink-picture-row-scroller');
      const first = await scroller
        .evaluate(async (el) => {
          for (let i = 0; i < 40 && el.scrollLeft > 0; i += 1)
            await new Promise((r) => setTimeout(r, 50));
          return el.scrollLeft;
        })
        .catch(() => -1);
      check('desktop: the arrow at its start brings it back', clicked && first === 0, `${first}`);
      await scroller.evaluate((el) => (el.scrollLeft = 0));
    }
    const total = (await call(`/sessions/${many.id}`, { method: 'GET' })).turns[0].pictures.length;
    await press(small.nth(1));
    const at = (name) => page.getByRole('dialog', { name });
    await at('shot-01.png').getByText(`2 of ${total}`).waitFor();
    const large = at('shot-01.png').getByRole('img');
    await large.evaluate((el) => el.decode());
    await page.waitForTimeout(200);
    const png = await large.boundingBox();
    if (shots) await page.screenshot({ path: path.join(shots, `large-${where}.png`) });
    return { page, at, png, total };
  };
  {
    const { page, at, png, total } = await inRow(await desktop.newPage(), 'desktop', (x) =>
      x.click(),
    );
    await page.keyboard.press('ArrowLeft');
    await at('shot-00.svg').getByText(`1 of ${total}`).waitFor();
    await page.waitForTimeout(200);
    const svg = await at('shot-00.svg').getByRole('img').boundingBox();
    check(
      'desktop: SVG and PNG are equally large in the large view too',
      Math.abs(svg.width - png.width) < 1 && Math.abs(svg.height - png.height) < 1,
      JSON.stringify([svg, png]),
    );
    check(
      'desktop: no arrow back from the first',
      (await page.getByRole('button', { name: 'Previous picture' }).count()) === 0,
    );
    await page.keyboard.press('ArrowLeft');
    for (let i = 0; i < 3; i += 1) await page.getByRole('button', { name: 'Next picture' }).click();
    await at('shot-03.png').getByText(`4 of ${total}`).waitFor();
    await page.setViewportSize({ width: 1100, height: 700 });
    await page.waitForTimeout(300);
    const moved = await at('shot-03.png').getByRole('img').boundingBox();
    check(
      'desktop: the same picture stays in a smaller window',
      Math.abs(moved.x + moved.width / 2 - 550) < 2,
      JSON.stringify(moved),
    );
    await page.mouse.click(20, 400);
    await at('shot-03.png').waitFor({ state: 'detached' });
    check('desktop: a click beside it closes it', true);
    await page.close();
  }
  {
    const { page, at, png, total } = await inRow(await phone.newPage(), 'phone', (x) => x.tap());
    const wide = page.viewportSize().width;
    check(
      'phone: a picture is as wide as the screen',
      Math.abs(png.width - wide) < 1,
      `${png.width}`,
    );
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, ...points) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: points.map(([x, y], id) => ({ x, y, id })),
      });
    const drag = async (fingers, to, steps = 8) => {
      await touch('touchStart', ...fingers);
      for (let i = 1; i <= steps; i += 1) {
        await touch(
          'touchMove',
          ...fingers.map(([x, y], n) => [
            x + ((to[n][0] - x) * i) / steps,
            y + ((to[n][1] - y) * i) / steps,
          ]),
        );
        await page.waitForTimeout(16);
      }
      await touch('touchEnd');
      await page.waitForTimeout(500);
    };
    const swipe = () => drag([[330, 400]], [[60, 400]]);
    await swipe();
    await at('shot-02.png').getByText(`3 of ${total}`).waitFor();
    check('phone: a swipe shows the next one', true);
    const mid = png.y + png.height / 2;
    await drag(
      [
        [170, mid],
        [220, mid],
      ],
      [
        [70, mid],
        [320, mid],
      ],
    );
    const zoomed = (await at('shot-02.png').getByRole('img').boundingBox()).width;
    check('phone: two fingers zoom', zoomed > wide * 3, `${zoomed}`);
    await swipe();
    check(
      'phone: one finger moves the large one instead of leaving it',
      await at('shot-02.png').isVisible(),
    );
    await drag(
      [
        [20, mid],
        [370, mid],
      ],
      [
        [170, mid],
        [220, mid],
      ],
    );
    await swipe();
    await at('shot-03.png').waitFor();
    check('phone: made small again, a swipe goes on', true);
    await page.evaluate(() => {
      navigator.canShare = () => true;
      navigator.share = async ({ files }) => (window.shared = [files[0].name, files[0].type]);
    });
    await page.getByRole('button', { name: 'Save or share' }).tap();
    await page.waitForFunction(() => window.shared);
    check(
      'phone: the share sheet gets the picture',
      (await page.evaluate(() => window.shared.join())) === 'shot-03.png,image/png',
    );
    await page.getByRole('button', { name: 'Close preview' }).tap();
    await at('shot-03.png').waitFor({ state: 'detached' });
    await page.locator('[data-sink-file-href]').filter({ hasText: 'shot-04.png' }).first().tap();
    await at('shot-04.png').getByText(`5 of ${total}`).waitFor();
    check('phone: the name of a picture in the project opens the same view', true);
    await page.close();
  }
} catch (err) {
  check('the test ran to its end', false, err instanceof Error ? err.message : String(err));
} finally {
  if (projectId) await desktop.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  await browser.close();
  for (const name of fs.readdirSync(os.tmpdir()))
    if ([sessionId, manyId].some((id) => name === `sink-fake-${id}`))
      fs.rmSync(path.join(os.tmpdir(), name), { recursive: true });
}
console.log(`Agent pictures: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
