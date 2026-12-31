// "What's new" (docs/NEW DOCS/SETTINGS.md, "New versions"): it opens by itself once after an update, on the phone too,
// from the button in Settings → General at any time, and never by itself when it is turned off.
// Needs a fresh fake Sink with SINK_FAKE_WHATS_NEW=on: node web/test/run-browser-tests.mjs whats-new
import fs from 'node:fs';
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/whats-new-shots';
fs.mkdirSync(shots, { recursive: true });
let checks = 0;
const failures = [];
const check = (name, ok, info = '') => {
  checks += 1;
  if (ok) return;
  failures.push(name);
  console.log(`FAIL ${name} ${info}`);
};
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
const errors = [];
const { defaultBrowserType: _, ...iphone } = devices['iPhone 15'];
const open = async (options) => {
  const context = await browser.newContext(options);
  // GitHub itself isn't asked: only the address counts.
  await context.route('https://github.com/**', (route) => route.fulfill({ body: 'GitHub' }));
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto(base);
  await page.locator('#sink-login-username').fill('admin');
  await page.locator('input[type=password]').fill('test-pass-secret-123');
  await page.locator('button[type=submit]').click();
  return page;
};
const windowOf = (page) => page.getByRole('dialog', { name: 'What’s new in Sink 0.3.0' });
const headings = (page) => windowOf(page).locator('.sink-md h2').allInnerTexts();
/** Reloads, and waits until Sink said whether there is something to show. */
const reload = async (page) => {
  const answered = page.waitForResponse((r) => r.url().endsWith('/api/whats-new'));
  await page.reload();
  await answered;
  await page.waitForTimeout(500);
};
/** The whole window and its button are on the screen, and the notes scroll inside it. */
const fits = async (page, name) => {
  const { width, height } = page.viewportSize();
  const box = await windowOf(page).boundingBox();
  const inside = box.x >= 0 && box.y >= 0 && box.x + box.width <= width;
  check(`${name}: it fits`, inside && box.y + box.height <= height, JSON.stringify(box));
  const done = await windowOf(page).getByRole('button', { name: 'Done' }).boundingBox();
  check(`${name}: Done is visible`, done.y + done.height <= height, JSON.stringify(done));
  const list = windowOf(page).locator('.sink-soft-edges');
  check(`${name}: the notes scroll`, await list.evaluate((e) => e.scrollHeight > e.clientHeight));
};
let last;
try {
  // Two devices at the same moment: both show it, and closing it on one is enough.
  const phone = (last = await open(iphone));
  await windowOf(phone).waitFor();
  check('phone: every skipped version', (await headings(phone)).join() === '0.3.0,0.2.0');
  await fits(phone, 'phone');
  await phone.screenshot({ path: `${shots}/1-phone.png` });

  const page = (last = await open({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
  }));
  await windowOf(page).waitFor();
  check('every skipped version, newest first', (await headings(page)).join() === '0.3.0,0.2.0');
  await fits(page, 'computer');
  await page.screenshot({ path: `${shots}/2-after-update.png` });
  const popup = page.waitForEvent('popup');
  await windowOf(page).getByRole('button', { name: 'Open on GitHub' }).click();
  await (await popup).waitForURL(/github/);
  const address = (await popup).url();
  check(
    'the button at the top opens GitHub',
    address === 'https://github.com/ThatMingo/Sink/blob/master/CHANGELOG.md',
    address,
  );
  await (await popup).close();

  await reload(page);
  check('not closed yet, it comes back after a reload', await windowOf(page).isVisible());
  const seen = page.waitForResponse((r) => r.url().endsWith('/api/whats-new/seen'));
  await windowOf(page).getByRole('button', { name: 'Done' }).click();
  await seen;
  await reload(page);
  check('closed, it does not come back', (await windowOf(page).count()) === 0);

  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'General', exact: true }).first().click();
  const row = page.locator('#setting-general-whats-new');
  await row.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/3-settings.png` });
  await page.getByRole('button', { name: 'What’s new', exact: true }).click();
  await windowOf(page).waitFor();
  check('the button shows every version', (await headings(page)).join() === '0.3.0,0.2.0,0.1.0');
  await page.keyboard.press('Escape');
  await windowOf(page).waitFor({ state: 'detached' });
  check('Escape closes only the window, not Settings', await row.isVisible());
  const toggle = page.getByRole('switch', { name: 'Show what’s new after an update' });
  check('the switch is on by default', (await toggle.getAttribute('aria-checked')) === 'true');
  await toggle.click();
  await page.waitForTimeout(500);
  await reload(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'General', exact: true }).first().click();
  check('off stays off', (await toggle.getAttribute('aria-checked')) === 'false');
  await page.getByRole('button', { name: 'What’s new', exact: true }).click();
  check(
    'turned off, the button still works',
    await windowOf(page)
      .waitFor()
      .then(() => true),
  );

  last = phone;
  await reload(phone);
  check('closed on the computer, it is gone on the phone', (await windowOf(phone).count()) === 0);
  await phone.getByRole('button', { name: 'Phone Settings' }).click();
  await phone.getByRole('button', { name: 'General', exact: true }).click();
  await phone.getByRole('button', { name: 'What’s new', exact: true }).click();
  await windowOf(phone).waitFor();
  await fits(phone, 'phone, from General');
  await windowOf(phone).getByRole('button', { name: 'Done' }).click();
  await windowOf(phone).waitFor({ state: 'detached' });
  await phone.screenshot({ path: `${shots}/4-phone-general.png` });
  check('no errors on the page', errors.length === 0, errors.join('; '));
} catch (err) {
  await last?.screenshot({ path: `${shots}/failed.png` }).catch(() => {});
  check('the test ran to its end', false, String(err));
}
await browser.close();
console.log(`${checks - failures.length}/${checks} checks passed`);
process.exit(failures.length ? 1 : 0);
