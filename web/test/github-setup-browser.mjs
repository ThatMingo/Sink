// Settings → General → Set up GitHub: from the button through GitHub's pages (played by this test) to a connected
// account, and removing it all again. Run against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 \
//   SINK_PROJECTS_DIR=<fake>/projects node web/test/github-setup-browser.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/github-setup-shots';
fs.mkdirSync(shots, { recursive: true });
const projects = process.env.SINK_PROJECTS_DIR ?? '/tmp/fk/projects';
for (const name of ['demo-project', 'second-project'])
  execFileSync('git', ['init', '-q'], { cwd: path.join(projects, name) });
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${ok ? '' : info}`);
};

const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});
const page = await context.newPage();
page.setDefaultTimeout(10_000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const shot = (name) => page.screenshot({ path: path.join(shots, `${name}.png`) });
const openGeneral = async () => {
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'General', exact: true }).first().click();
};

// GitHub's side: each page sends the browser straight on, as it does after the user's click there.
let code = 'bad-code';
let manifest = null;
const seen = [];
await context.route('https://github.com/**', async (route) => {
  const url = new URL(route.request().url());
  seen.push(`${route.request().method()} ${url.pathname}`);
  let to = null;
  if (url.pathname === '/settings/apps/new') {
    manifest = JSON.parse(new URLSearchParams(route.request().postData()).get('manifest'));
    to = `${manifest.redirect_url}?code=${code}&state=${url.searchParams.get('state')}`;
  } else if (url.pathname === '/apps/sink-fake/installations/new') {
    to = `${manifest.setup_url}?installation_id=1&setup_action=install`;
  } else if (url.pathname === '/login/oauth/authorize') {
    to = `${url.searchParams.get('redirect_uri')}?code=x&state=${url.searchParams.get('state')}`;
  }
  await route.fulfill({
    contentType: 'text/html',
    body: to ? `<script>location.replace(${JSON.stringify(to)})</script>` : 'GitHub',
  });
});
// Playwright doesn't pass a redirect on to the test, so Sink's own ones are followed as a page's. Nothing here reaches
// the real GitHub.
await context.route(/\/api\/github\/app\/(created|installed)\?/, async (route) => {
  const answer = await route.fetch({ maxRedirects: 0 });
  const to = new URL(answer.headers().location, base).href;
  await route.fulfill({
    contentType: 'text/html',
    body: `<script>location.replace(${JSON.stringify(to)})</script>`,
  });
});

try {
  await page.goto(base);
  await page.locator('input').nth(0).fill('admin');
  await page.locator('input').nth(1).fill('test-pass-secret-123');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'New project or open folder' }).waitFor();
  const setUp = page.getByRole('button', { name: 'Set up GitHub', exact: true });
  const logIn = page.getByRole('button', { name: 'Log in to GitHub', exact: true });
  const remove = page.getByRole('button', { name: 'Remove', exact: true });
  const removeApp = page.getByRole('button', { name: 'Remove GitHub App', exact: true });

  await openGeneral();
  await setUp.waitFor();
  check('without an App: Set up GitHub, and no App row', (await removeApp.count()) === 0);
  await shot('1-set-up');

  await setUp.click();
  await page.getByText('GitHub setup did not complete').waitFor();
  await setUp.waitFor();
  check('a refused App: Sink says so, back in Settings, ready to try again', true);
  check('the address bar is clean again', new URL(page.url()).hash === '', page.url());

  code = 'good-code';
  seen.length = 0;
  await setUp.click();
  await page.getByText('fake-user').waitFor();
  check(
    'create, install and log in follow each other',
    seen.join() ===
      'POST /settings/apps/new,GET /apps/sink-fake/installations/new,GET /login/oauth/authorize',
    seen.join(),
  );
  check(
    "GitHub gets this Sink's own address",
    manifest.callback_urls[0] === `${base}/api/github/callback`,
  );
  check('the App row is there', await removeApp.isVisible());
  await shot('2-connected');

  // The Git Panel hears of the login too: Create on GitHub can be chosen only with one.
  await page.keyboard.press('Escape');
  await page.locator('[aria-label="Git"]').first().click();
  await page.getByRole('button', { name: 'Add remote', exact: true }).first().click();
  const create = page.getByText('Create on GitHub', { exact: true });
  await create.click();
  await page
    .getByText(/Private/)
    .first()
    .waitFor();
  check('the Git Panel offers Create on GitHub', true);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await openGeneral();

  const [popup] = await Promise.all([
    context.waitForEvent('page'),
    page.getByRole('button', { name: 'Choose repositories' }).click(),
  ]);
  check('Choose repositories opens GitHub in a new tab', page.url().startsWith(base));
  await popup.close();

  await remove.click();
  await logIn.waitFor();
  check('Remove ends the login and keeps the App', await removeApp.isVisible());
  await logIn.click();
  await page.getByText('fake-user').waitFor();
  check('logging in again needs no new App', true);

  await removeApp.click();
  await page.getByText('Remove the GitHub App from Sink?').waitFor();
  await shot('3-remove-app');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  check('Cancel keeps it', await page.getByText('fake-user').isVisible());
  await removeApp.click();
  await page
    .getByRole('dialog')
    .last()
    .getByRole('button', { name: 'Remove', exact: true })
    .click();
  await setUp.waitFor();
  check('removing the App ends the login too', (await page.getByText('fake-user').count()) === 0);
  await page.reload();
  await openGeneral();
  await setUp.waitFor();
  check('still so after a reload', true);
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (error) {
  await shot('failed');
  check('ran to the end', false, error.message);
} finally {
  await browser.close();
}
console.log(`${checks - failed} of ${checks} checks passed`);
process.exit(failed ? 1 : 0);
