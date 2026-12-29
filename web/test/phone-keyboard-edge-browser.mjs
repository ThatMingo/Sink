// The colored frame around the phone's message box fills the page down to the keyboard: square corners there, the
// iPhone's own corners without it. In the Home Screen app the window behind the keyboard takes the same color.
// Every kind of frame, Claude Code's and Pi's color, light and dark. What iOS itself draws can't be seen here.
//   node --import tsx server/test/fake-server.ts /tmp/fk 3091   (fresh folder)
//   SINK_URL=http://127.0.0.1:3091 node web/test/phone-keyboard-edge-browser.mjs
// Screenshots go to SINK_SCREENSHOTS (default /tmp/phone-keyboard-edge).
import { mkdir } from 'node:fs/promises';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SINK_SCREENSHOTS ?? '/tmp/phone-keyboard-edge';
await mkdir(shots, { recursive: true });
const failures = [];
let checks = 0;
const check = (name, ok, what = '') => {
  checks += 1;
  if (!ok) {
    failures.push(name);
    console.log(`FAIL ${name}: ${JSON.stringify(what)}`);
  }
};
const whole = { width: 402, height: 874 };
// What iOS 27.3 leaves of the page above its keyboard.
const typing = { width: 402, height: 505 };
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);

const look = (page) =>
  page.evaluate(() => {
    const frame = document.querySelector('.sink-phone-dock-frame');
    const style = frame && getComputedStyle(frame);
    const box = frame?.getBoundingClientRect();
    return {
      corners: style && [style.borderBottomLeftRadius, style.borderBottomRightRadius].join(' '),
      tint: style?.backgroundColor,
      fills:
        !!box &&
        box.left === 0 &&
        box.right === innerWidth &&
        Math.abs(box.bottom - innerHeight) < 0.5,
      behind: [document.documentElement, document.body].map(
        (el) => getComputedStyle(el).backgroundColor,
      ),
      page: getComputedStyle(document.querySelector('.sink-phone-page')).backgroundColor,
    };
  });

try {
  const setup = await browser.newContext();
  const call = async (address, method = 'GET', data) => {
    const response = await setup.request.fetch(base + '/api' + address, { method, data });
    if (!response.ok()) throw new Error(`${address}: ${await response.text()}`);
    return response.json();
  };
  await call('/auth/login', 'POST', {
    username: 'admin',
    password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123',
  });
  const { project } = await call('/projects', 'POST', { mode: 'new', name: 'Edge' });
  for (const [harnessId, text] of [
    ['claude', 'Brown chat'],
    ['pi', 'Violet chat'],
    ['pi', 'approve this chat'],
  ]) {
    await call('/sessions', 'POST', { projectId: project.id, harnessId, text });
  }

  const run = async (colorScheme, homeScreen) => {
    const context = await browser.newContext({
      viewport: whole,
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      colorScheme,
      storageState: await setup.storageState(),
    });
    context.setDefaultTimeout(15_000);
    const page = await context.newPage();
    // Chromium can't play a Home Screen window, so there Sink's own stylesheet gets that condition switched on.
    let switched = 0;
    if (homeScreen) {
      await page.route('**/*.css', async (route) => {
        const response = await route.fetch();
        const css = await response.text();
        const on = css.replace(/\(display-mode:\s*standalone\)/g, '(min-width: 0)');
        if (on !== css) switched += 1;
        await route.fulfill({ response, body: on });
      });
    }
    await page.goto(base);
    const where = `${colorScheme}, ${homeScreen ? 'Home Screen' : 'Safari'}`;
    if (homeScreen) check(`${where}: the Home Screen rules are on`, switched > 0);
    const field = page.locator('textarea[data-sink-composer-input]');
    const tints = [];
    for (const [chat, dock] of [
      ['Brown chat', 'permission'],
      ['Brown chat', 'model'],
      ['Violet chat', 'slash'],
      ['approve this chat', 'approval'],
    ]) {
      const name = `${where}, ${chat}, ${dock}`;
      await page.locator('.sink-phone-tree-session', { hasText: chat }).first().click();
      await field.waitFor();
      if (dock === 'permission')
        await page
          .locator('.sink-phone-composer-actions button[aria-label*="ermission"]')
          .first()
          .click();
      else if (dock === 'model') await page.locator('.sink-pill[data-kind="picker"]').click();
      else if (dock === 'slash') await field.fill('/');
      const frame = page.locator('.sink-phone-dock-frame');
      await frame.waitFor();
      await field.blur();
      const still = await look(page);
      check(
        `${name}: the iPhone's corners without the keyboard`,
        still.corners === '62px 62px',
        still,
      );
      check(
        `${name}: nothing behind without the keyboard`,
        still.behind.every((color) => color === still.page),
        still,
      );
      if (homeScreen) await page.screenshot({ path: `${shots}/${colorScheme}-${dock}-closed.png` });

      await field.focus();
      await page.setViewportSize(typing);
      await page.waitForFunction(() => innerHeight === 505);
      await frame.waitFor();
      const up = await look(page);
      check(`${name}: square corners above the keyboard`, up.corners === '0px 0px', up);
      check(`${name}: the color reaches both sides and the keyboard`, up.fills, up);
      check(
        `${name}: ${homeScreen ? 'the window behind the keyboard has the color' : "Safari's window keeps its color"}`,
        up.behind.every((color) => color === (homeScreen ? up.tint : up.page)),
        up,
      );
      tints.push(up.tint);
      if (homeScreen) await page.screenshot({ path: `${shots}/${colorScheme}-${dock}-typing.png` });

      await field.blur();
      await page.setViewportSize(whole);
      await page.waitForFunction(() => innerHeight === 874);
      check(`${name}: the iPhone's corners again`, (await look(page)).corners === '62px 62px');
      if (dock === 'slash') await field.fill('');
      await page.locator('.sink-phone-back').first().click();
      await page.locator('.sink-phone-tree-session').first().waitFor();
      check(
        `${name}: no color left behind after leaving the chat`,
        await page.evaluate(
          () => !document.documentElement.style.getPropertyValue('--phone-behind-keyboard'),
        ),
      );
    }
    check(`${where}: each harness has its own color`, new Set(tints).size === 2, tints);
    await context.close();
  };
  await Promise.all([run('dark', true), run('light', true), run('dark', false)]);
} catch (error) {
  failures.push(error.message);
  console.log('FAIL', error.message);
} finally {
  await browser.close();
}
console.log(`${checks - failures.length} of ${checks} checks passed`);
process.exitCode = failures.length ? 1 : 0;
