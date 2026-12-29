// Settings → General → Log out (Review C, the rest, finding 3): it ends this browser's sign-in on the server too,
// says so when it can't, and the sign-in page says how long a sign-in lasts. And the harness card says Uninstall.
// Run against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/log-out-browser.mjs
import fs from 'node:fs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/log-out-shots';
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
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});
page.setDefaultTimeout(10_000);
const signIn = async () => {
  await page.locator('#sink-login-username').fill('admin');
  await page
    .locator('input[type=password]')
    .fill(process.env.SINK_PASSWORD ?? 'test-pass-secret-123');
  await page.locator('button[type=submit]').click();
  await page.locator('[data-sink-main-area]').waitFor();
};
try {
  await page.goto(base);
  await page.locator('#sink-login-username').waitFor();
  check(
    'the sign-in page says how long',
    await page.getByText('until you haven’t used Sink for a year').isVisible(),
  );
  await signIn();
  const start = await (await page.request.get(base + '/api/bootstrap')).json();
  const projectId = start.projects[0].id;
  await page.request.put(base + '/api/layout', {
    data: { layout: { ...start.layout, activeProjectId: projectId, activeSessionId: null } },
  });
  await page.reload();
  await page.locator('[data-sink-main-area]').waitFor();

  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.getByText('Harnesses', { exact: true }).first().click();
  const uninstall = page.getByRole('button', { name: 'Uninstall', exact: true });
  await page.getByText('Codex', { exact: true }).first().click();
  await uninstall.first().waitFor();
  check('the card of a harness says Uninstall', true);
  await page.screenshot({ path: `${shots}/1-harness.png` });

  await page
    .getByPlaceholder(/search/i)
    .first()
    .fill('logout');
  await page.getByText('Log out', { exact: true }).first().click();
  const button = page.getByRole('button', { name: 'Log out', exact: true }).last();
  await button.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${shots}/2-log-out.png` });

  await page.route('**/api/auth/logout', (r) => r.abort());
  await button.click();
  await page.getByText('Could not log out').first().waitFor();
  check('a Log out that fails says so, and stays signed in', await button.isEnabled());
  await page.unroute('**/api/auth/logout');

  const cookies = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join('; ');
  const asBefore = async () =>
    (await fetch(base + '/api/bootstrap', { headers: { cookie: cookies } })).status;
  check('signed in before', (await asBefore()) === 200);
  await button.click();
  await page.locator('#sink-login-username').waitFor();
  check('Log out ends on the sign-in page', true);
  check('the old sign-in is refused', (await asBefore()) === 401);
  await page.reload();
  await page.locator('#sink-login-username').waitFor();
  check('also after loading the page again', true);
  await signIn();
  check('signing in again works', true);
} catch (err) {
  failed += 1;
  console.log(`FAIL ${err}`);
  await page.screenshot({ path: `${shots}/failed.png` });
} finally {
  await browser.close();
}
console.log(`Log out: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
