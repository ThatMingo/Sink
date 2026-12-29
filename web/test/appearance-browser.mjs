// Settings → Appearance (APP-BASICS.md "Appearance" and "Themes"): System follows the device, Load theme adds a
// theme of its kind, a chosen theme colors every role, a broken file is refused saying what's wrong, a missing
// font and weak contrast are named, Remove puts the built-in theme back. The strip at the top of the installed
// app's window has the page's background color each time (the first theme-color tag that fits is the browser's).
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/appearance-browser.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const here = path.dirname(fileURLToPath(import.meta.url));
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};

// A theme made from the built-in dark values, with its own surfaces and a font nobody has.
const tokens = fs.readFileSync(path.join(here, '../src/styles/tokens.css'), 'utf8');
const darkBlock = tokens.slice(
  tokens.indexOf("[data-theme='dark']"),
  tokens.indexOf("[data-theme='light']"),
);
const colors = Object.fromEntries(
  [...darkBlock.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)]
    .filter(([, k]) => !k.startsWith('harness'))
    .map(([, k, v]) => [k, v.trim()]),
);
for (const k of ['track', 'line-on-1', 'line-on-2', 'line-marker', 'on-harness']) delete colors[k];
colors['surface-0'] = '#1B2330';
colors['surface-2'] = '#243042';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-theme-'));
const good = path.join(dir, 'harbor.json');
fs.writeFileSync(
  good,
  JSON.stringify({
    name: 'Harbor',
    kind: 'dark',
    colors,
    textFont: 'No Such Font Anywhere',
    corners: 'square',
  }),
);
const weak = path.join(dir, 'fog.json');
fs.writeFileSync(
  weak,
  JSON.stringify({ name: 'Fog', kind: 'dark', colors: { ...colors, 'text-3': '#2A2A2A' } }),
);
const broken = path.join(dir, 'broken.json');
const { ['surface-3']: _drop, ...missing } = colors;
fs.writeFileSync(broken, JSON.stringify({ name: 'Broken', kind: 'dark', colors: missing }));

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
const cssVar = (name) =>
  page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);
