// Settings → Modules (MODULES.md, DESIGN.md; owner, 2026-12-28): each Module's card has one arrow for its options and no
// "Options · N" line. A Module that is On starts open, one that is Off starts closed and can still be opened.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/module-cards-browser.mjs
import fs from 'node:fs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/module-cards-shots';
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
// Every Module with options.
const MODULES = [
  ['code-editor', 'Code Editor'],
  ['file-explorer', 'File Explorer'],
  ['git', 'Git'],
  ['terminal', 'Terminal'],
  ['preview', 'Preview'],
  ['run', 'Run'],
  ['test', 'Test'],
];

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});
try {
  await page.emulateMedia({ colorScheme: 'dark' });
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
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Modules', exact: true }).first().click();
  await page.locator('#setting-mod-code-editor').waitFor();
  await page.screenshot({ path: `${shots}/1-start.png` });

  const CLOSED = 70; // A closed card: the 38 tall row and its padding (62), and nothing under it.
  for (const [id, name] of MODULES) {
    const card = page.locator(`#setting-mod-${id}`);
    const height = async () => (await card.boundingBox()).height;
    const arrow = card.getByRole('button', { name: `${name} options`, exact: true });
    const on =
      (await card.getByRole('switch', { name, exact: true }).getAttribute('aria-checked')) ===
      'true';
    check(`${name}: one arrow`, (await arrow.count()) === 1);
    const before = await height();
    check(`${name}: ${on ? 'On, so open' : 'Off, so closed'} at first`, before > CLOSED === on);
    await arrow.click();
    const after = await height();
    check(`${name}: the arrow ${on ? 'closes' : 'opens'} it`, after > CLOSED === !on, `${after}`);
    if (!on) await arrow.click();
    check(`${name}: closed, it has no line for options`, (await height()) < CLOSED);
    check(`${name}: no "Options" line`, (await card.getByText(/^Options/).count()) === 0);
  }
  await page.locator('#setting-mod-code-editor').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/2-closed.png` });
} catch (err) {
  failed += 1;
  console.log('FAIL crashed', err?.message ?? err);
  await page.screenshot({ path: `${shots}/crash.png` }).catch(() => undefined);
} finally {
  await browser.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
