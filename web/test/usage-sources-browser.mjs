// Usage per subscription, part 2 (owner, 2026-12-20): the Usage Panel shows one card per subscription, never per
// harness. Claude Code's and Codex's own sign-ins are cards named after their plans (Claude, ChatGPT) with who is
// signed in; a provider added as OpenCode Go is a card; Pi, Codex and dsh as harnesses are not cards.
// Run against a fresh fake Sink started with SINK_FAKE_PLAN_USAGE=47,39 (what Claude Code answers when asked):
// SINK_URL=http://127.0.0.1:3091 node web/test/usage-sources-browser.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const shared = await import(pathToFileURL(path.join(here, '../../shared/dist/index.js')).href);
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/usage-sources-shots';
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

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
  args: ['--no-sandbox'],
});
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

const usageText = async () => {
  await page.waitForTimeout(800);
  return page.locator('[data-sink-usage-source]').allInnerTexts();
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

  // The Usage Panel next to the Chat, before any sign-in: no harness cards.
  const boot = await (await page.request.get(`${base}/api/bootstrap`)).json();
  const tiled = shared.dropPanelOnTile(boot.layout, 'usage', 'tile-chat', 'right');
  const saved = await page.request.put(`${base}/api/layout`, {
    data: { layout: { ...tiled, activeProjectId: boot.layout.activeProjectId } },
  });
  check('the layout with the Usage Panel saves', saved.ok(), await saved.text());
  await page.reload();
  await main.waitFor();
  await page.getByText('Usage', { exact: true }).first().waitFor();
  const body0 = await page.locator('body').innerText();
  check('no harness card says "Reports no usage"', !/Reports no usage/.test(body0));
  check(
    'with nothing signed in, the panel says how to add a subscription',
    /No subscriptions yet/.test(body0),
    body0,
  );

  // Claude Code signs in (the fake takes the code "good-code"); Codex signs in by device code.
  const signIn = (id, data) => page.request.post(`${base}/api/harnesses/${id}/sign-in`, { data });
  await signIn('claude', { action: 'start' });
  await signIn('claude', { action: 'code', code: 'good-code' });
  await signIn('codex', { action: 'start' });
  if (process.env.SINK_DATA_DIR)
    fs.writeFileSync(path.join(process.env.SINK_DATA_DIR, 'fake-sign-in-codex-ok'), '');
  await page.waitForTimeout(1500);

  const asked = page.waitForResponse((r) => r.url().endsWith('/api/usage/refresh'));
  await page.getByRole('button', { name: 'Refresh' }).click();
  await asked;
  const cards = await usageText();
  const claude = cards.find((t) => t.split('\n').includes('Claude')) ?? '';
  check('Claude\'s plan is a card named "Claude"', Boolean(claude), JSON.stringify(cards));
  check(
    'it says who is signed in, through which harness',
    /you@example\.com · plus · Claude Code/.test(claude),
    claude,
  );
  check('its 5-hour bar is what Claude Code answered', /5-hour limit\s*47%/.test(claude), claude);
  check('its weekly bar too', /Weekly limit\s*39%/.test(claude), claude);
  if (process.env.SINK_DATA_DIR) {
    const chatgpt = cards.find((t) => t.split('\n').includes('ChatGPT')) ?? '';
    check('ChatGPT\'s plan is a card named "ChatGPT"', Boolean(chatgpt), JSON.stringify(cards));
    check(
      'it says when its numbers show',
      /The plan's limits show once a Codex chat reports them/.test(chatgpt),
      chatgpt,
    );
  }
  check(
    'no card is a harness without a plan (Pi, dsh)',
    !cards.some((t) => /^(Pi|dsh)$/m.test(t)),
    JSON.stringify(cards),
  );
  await page.screenshot({ path: `${shots}/usage.png` });

  // Signed out: the card goes.
  await signIn('claude', { action: 'log-out' });
  await page.getByRole('button', { name: 'Refresh' }).click();
  const after = await usageText();
  check(
    "signed out, Claude's card goes",
    !after.some((t) => t.split('\n').includes('Claude')),
    JSON.stringify(after),
  );
  check('no page errors', errors.length === 0, errors.join(' | '));
  await page.request.post(`${base}/api/layout/reset`, { data: {} }).catch(() => {});
} catch (err) {
  failed += 1;
  console.log('FAIL crashed', err?.message ?? err);
  await page.screenshot({ path: `${shots}/crash.png` }).catch(() => {});
} finally {
  await browser.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
