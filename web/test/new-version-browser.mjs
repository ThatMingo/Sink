// "Sink 1.5.0 is available" (docs/NEW DOCS/SETTINGS.md, "New versions"): the notification, Settings → General with the
// update command, Dismiss that lasts, and the switch that turns it off.
// Needs a fresh fake Sink with SINK_FAKE_NEW_VERSION=1.5.0: node web/test/run-browser-tests.mjs new-version
import fs from 'node:fs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/new-version-shots';
fs.mkdirSync(shots, { recursive: true });
const COMMAND =
  'curl -fsSL -o compose.yaml https://github.com/ThatMingo/Sink/releases/latest/download/compose.yaml && docker compose pull && docker compose up -d';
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
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  permissions: ['clipboard-read', 'clipboard-write'],
});
const page = await context.newPage();
page.setDefaultTimeout(10_000);
const errors = [];
page.on('pageerror', (err) => errors.push(err.message));
const sees = (locator) =>
  locator.waitFor({ timeout: 10_000 }).then(
    () => true,
    () => false,
  );
const notice = page
  .getByRole('region', { name: 'Notifications' })
  .getByText('Sink 1.5.0 is available');
const openGeneral = async () => {
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'General', exact: true }).first().click();
  await page.locator('#setting-general-new-versions').scrollIntoViewIfNeeded();
};
const reload = async () => {
  const answered = page.waitForResponse((r) => r.url().endsWith('/api/updates'));
  await page.reload();
  await page.locator('[data-sink-main-area]').waitFor();
  await answered;
};
try {
  await page.goto(base);
  await page.locator('#sink-login-username').fill('admin');
  await page.locator('input[type=password]').fill('test-pass-secret-123');
  await page.locator('button[type=submit]').click();
  await page.locator('[data-sink-main-area]').waitFor();

  check('a notification says that a new version is there', await sees(notice));
  const link = page.getByRole('link', { name: 'What’s new', exact: true });
  const notes = 'https://github.com/ThatMingo/Sink/releases/tag/v1.5.0';
  check('it links to the notes', (await link.getAttribute('href')) === notes);
  await page.screenshot({ path: `${shots}/1-notification.png` });

  await page.getByRole('button', { name: 'Copy update command' }).click();
  check('Copy says so', await sees(page.getByText('Copied the update command')));
  const copied = () => page.evaluate(() => navigator.clipboard.readText());
  check('the command is copied', (await copied()) === COMMAND, await copied());
  await notice.waitFor({ state: 'detached' });
  await reload();
  await page.waitForTimeout(500);
  check('it does not come back after a reload', (await notice.count()) === 0);

  await openGeneral();
  const box = page.locator('#setting-general-update');
  check('Settings still says it', await sees(box.getByText('Sink 1.5.0 is available')));
  check('Settings shows the command', await sees(box.getByText(COMMAND)));
  await page.evaluate(() => navigator.clipboard.writeText(''));
  await box.getByRole('button', { name: 'Copy', exact: true }).click();
  await page.getByText('Copied the update command').first().waitFor();
  check('Copy in Settings copies it', (await copied()) === COMMAND);
  await page.screenshot({ path: `${shots}/2-settings.png` });

  const toggle = page.getByRole('switch', { name: 'Tell me about new versions' });
  await toggle.click();
  await box.waitFor({ state: 'detached' });
  check('turned off, Settings no longer says it', true);
  await page.evaluate(() => localStorage.removeItem('sink-new-version-seen'));
  await reload();
  await page.waitForTimeout(500);
  check('turned off, no notification', (await notice.count()) === 0);
  await openGeneral();
  check('it stays off', (await toggle.getAttribute('aria-checked')) === 'false');
  await toggle.click();
  check('turned on again, it is back', await sees(box));
  check('and the notification too', await sees(notice));
  check('no errors on the page', errors.length === 0, errors.join('; '));
} catch (err) {
  await page.screenshot({ path: `${shots}/failed.png` }).catch(() => {});
  check('the test ran to its end', false, String(err));
}
await browser.close();
console.log(`${checks - failures.length}/${checks} checks passed`);
process.exit(failures.length ? 1 : 0);