const checkStrip = async (when, want) => {
  const color = await page.evaluate(
    () =>
      [...document.querySelectorAll('meta[name="theme-color"]')].find(
        (tag) => !tag.media || matchMedia(tag.media).matches,
      )?.content,
  );
  check(`the window's strip ${when}`, color?.toUpperCase() === want, color);
};
try {
  await page.goto(base);
  const login = page.locator('#sink-login-username');
  const main = page.locator('[data-sink-main-area]');
  await login.or(main).first().waitFor();
  if (await login.isVisible()) {
    await login.fill('admin');
    await page
      .locator('input[type=password]')
      .fill(process.env.SINK_PASSWORD ?? 'test-pass-secret-123');
    await page.locator('button[type=submit]').click();
  }
  await main.waitFor();
  for (const t of ['Harbor', 'Fog', 'Broken'])
    await page.request.delete(`${base}/api/themes/${t}`).catch(() => {});
  await page.request.patch(base + '/api/settings', {
    data: {
      appearance: {
        theme: 'system',
        lightTheme: 'Default',
        darkTheme: 'Default',
        corners: 'rounded',
      },
    },
  });
  await page.reload();
  await main.waitFor();

  // System follows the device, and changes at once.
  check(
    'System + dark device shows dark',
    (await page.locator('html').getAttribute('data-theme')) === 'dark',
  );
  await checkStrip('is dark in dark', '#0A0A0A');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForTimeout(300);
  check(
    'System follows the device turning light at once',
    (await page.locator('html').getAttribute('data-theme')) === 'light',
  );
  await checkStrip('turns light at once', '#F7F7F7');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(300);

  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Appearance', exact: true }).first().click();
  const file = page.locator('input[data-sink-theme-file]');

  // A broken file is refused, saying what is wrong.
  await file.setInputFiles(broken);
  const refusal = page.getByText(/The theme misses/);
  await refusal.waitFor({ timeout: 5000 }).catch(() => {});
  check(
    'a file missing a role is refused and names it',
    (await refusal.innerText().catch(() => '')).includes('surface-3'),
  );
  await page.screenshot({ path: '/tmp/appearance-refused.png' });
  await page
    .getByRole('button', { name: 'OK', exact: true })
    .click()
    .catch(() => {});

  // Load theme adds it under Dark theme; choosing it colors the page.
  await file.setInputFiles(good);
  await page.locator('[data-sink-loaded-theme="Harbor"]').waitFor({ timeout: 5000 });
  check(
    'loaded theme listed with its kind',
    (await page.locator('[data-sink-loaded-theme="Harbor"]').innerText()).includes('Dark theme'),
  );
  check(
    'a missing font is named',
    (await page.locator('[data-sink-loaded-theme="Harbor"]').innerText()).includes(
      'isn’t installed',
    ),
  );
  await page.locator('#setting-appearance-dark-theme').getByRole('button').first().click();
  await page
    .getByRole('menuitem', { name: /Harbor/ })
    .or(page.getByRole('option', { name: /Harbor/ }))
    .first()
    .click();
  await page.waitForTimeout(400);
  check(
    'the chosen theme colors surface-0',
    (await cssVar('--surface-0')).toUpperCase() === '#1B2330',
    await cssVar('--surface-0'),
  );
  await checkStrip('has a loaded theme’s color', '#1B2330');
  check(
    'the theme’s corner style wins',
    (await page.locator('html').getAttribute('data-corners')) === 'square',
  );
  check(
    'the missing font falls back to Sink’s own',
    !(await cssVar('--font-sans')).includes('No Such Font'),
  );
  await page.screenshot({ path: '/tmp/appearance-harbor.png' });
  // A light appearance doesn't use a dark theme.
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForTimeout(300);
  check(
    'a dark theme is not used while the appearance is light',
    (await cssVar('--surface-0')).toUpperCase() === '#F7F7F7',
    await cssVar('--surface-0'),
  );
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(300);
  // Survives a reload.
  await page.reload();
  await main.waitFor();
  await page.waitForTimeout(500);
  check(
    'the chosen theme is still there after reload',
    (await cssVar('--surface-0')).toUpperCase() === '#1B2330',
  );

  // Weak contrast shows a warning, and the theme still loads.
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Appearance', exact: true }).first().click();
  await page.locator('input[data-sink-theme-file]').setInputFiles(weak);
  await page.locator('[data-sink-loaded-theme="Fog"]').waitFor({ timeout: 5000 });
  check(
    'weak contrast is warned about',
    (await page.locator('[data-sink-loaded-theme="Fog"]').innerText()).includes('Low contrast'),
  );
  await page.screenshot({ path: '/tmp/appearance-list.png' });

  // Remove on the chosen theme puts Default back.
  await page
    .locator('[data-sink-loaded-theme="Harbor"]')
    .getByRole('button', { name: 'Remove' })
    .click();
  await page.waitForTimeout(600);
  check(
    'removing the chosen theme puts Default back',
    (await cssVar('--surface-0')).toUpperCase() === '#0A0A0A',
    await cssVar('--surface-0'),
  );
  await checkStrip('goes back with Default', '#0A0A0A');
  const s = await (await page.request.get(base + '/api/settings')).json();
  check(
    'the setting names Default again',
    s.appearance?.darkTheme === 'Default',
    JSON.stringify(s.appearance),
  );
} finally {
  for (const t of ['Harbor', 'Fog'])
    await page.request.delete(`${base}/api/themes/${t}`).catch(() => {});
  await page.request
    .patch(base + '/api/settings', {
      data: { appearance: { theme: 'system', lightTheme: 'Default', darkTheme: 'Default' } },
    })
    .catch(() => {});
  await browser.close();
}
console.log(`Settings → Appearance: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
