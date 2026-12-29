// `sink-settings` (SETTINGS.md "Agents asking for a change"): a theme attached to a chat is applied by the agent once the
// owner allows it, Undo takes it back, and it can be read whatever the theme; asked outside a chat it is a notice.
// Needs a fresh fake Sink with an agents' box:
//   SINK_FAKE_PACKAGES=on node --import tsx server/test/fake-server.ts /tmp/look 3091
// (its door for the command is at the port + 6).
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const door = `127.0.0.1:${Number(new URL(base).port) + 6}`;
const shots = process.env.SHOTS_DIR ?? '/tmp/sink-settings-shots';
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
const file = (name) => fileURLToPath(new URL(`../../${name}`, import.meta.url));
const inTerminal = (...args) =>
  new Promise((resolve) =>
    execFile(
      file('docker/sink-settings'),
      args,
      { env: { ...process.env, SINK_INSTALL_DOOR: door } },
      (err, out, more) => resolve({ code: err ? err.code : 0, out: out + more }),
    ),
  );
const dark = JSON.parse(fs.readFileSync(file('docs/help/theme-dark.json'), 'utf8'));
const theme = (name, colors) => ({
  name: `${name.toLowerCase()}.json`,
  mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify({ ...dark, name, colors: { ...dark.colors, ...colors } })),
});

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const errors = [];
async function signIn(options) {
  const page = await (await browser.newContext(options)).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  await page.locator('#sink-login-username').fill('admin');
  await page.locator('input[type=password]').fill('test-pass-secret-123');
  await page.locator('button[type=submit]').click();
  return page;
}
const notices = (page) => page.getByRole('region', { name: 'Notifications' });
const undoOf = (page) => notices(page).getByRole('status').filter({ hasText: 'Changed: ' });
const surface = (page) =>
  page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--surface-2').trim(),
  );
