// Going public, step 10a (PROVIDERS.md "Model limits", "Harnesses and providers"): Settings → Models shows each
// provider's chat models with the numbers the provider reports, a number changed by clicking it is saved on the
// provider and kept after a reload, Reset goes back to the provider's number, and the provider's models are in Claude
// Code's one role list.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/provider-model-limits-browser.mjs
// Starts a stand-in model server on 127.0.0.1:${FAKE_MODEL_PORT:-3099}.
import fs from 'node:fs';
import http from 'node:http';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const modelPort = Number(process.env.FAKE_MODEL_PORT ?? 3099);
const modelBase = `http://127.0.0.1:${modelPort}`;
const shots = process.env.SHOTS_DIR ?? '/tmp/provider-model-limits-shots';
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

const fake = http.createServer((req, res) => {
  const list = req.url === '/v1/models';
  res.writeHead(list ? 200 : 404, { 'content-type': 'application/json' });
  res.end(
    JSON.stringify(
      list
        ? {
            data: [
              { id: 'qwen-big', context_length: 262144 },
              { id: 'qwen-small', context_length: 32768 },
            ],
          }
        : {},
    ),
  );
});
await new Promise((r) => fake.listen(modelPort, '127.0.0.1', r));

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const group = () => page.locator('[data-sink-provider-models="Home box"]');
const row = (model) => group().locator(`[data-sink-model-row="${model}"]`);
const numbers = async (model) =>
  (await row(model).locator('button[title*="Click to edit"]').allInnerTexts()).map((t) => t.trim());
const provider = async () =>
  (await (await page.request.get(base + '/api/providers')).json()).providers.find(
    (p) => p.name === 'Home box',
  );
const openModels = async () => {
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Models', exact: true }).first().click();
  await group().waitFor();
  await group().locator('[data-sink-provider-models-toggle]').click();
};
const waitFor = async (fn, ms = 6000) => {
  for (let i = 0; i < ms / 100; i++) {
    if (await fn()) return true;
    await page.waitForTimeout(100);
  }
  return false;
};

try {
  await page.goto(base);
  await page.emulateMedia({ colorScheme: 'dark' });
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
  for (const p of (await (await page.request.get(base + '/api/providers')).json()).providers)
    if (p.name !== 'LiteLLM') await page.request.delete(`${base}/api/providers/${p.id}`);
  await page.request.post(`${base}/api/providers`, {
    data: { name: 'Home box', type: 'own', formats: ['openai', 'anthropic'], address: modelBase },
  });
  await page.reload();
  await main.waitFor();
  await openModels();

  // The provider's models, with what the provider reports.
  check(
    'the fold-out names the provider, its type and its number of models',
    await waitFor(async () =>
      /^Home box\s*Your own server · 2 models$/.test(
        (await group().locator('[data-sink-provider-models-toggle]').innerText()).trim(),
      ),
    ),
  );
  check(
    "the provider's models are listed once each",
    (await waitFor(async () => (await group().locator('span[title="qwen-big"]').count()) === 1)) &&
      (await group().locator('span[title="qwen-small"]').count()) === 1,
  );
  check(
    'the reported context size shows',
    (await numbers('qwen-big'))[0] === '262,144',
    JSON.stringify(await numbers('qwen-big')),
  );
  await page.screenshot({ path: `${shots}/models-reported.png` });

  // A typed number wins and is saved on the provider.
  await row('qwen-big').locator('button[title*="Click to edit"]').first().click();
  const input = group().getByLabel('qwen-big Context window');
  await input.fill('65536');
  await input.press('Enter');
  check(
    'a typed number is saved on the provider',
    await waitFor(
      async () => (await provider())?.modelLimits?.['qwen-big']?.contextWindow === 65536,
    ),
  );
  check(
    'the typed number shows',
    await waitFor(async () => (await numbers('qwen-big'))[0] === '65,536'),
    JSON.stringify(await numbers('qwen-big')),
  );
  check(
    'Reset shows for a row with own numbers',
    await row('qwen-big').getByText('Reset').isVisible(),
  );
  check(
    'no Reset on a row without own numbers',
    (await row('qwen-small').getByText('Reset').count()) === 0,
  );
  await page.reload();
  await main.waitFor();
  await openModels();
  check(
    'kept after a reload',
    await waitFor(async () => (await numbers('qwen-big'))[0] === '65,536'),
  );
  await page.screenshot({ path: `${shots}/models-typed.png` });

  // Reset goes back to what the provider reports.
  await row('qwen-big').getByText('Reset').click();
  check(
    'Reset drops the own numbers',
    await waitFor(async () => (await provider())?.modelLimits === undefined),
  );
  check(
    "Reset shows the provider's number again",
    await waitFor(async () => (await numbers('qwen-big'))[0] === '262,144'),
  );

  // Claude Code's roles are one list for every provider (M3): this provider's models are in it, under its name.
  const homeId = (await provider()).id;
  const settings = async () => (await page.request.get(base + '/api/settings')).json();
  const haiku = page.locator('[data-sink-claude-role="haiku"]');
  check(
    "a role starts as Claude Code's own choice",
    (await haiku.innerText()).includes("Claude Code's own choice"),
  );
  await haiku.locator('button').first().click();
  const menu = page.getByRole('menu', { name: 'Haiku model' });
  await menu.waitFor();
  const items = (await menu.getByRole('menuitem').allInnerTexts()).map((t) => t.trim());
  check(
    "the role lists Claude Code's own choice first, and the provider's models once each",
    items[0]?.startsWith("Claude Code's own choice") &&
      ['qwen-big', 'qwen-small'].every((m) => items.filter((i) => i.startsWith(m)).length === 1),
    JSON.stringify(items),
  );
  await menu.getByRole('menuitem', { name: 'qwen-small' }).click();
  check(
    "the role is saved with the provider's model",
    await waitFor(async () =>
      JSON.stringify(await settings()).includes(`"claudeHaikuModel":"sink-${homeId}/qwen-small"`),
    ),
  );
  check(
    'the chosen model shows',
    await waitFor(async () => (await haiku.innerText()).includes('qwen-small')),
  );
  await page.screenshot({ path: `${shots}/models-roles.png` });
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (err) {
  failed += 1;
  console.log('FAIL crashed', err);
  await page.screenshot({ path: `${shots}/crash.png` }).catch(() => undefined);
} finally {
  await browser.close();
  fake.close();
}
console.log(`${checks - failed}/${checks} checks passed`);
process.exit(failed ? 1 : 0);
