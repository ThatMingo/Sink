// Changing the theme while a chat is open: nothing on the page keeps a color of the earlier theme (owner's bug,
// 2026-12-27: the frame around the message box stayed mixed with a black theme until a reload). After every way a theme
// can change, the open page must have the same colors as the page loaded again.
// Needs a fresh fake Sink with an agents' box:
//   SINK_FAKE_PACKAGES=on node --import tsx server/test/fake-server.ts /tmp/look 3091
//   SINK_URL=http://127.0.0.1:3091 node web/test/theme-switch-browser.mjs
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/sink-theme-switch-shots';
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
const file = (name) => fileURLToPath(new URL(`../../docs/help/${name}`, import.meta.url));
const themeText = (name, kind, colors) => {
  const theme = JSON.parse(fs.readFileSync(file(`theme-${kind}.json`), 'utf8'));
  return JSON.stringify({ ...theme, name, colors: { ...theme.colors, ...colors } });
};
const night = { 'surface-1': '#000000', 'surface-2': '#000000', 'surface-3': '#102030' };
const paper = { 'surface-2': '#f0e0c0', 'surface-3': '#e0d0a0', 'text-1': '#201000' };

const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);
const errors = [];

/** The colors every kind of element shows, and what the message box's own colors come to. */
const colorsOf = (page) =>
  page.evaluate(() => {
    const seen = new Set();
    const add = (key) => seen.add(key);
    const inNotice = (el) => el.closest('[role=region][aria-label=Notifications]');
    for (const el of document.querySelectorAll('body, body *')) {
      const box = el.getBoundingClientRect();
      if (!box.width || !box.height || inNotice(el)) continue;
      const css = getComputedStyle(el);
      // Without what differs for other reasons: the Panel used last, and the number of a drawing.
      const kind = String(el.className?.baseVal ?? el.className).replace(
        /dv-(in)?active-group/,
        '',
      );
      const stroke = css.stroke.replace(/mermaid-\d+/, '');
      const name = el.tagName === 'BUTTON' ? (el.ariaLabel ?? el.innerText).slice(0, 40) : '';
      add(
        `${el.tagName.toLowerCase()}.${kind} "${name}" \t${css.color} on ${css.backgroundColor}, ${css.fill} ${stroke}`,
      );
    }
    // What the frame, the phone's slider and so on would show: a color has to be on an element to be read.
    const probe = document.createElement('i');
    document.querySelector('textarea').parentElement.append(probe);
    for (const name of ['', '-tint', '-hover', '-pressed', '-track-phone']) {
      probe.style.background = `var(--harness${name})`;
      add(`--harness${name} \t${getComputedStyle(probe).backgroundColor}`);
    }
    probe.remove();
    return [...seen];
  });
const elementOf = (key) => key.split('\t')[0];
/** Colors that differ. A thing only one of the two pages has (a button that comes and goes) has nothing to compare. */
const differences = (open, again) => {
  const inOpen = new Set(open.map(elementOf));
  const inAgain = new Set(again.map(elementOf));
  const both = [...inOpen].filter((element) => inAgain.has(element)).length;
  return [
    ...(both < 0.8 * Math.max(inOpen.size, inAgain.size)
      ? [`only ${both} of ${inOpen.size} and ${inAgain.size} things are on both pages`]
      : []),
    ...open
      .filter((key) => !again.includes(key) && inAgain.has(elementOf(key)))
      .map((key) => `only before: ${key}`),
    ...again
      .filter((key) => !open.includes(key) && inOpen.has(elementOf(key)))
      .map((key) => `only loaded again: ${key}`),
  ];
};

async function start(options) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await context.request.post(`${base}/api/auth/login`, {
    data: { username: 'admin', password: 'test-pass-secret-123' },
  });
  return page;
}
/** A diagram is drawn only near the screen. */
const drawn = async (page) => {
  await page.locator('[data-sink-diagram]').first().scrollIntoViewIfNeeded();
  await page.locator('.sink-mermaid svg').first().waitFor();
};
const settled = async (page) => {
  await page.mouse.move(2, 2);
  await page.waitForTimeout(900);
};
/** The open page against the same page loaded again. */
async function same(page, how, address = base) {
  await drawn(page);
  await settled(page);
  const open = await colorsOf(page);
  await page.goto(address);
  await drawn(page);
  await settled(page);
  const wrong = differences(open, await colorsOf(page));
  check(`${how}: no earlier color stays`, !wrong.length, `\n   ${wrong.slice(0, 8).join('\n   ')}`);
}

