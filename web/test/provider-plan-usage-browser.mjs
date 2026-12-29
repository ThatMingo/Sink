// Usage per subscription, part 1 (owner, 2026-12-20): a provider added as the ready-made OpenCode Go gets its own card
// in the Usage Panel. Settings → Providers offers OpenCode Go with its address and format filled in; the Usage Panel
// asks OpenCode's own usage address only when it opens or Refresh is pressed, and the card says why when there are no
// numbers (the fake Sink answers for OpenCode and refuses the made-up key; nothing is sent to the real one).
// Run against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/provider-plan-usage-browser.mjs
// With SINK_DATA_DIR set to the fake Sink's data folder, it also checks that kept numbers show (written before the
// fake Sink starts: see the comment at the end of this file).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const shared = await import(pathToFileURL(path.join(here, '../../shared/dist/index.js')).href);
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/provider-plan-usage-shots';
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

  // Settings → Providers: the ready-made list offers OpenCode Go with its address and format.
  const preset = shared.CLOUD_PRESETS.find((p) => p.id === 'opencode-go');
  check('OpenCode Go is a ready-made', preset?.address === 'https://opencode.ai/inference/go/v1');

  // Added the way the Add provider card adds it (the card sends the service it was picked from).
  const before = (await (await page.request.get(`${base}/api/providers`)).json()).providers;
  let go = before.find((p) => p.service === 'opencode-go');
  if (!go) {
    const added = await page.request.post(`${base}/api/providers`, {
      data: {
        name: 'OpenCode Go',
        type: 'cloud',
        formats: ['openai'],
        address: preset.address,
        key: 'sk-made-up-go-key-123456',
        service: 'opencode-go',
      },
    });
    check('the provider is added', added.ok(), await added.text());
    go = (await added.json()).provider;
  }
  check('the provider keeps that it is OpenCode Go', go?.service === 'opencode-go');

  // A custom provider at the same address is not OpenCode Go.
  const custom = await page.request.post(`${base}/api/providers`, {
    data: {
      name: 'Look-alike',
      type: 'cloud',
      formats: ['openai'],
      address: 'https://example.org/v1',
      key: 'sk-made-up-other-123456',
      service: 'opencode-go',
    },
  });
  check('another address cannot claim the service', custom.status() === 400);

  // The Usage Panel next to the Chat.
  const boot = await (await page.request.get(`${base}/api/bootstrap`)).json();
  const tiled = shared.dropPanelOnTile(boot.layout, 'usage', 'tile-chat', 'right');
  const saved = await page.request.put(`${base}/api/layout`, {
    data: { layout: { ...tiled, activeProjectId: boot.layout.activeProjectId } },
  });
  check('the layout with the Usage Panel saves', saved.ok(), await saved.text());
  const asked = page.waitForResponse((r) => r.url().endsWith('/api/usage/refresh'), {
    timeout: 30000,
  });
  await page.reload();
  await main.waitFor();
  const opened = await asked;
  check('opening the panel asks', opened.ok());
  const card = page.locator(`[data-sink-usage-source$="${go.id}"]`);
  await card.waitFor({ timeout: 15000 });
  const text = await card.innerText();
  check('the card is named after the provider', text.includes('OpenCode Go'), text);
  const kept = /5-hour limit/.test(text);
  check(
    'the card says why its numbers are missing or old, or shows them',
    kept || /didn't answer|refused the key|no plan|Press Refresh|named no limits/.test(text),
    text,
  );
  if (process.env.SINK_DATA_DIR)
    check('the kept numbers show', /5-hour limit\s*30%/.test(text), text);
  await page.screenshot({ path: `${shots}/usage.png` });

  // Refresh asks again; the passive look every half minute never does.
  const again = page.waitForResponse((r) => r.url().endsWith('/api/usage/refresh'));
  await page.getByRole('button', { name: 'Refresh' }).click();
  check('Refresh asks again', (await again).ok());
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

// Kept numbers: stop the fake Sink after this test added the provider, write <data>/provider-plan-usage.json with
// { version: 1, providers: { <id>: { service: 'opencode-go', url: 'https://opencode.ai/inference/go/v1/usage',
// account: sha256(key) as hex, reportedAt, limits: [{ id: 'rolling', label: '5-hour limit', percent: 30, resetsAt }] } } },
// start it again, and run this with SINK_DATA_DIR set.
