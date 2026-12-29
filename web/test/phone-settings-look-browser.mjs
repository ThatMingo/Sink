// Phone Settings: the toggle and the text size stepper have the phone's sizes (DESIGN.md), every screen below Projects
// has the same title bar, and Claude Code's roles are the same list as in Settings → Models.
//   node --import tsx server/test/fake-server.ts /tmp/fk 3091   (fresh folder)
//   SINK_URL=http://127.0.0.1:3091 node web/test/phone-settings-look-browser.mjs
// Screenshots go to SINK_SCREENSHOTS (default /tmp/phone-settings-look).
import { mkdir } from 'node:fs/promises';

const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SINK_SCREENSHOTS ?? '/tmp/phone-settings-look';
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
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);
const login = { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' };
const OWN = "Claude Code's own choice";

async function open(options) {
  const context = await browser.newContext({ reducedMotion: 'reduce', ...options });
  context.setDefaultTimeout(8000);
  await context.request.post(base + '/api/auth/login', { data: login });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(base);
  await page.locator('.sink-phone-page').waitFor();
  const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' });
  const roles = async () =>
    (await (await context.request.get(base + '/api/settings')).json()).litellm;
  return { context, page, errors, button, roles };
}

const box = (locator) =>
  locator.evaluate((el) => {
    const { left, right, top, bottom, width, height } = el.getBoundingClientRect();
    return { left, right, top, bottom, width, height };
  });

try {
  for (const model of ['iPhone SE', 'iPhone 15', 'iPhone 15 Pro Max', 'iPhone 15 landscape']) {
    for (const colorScheme of ['light', 'dark']) {
      const at = `${model}, ${colorScheme}`;
      const file = (name) =>
        `${shots}/${model.toLowerCase().replaceAll(' ', '-')}-${colorScheme}-${name}.png`;
      const { context, page, errors, button } = await open({ ...devices[model], colorScheme });
      const bar = async (dialog = '') => {
        const root = dialog ? page.locator(dialog) : page.locator('.sink-phone-settings');
        const header = root.locator('.sink-phone-title-bar');
        const [back, title] = [
          await box(header.locator('button').first()),
          await box(header.locator('h1')),
        ];
        const line = await header.evaluate((el) => getComputedStyle(el).borderBottomWidth);
        const align = await header.locator('h1').evaluate((el) => getComputedStyle(el).textAlign);
        return { back: back.left, title: title.left, line, align };
      };
      const noSideways = async (name) =>
        check(
          `${at}: ${name} doesn't scroll sideways`,
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        );

      await button('Transfers').first().click();
      const transfers = await bar('.sink-phone-files');
      check(`${at}: no line under the title bar`, transfers.line === '0px', transfers);
      await button('Back').click();

      await button('Phone Settings').click();
      const settings = await bar();
      check(
        `${at}: Settings and Transfers have the same title bar`,
        JSON.stringify(settings) === JSON.stringify(transfers),
        { settings, transfers },
      );

      await button('Projects').click();
      const toggle = page.getByRole('switch', { name: 'Group by harness' });
      const size = await box(toggle);
      check(`${at}: the toggle is 50 × 30`, size.width === 50 && size.height === 30, size);
      for (const on of [true, false]) {
        await toggle.click();
        await page.waitForTimeout(200);
        const knob = await box(toggle.locator('.sink-toggle-knob'));
        const now = await box(toggle);
        const gap = on ? now.right - knob.right : knob.left - now.left;
        check(`${at}: the knob is 2 from the edge, ${on}`, Math.abs(gap - 2) < 0.1, { gap });
      }
      await button('Back').click();

      await button('Appearance').click();
      const theme = await box(button(/^Theme/));
      const row = await box(page.locator('.sink-phone-text-size'));
      const stepper = await box(page.getByRole('group', { name: 'Text size' }));
      check(`${at}: the stepper is a 44 tall pill`, stepper.height === 44, stepper);
      check(
        `${at}: the text size row is no taller than the others`,
        row.height < theme.height,
        row,
      );
      check(`${at}: the stepper ends where the rows end`, row.right - stepper.right === 16, {
        row,
        stepper,
      });
      check(
        `${at}: the stepper has its own surface`,
        (await page
          .getByRole('group', { name: 'Text size' })
          .evaluate((el) => getComputedStyle(el).backgroundColor)) !== 'rgba(0, 0, 0, 0)',
      );
      await page.screenshot({ path: file('appearance') });
      await button('Back').click();

      await button('Harnesses and models').click();
      await button(/^Codex/).click();
      check(`${at}: Codex has no roles`, (await button(/^Opus model/).count()) === 0);
      await button('Back').click();
      await button(/^Claude Code/).click();
      for (const role of ['Opus', 'Sonnet', 'Haiku', 'Subagent'])
        check(
          `${at}: ${role} has a row`,
          (await button(new RegExp(`^${role} model`)).count()) === 1,
        );
      await noSideways('Claude Code');
      await page.screenshot({ path: file('roles') });
      await button(/^Haiku model/).click();
      await noSideways('Haiku model');
      await page.screenshot({ path: file('role') });
      check(`${at}: no page errors`, errors.length === 0, errors);
      await context.close();
    }
  }

  // The roles themselves: saved for all of Sink, shown again, put back, and a failed save says so.
  const phone = await open(devices['iPhone 15']);
  const { page, button, roles } = phone;
  const before = await roles();
  const toClaude = async () => {
    await button('Phone Settings').click();
    await button('Harnesses and models').click();
    await button(/^Claude Code/).click();
  };
  await toClaude();
  const KEYS = {
    Opus: 'claudeOpusModel',
    Sonnet: 'claudeSonnetModel',
    Haiku: 'claudeHaikuModel',
    Subagent: 'claudeHelperModel',
  };
  for (const [role, key] of Object.entries(KEYS)) {
    await button(new RegExp(`^${role} model`)).click();
    await button(/^pc\/demo/).click();
    await button(new RegExp(`^${role} model.*pc/demo`)).waitFor();
    const saved = await roles();
    check(`${role} is saved for all of Sink`, /^sink-[^/]+\/pc\/demo$/.test(saved[key]), saved);
  }
  await page.reload();
  await toClaude();
  await button(/^Opus model.*pc\/demo/).click();
  check(
    'the chosen model is ticked',
    (await button(/^pc\/demo/).getAttribute('aria-pressed')) === 'true',
  );
  await button('Back').click();

  await phone.context.request.patch(base + '/api/settings', {
    data: { litellm: { claudeHaikuModel: 'sink-gone/old-model' } },
  });
  await button(/^Haiku model.*old-model.*provider removed/).waitFor();
  check('a removed model says why', true);

  await page.route('**/api/settings', (route) =>
    route.request().method() === 'GET' ? route.continue() : route.fulfill({ status: 500 }),
  );
  await button(/^Opus model/).click();
  await button(new RegExp(`^${OWN}`)).click();
  await page.getByText('Could not save the setting').first().waitFor();
  check('a failed save keeps the old model', (await button(/^Opus model.*pc\/demo/).count()) === 1);
  await page.unroute('**/api/settings');

  for (const [role, key] of Object.entries(KEYS)) {
    await button(new RegExp(`^${role} model`)).click();
    await button(new RegExp(`^${OWN}`)).click();
    await button(new RegExp(`^${role} model.*${OWN}`)).waitFor();
    check(`${role} is back to Claude Code's own choice`, (await roles())[key] === '');
  }
  const after = await roles();
  check('nothing else changed', JSON.stringify(after) === JSON.stringify({ ...before }), after);
  await phone.context.close();
} catch (error) {
  failures.push(error.message);
  console.log('FAIL', error.message);
} finally {
  await browser.close();
}
console.log(`${checks} checks, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