try {
  const page = await start({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  const api = async (method, path, data) => {
    const res = await page.request.fetch(`${base}/api${path}`, {
      method,
      data,
      headers: { origin: base },
    });
    if (!res.ok()) throw new Error(`${method} ${path}: ${res.status()} ${await res.text()}`);
    return res.json();
  };
  const appearance = (patch) => api('PATCH', '/settings', { appearance: patch });
  await api('PATCH', '/settings', { modules: { enabled: { diagrams: true } } });
  const { project } = await api('POST', '/projects', { name: 'films' });
  const { session } = await api('POST', '/sessions', {
    projectId: project.id,
    harnessId: 'claude',
    text: 'Look\n\n```mermaid\nflowchart TD\n    A[Door] --- B[Hall]\n```\n\nafter',
  });
  const { layout } = await api('GET', '/bootstrap');
  await api('PUT', '/layout', {
    layout: { ...layout, activeProjectId: project.id, activeSessionId: session.id },
  });
  await page.goto(base);
  await drawn(page);
  await same(page, 'nothing changed');

  await api('POST', '/themes', { text: themeText('Night', 'dark', night) });
  await api('POST', '/themes', { text: themeText('Paper', 'light', paper) });
  await appearance({ darkTheme: 'Night' });
  await same(page, 'Default to a loaded theme');

  // By hand in Settings, back to Default, with the frame open: the case the owner saw.
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByText('Appearance', { exact: true }).first().click();
  await page
    .getByRole('button', { name: /^Night/ })
    .first()
    .click();
  await page.getByText('Built in').click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  const frame = await page.evaluate(() => {
    const probe = document.createElement('i');
    document.querySelector('textarea').parentElement.append(probe);
    probe.style.background = 'var(--harness-tint)';
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.fillStyle = getComputedStyle(probe).backgroundColor;
    probe.remove();
    ctx.fillRect(0, 0, 1, 1);
    return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  });
  check('the frame is Default’s #3b2b23', String(frame) === '59,43,35', String(frame));
  await same(page, 'back to Default in Settings');

  await appearance({ theme: 'light' });
  await same(page, 'dark to light');
  await appearance({ lightTheme: 'Paper' });
  await same(page, 'a loaded light theme');
  await appearance({ theme: 'system', darkTheme: 'Night' });
  await same(page, 'to the device’s dark, another theme');
  await page.emulateMedia({ colorScheme: 'light' });
  await same(page, 'the device goes light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await same(page, 'the device goes dark');
  await appearance({ darkTheme: 'Default', lightTheme: 'Default' });
  await same(page, 'both back to Default');

  // An agent asks: the card, then Undo.
  const box = page.locator('textarea').first();
  const card = page.locator('.sink-approval-card').first();
  const ask = async () => {
    await box.fill('sink-settings dark-theme Night');
    await box.press('Enter');
    await card.getByRole('button', { name: 'Allow', exact: true }).click();
    await page.getByText('Done. Dark theme: Night').last().waitFor();
  };
  await ask();
  await same(page, 'Allow on the card');
  const undo = page
    .getByRole('region', { name: 'Notifications' })
    .getByRole('button', { name: 'Undo', exact: true });
  await undo.click();
  await same(page, 'Undo');
  check('and it is Default', (await api('GET', '/settings')).appearance.darkTheme === 'Default');

  // The computer's picture of the frame itself.
  await appearance({ darkTheme: 'Night' });
  await page.waitForTimeout(500);
  await appearance({ darkTheme: 'Default' });
  await page.waitForTimeout(500);
  await page.locator('textarea').first().click();
  await page
    .getByRole('button', { name: /^(Model|mac\/)/ })
    .last()
    .click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${shots}/computer.png` });

  const phone = await start({
    ...devices['iPhone 15'],
    defaultBrowserType: undefined,
    colorScheme: 'dark',
  });
  const chat = `${base}/?phone-session=${session.id}`;
  await phone.goto(chat);
  await drawn(phone);
  await same(phone, 'phone, nothing changed', chat);
  await appearance({ darkTheme: 'Night' });
  await same(phone, 'phone, a loaded theme', chat);
  await appearance({ darkTheme: 'Default' });
  await same(phone, 'phone, back to Default', chat);
  await phone.emulateMedia({ colorScheme: 'light' });
  await same(phone, 'phone, the device goes light', chat);
  await phone.screenshot({ path: `${shots}/phone.png` });
  check('no errors on the page', !errors.length, errors.join('; '));
} finally {
  await browser.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
