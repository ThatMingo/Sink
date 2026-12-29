// The LiteLLM that the server names (LITELLM_BASE_URL, LITELLM_API_KEY) is a provider like any other (owner, 2026-12-27):
// its key is on its card, a new address asks "Keep the key?" before anything is sent there, and it can be removed.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/litellm-key-browser.mjs
import http from 'node:http';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/litellm-key-shots';
const fs = await import('node:fs');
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

// A second LiteLLM that records the keys it is sent.
const keys = [];
const other = http.createServer((req, res) => {
  keys.push(req.headers.authorization ?? null);
  res.setHeader('Content-Type', 'application/json');
  res.end(
    JSON.stringify({ data: req.url.startsWith('/v1/models') ? [{ id: 'other-model' }] : [] }),
  );
});
await new Promise((r) => other.listen(0, '127.0.0.1', r));
const otherUrl = `http://127.0.0.1:${other.address().port}`;

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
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

  const openCard = async () => {
    await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
    await page.getByRole('button', { name: 'Providers', exact: true }).first().click();
    const card = page.locator('[data-sink-provider="LiteLLM"]');
    await card.waitFor();
    const expand = card.getByRole('button', { name: 'Expand LiteLLM' });
    if (await expand.isVisible().catch(() => false)) await expand.click();
    return card;
  };
  const card = await openCard();
  const field = card.getByLabel('Address', { exact: true });
  const ask = page.getByRole('dialog', { name: 'Keep the key?' });
  const move = async (to) => {
    await field.fill(to);
    await field.press('Enter');
    await ask.waitFor();
  };
  const listed = async () =>
    (await (await page.request.get(base + '/api/providers')).json()).providers.find(
      (p) => p.name === 'LiteLLM',
    );
  const first = (await listed()).address;
  check('Sink has the key the server named', (await listed()).hasKey);
  check(
    'no word that the server sets it',
    !/LITELLM_|set by the server/i.test(await card.innerText()),
  );
  await page.screenshot({ path: `${shots}/1-card.png` });

  await move(otherUrl);
  await page.waitForTimeout(600);
  check('nothing is saved before the answer', (await listed()).address === first);
  check('and nothing is sent there', keys.length === 0, JSON.stringify(keys));
  await page.screenshot({ path: `${shots}/2-ask.png` });
  await ask.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.waitForTimeout(400);
  check('Cancel leaves the address', (await field.inputValue()) === first);

  await move(otherUrl);
  await ask.getByRole('button', { name: 'Keep key', exact: true }).click();
  for (let i = 0; i < 40 && !keys.some((k) => k?.startsWith('Bearer ')); i += 1)
    await page.waitForTimeout(200);
  check(
    'Keep key sends the key to that address',
    keys.some((k) => k?.startsWith('Bearer ')),
  );
  await page.waitForTimeout(800);
  const shown = await card
    .locator('[data-sink-provider-status]')
    .getAttribute('data-sink-provider-status');
  check('it answers there', shown === 'online', String(shown));

  await card.getByRole('button', { name: 'Remove provider', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Remove LiteLLM?' })
    .getByRole('button', { name: 'Remove', exact: true })
    .click();
  await card.waitFor({ state: 'detached' });
  check('Remove removes it', !(await listed()));
  await page.screenshot({ path: `${shots}/3-removed.png` });
  check('no page errors', errors.length === 0, errors.join(' | '));
} finally {
  await browser.close();
  other.close();
}
console.log(`LiteLLM key: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
