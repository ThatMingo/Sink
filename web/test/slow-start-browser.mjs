// Sink open while the agents' box starts late, as after an update (owner, 2026-12-28): a calm message, nothing locked,
// no error toasts, no errors in the log, and everything works by itself once the box is there, without a reload.
// Needs a fake Sink with a box that is away at its start:
//   mkdir -p /tmp/box/box && touch /tmp/box/box/gone
//   SINK_FAKE_PACKAGES=on node --import tsx server/test/fake-server.ts /tmp/box 3091      (SINK_FAKE_DIR is that folder)
// With the box there at the start, the test sends it away first.
import fs from 'node:fs';
import path from 'node:path';
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const box = path.join(process.env.SINK_FAKE_DIR ?? '/tmp/box', 'box');
const shots = process.env.SHOTS_DIR ?? '/tmp/slow-start-shots';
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
const gone = path.join(box, 'gone');
const STARTING = 'Sink is still starting. This can take a few minutes after an update.';

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const errors = [];
async function open(options) {
  const page = await (await browser.newContext(options)).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  await page.locator('#sink-login-username').fill('admin');
  await page.locator('input[type=password]').fill('test-pass-secret-123');
  await page.locator('button[type=submit]').click();
  await page.locator('#sink-login-username').waitFor({ state: 'detached' });
  return page;
}
const api = (page, url, body) =>
  page.evaluate(
    async ([url, body]) =>
      (
        await fetch(`/api${url}`, {
          method: body ? 'POST' : 'GET',
          headers: { 'content-type': 'application/json' },
          body: body ? JSON.stringify(body) : undefined,
        })
      ).json(),
    [url, body],
  );
const composer = (page) => page.locator('[data-sink-composer-input]').first();
const placeholder = async (page, text) => {
  for (let i = 0; i < 80; i += 1) {
    if ((await composer(page).getAttribute('placeholder')) === text) return true;
    await page.waitForTimeout(250);
  }
  return false;
};

try {
  const page = await open({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: 'dark',
  });
  await composer(page).waitFor();
  // A chat with a reply, made while the box is there.
  fs.rmSync(gone, { force: true });
  await page.waitForTimeout(3000);
  const { projects } = await api(page, '/bootstrap');
  for (const p of projects) fs.writeFileSync(path.join(p.path, 'README.md'), '# Here');
  await composer(page).fill('hello');
  await composer(page).press('Enter');
  await page.waitForFunction(
    async () => {
      const { sessions } = await (await fetch('/api/bootstrap')).json();
      return sessions.length > 0 && sessions.every((s) => !s.activeTurnId);
    },
    null,
    { timeout: 30_000, polling: 500 },
  );

  // The box goes, as in an update, and Sink is opened while it is away.
  fs.writeFileSync(gone, '');
  await page.waitForTimeout(1000);
  await page.reload();
  await composer(page).waitFor();
  check('the message box says it calmly', await placeholder(page, STARTING));
  // File Explorer is what showed the red error (owner's picture).
  await page.getByRole('tab', { name: 'File Explorer', exact: true }).first().click();
  // Longer than any single question waits for the box (30 seconds).
  await api(page, '/harnesses');
  await page.waitForTimeout(34_000);
  const toasts = await page.getByRole('region', { name: 'Notifications' }).innerText();
  check('only the box is spoken of', !/could not|failed|not reachable/i.test(toasts), toasts);
  const away = await api(page, '/bootstrap');
  check(
    'no chat is locked',
    away.sessions.every((s) => !s.readOnly),
    JSON.stringify(away.sessions.map((s) => s.readOnlyReason)),
  );
  check(
    'the harnesses are being waited for',
    away.harnesses.every((h) => h.connectionState !== 'disconnected'),
  );
  const body = await page.locator('body').innerText();
  check('no technical words on the screen', !/ECONNREFUSED|not reachable/.test(body));
  const report = await api(page, '/diagnostics');
  check(
    'nothing piles up in the log',
    !report.recentErrors.some((e) => /still starting|not reachable/.test(e.message)),
    JSON.stringify(report.recentErrors),
  );
  await page.screenshot({ path: `${shots}/starting.png` });

  // A message can be written meanwhile, and is sent once it can be.
  await composer(page).fill('written while it starts');
  await composer(page).press('Enter');
  check('it is not sent yet', (await composer(page).inputValue()) === 'written while it starts');
  await page.screenshot({ path: `${shots}/written.png` });

  const phone = await open({ ...devices['iPhone 15'], colorScheme: 'light' });
  await phone.getByText('The agents’ box is starting').waitFor({ timeout: 15_000 });
  await phone.screenshot({ path: `${shots}/phone.png` });

  // It comes: everything goes on by itself.
  fs.rmSync(gone, { force: true });
  await page
    .getByRole('region', { name: 'Notifications' })
    .getByText('The agents’ box is starting')
    .waitFor({ state: 'detached', timeout: 10_000 });
  await page.waitForFunction(
    async () => {
      const { harnesses } = await (await fetch('/api/bootstrap')).json();
      return harnesses.filter((h) => h.installed).every((h) => h.connectionState === 'connected');
    },
    null,
    { timeout: 20_000, polling: 300 },
  );
  const file = page.getByText('README.md', { exact: true }).first();
  await file.waitFor({ timeout: 10_000 }).catch(() => undefined);
  check('File Explorer shows the files without a reload', await file.isVisible());
  await page.screenshot({ path: `${shots}/ready.png` });
  await composer(page).press('Enter');
  await page.getByText('written while it starts').first().waitFor();
  for (let i = 0; i < 40 && (await composer(page).inputValue()); i += 1)
    await page.waitForTimeout(250);
  check('the message is sent without a reload', (await composer(page).inputValue()) === '');
  await phone
    .getByText('The agents’ box is starting')
    .waitFor({ state: 'detached', timeout: 10_000 });
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (err) {
  failed += 1;
  console.log('FAIL crashed', err?.message ?? err);
} finally {
  fs.rmSync(gone, { force: true });
  await browser.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