const until = async (what, look) => {
  for (let i = 0; i < 50; i++) {
    if (await look()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  console.log(`gave up waiting: ${what}`);
  return false;
};

try {
  const page = await signIn({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: 'dark',
  });
  const api = async (method, path, data) => {
    const res = await page.request.fetch(`${base}/api${path}`, {
      method,
      data,
      headers: { origin: base },
    });
    if (!res.ok()) throw new Error(`${method} ${path}: ${res.status()} ${await res.text()}`);
    return res.json();
  };
  const look = async () => (await api('GET', '/settings')).appearance;
  await page.getByRole('button', { name: 'Settings', exact: true }).first().waitFor();
  const { project } = await api('POST', '/projects', { name: 'films' });
  const { session } = await api('POST', '/sessions', {
    projectId: project.id,
    harnessId: 'codex',
    text: 'hello',
  });
  const { layout } = await api('GET', '/bootstrap');
  await api('PUT', '/layout', {
    layout: { ...layout, activeProjectId: project.id, activeSessionId: session.id },
  });
  await page.reload();

  // The way a tester did it: attach the theme, tell the agent, Allow.
  const box = page.locator('textarea').first();
  const send = async (text, attached) => {
    if (attached) {
      await page.locator('input[type=file][multiple]').first().setInputFiles(attached);
      await page.getByText(attached.name).last().waitFor();
    }
    await box.fill(text);
    await box.press('Enter');
  };
  const card = page.locator('.sink-approval-card').first();
  const own = await surface(page);
  await send('sink-settings load-theme harbor.json', theme('Harbor', { 'surface-2': '#10263a' }));
  await card.waitFor();
  check('the card says old and new', await card.getByText('Default → Harbor').isVisible());
  check('and nothing has changed yet', (await surface(page)) === own);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${shots}/1-card.png` });
  await card.getByRole('button', { name: 'Allow', exact: true }).click();
  check(
    'the theme shows',
    await until('the theme', async () => (await surface(page)) === '#10263a'),
  );
  await page.getByText('Done. Dark theme: Harbor').first().waitFor();
  await undoOf(page).waitFor();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${shots}/2-undo.png` });
  await undoOf(page).getByRole('button', { name: 'Undo', exact: true }).click();
  check(
    'Undo brings the old look back',
    await until('undo', async () => (await surface(page)) === own),
  );
  check('and the theme is gone', (await api('GET', '/themes')).themes.length === 0);

  // A theme nobody can read: the way back can still be read.
  const black = Object.fromEntries(
    Object.keys(dark.colors).map((role) => [
      role,
      role.startsWith('on-tint') ? '#00000000' : '#000000',
    ]),
  );
  await send('sink-settings load-theme night.json', theme('Night', black));
  await card.getByText('Low contrast').waitFor();
  await page.screenshot({ path: `${shots}/3-low-contrast.png` });
  await card.getByRole('button', { name: 'Allow', exact: true }).click();
  await until('the black theme', async () => (await surface(page)) === '#000000');
  await undoOf(page).waitFor();
  const seen = await undoOf(page).evaluate((el) => [
    getComputedStyle(el).backgroundColor,
    getComputedStyle(el.querySelector('.sink-toast-title')).color,
    getComputedStyle(el.querySelector('button')).color,
  ]);
  check('Undo is in Sink’s own colors', new Set(seen).size > 1 && seen[0] !== 'rgb(0, 0, 0)', seen);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${shots}/4-unreadable.png` });
  await undoOf(page).getByRole('button', { name: 'Undo', exact: true }).click();
  await until('undo', async () => (await surface(page)) === own);

  await send('sink-settings chat-text-size 20');
  await card.getByText('14 px → 20 px').waitFor();
  await card.getByRole('button', { name: 'Deny', exact: true }).click();
  await page.getByText('The owner said no to this change.').first().waitFor();
  check('Deny changes nothing', (await api('GET', '/settings')).chat.textSize === 14);

  // Outside a chat, on the computer and on a phone.
  const phone = await signIn({ ...devices['iPhone 15'], defaultBrowserType: undefined });
  await phone.locator('.sink-toast-banner, [data-phone-shell], main, body').first().waitFor();
  const first = inTerminal('corners', 'square');
  const notice = notices(page).locator('[role=alert]', { hasText: 'Change Sink: Corners' });
  await notice.getByText('Rounded → Square').waitFor();
  const small = notices(phone).locator('[role=alert]', { hasText: 'Change Sink: Corners' });
  await small.waitFor();
  await phone.waitForTimeout(400);
  await page.screenshot({ path: `${shots}/5-outside.png` });
  await phone.screenshot({ path: `${shots}/6-phone.png` });
  const allow = await small.getByRole('button', { name: 'Allow', exact: true }).boundingBox();
  check('the phone’s buttons are big enough', allow.height >= 32, JSON.stringify(allow));
  await small.getByRole('button', { name: 'Allow', exact: true }).click();
  check('Allow on the phone', (await first).code === 0);
  check('counts everywhere', (await look()).corners === 'square');
  check(
    'and the computer’s notice goes',
    await until('no notice', async () => !(await notice.count())),
  );
  await undoOf(phone).waitFor();
  await phone.waitForTimeout(400);
  await phone.screenshot({ path: `${shots}/7-phone-undo.png` });
  await undoOf(phone).getByRole('button', { name: 'Dismiss notification' }).click();
  check(
    'closing Undo closes it everywhere',
    await until('gone', async () => !(await undoOf(page).count())),
  );
  check('and keeps the change', (await look()).corners === 'square');

  const second = inTerminal('corners', 'soft');
  await notice.getByRole('button', { name: 'Dismiss notification' }).click();
  const closed = await second;
  check('a notice put away is told', /closed without an answer/.test(closed.out), closed.out);

  // A card on the phone.
  await api('POST', `/sessions/${session.id}/turns`, { text: 'sink-settings appearance light' });
  await phone.goto(`${base}/?session=${session.id}`);
  const phoneCard = phone.locator('.sink-approval-card').first();
  if (await until('the card on the phone', () => phoneCard.isVisible())) {
    await phone.waitForTimeout(400);
    await phone.screenshot({ path: `${shots}/8-phone-card.png` });
  } else await phone.screenshot({ path: `${shots}/8-phone-no-card.png` });
  await card.getByRole('button', { name: 'Allow', exact: true }).click();
  await until('light', async () => (await look()).theme === 'light');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${shots}/9-light.png` });
  check('no errors on the page', errors.length === 0, errors.join('; '));
} catch (err) {
  failed += 1;
  console.log(`FAIL stopped: ${err.stack}`);
} finally {
  await browser.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
