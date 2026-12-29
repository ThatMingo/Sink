// Settings → Models, one fold-out per provider (PROVIDERS.md "Model limits"; owner, 2026-12-23): closed at first; an
// own server's lists all its models; a cloud provider's lists only the models with the user's own settings, and finds
// another one by name. Own servers come first; all cloud providers are in one closed row, Cloud, at the end. A cloud model's saved settings are counted while closed, shown when open, and Reset removes them.
// Starts a stand-in model server on https://127.0.0.1:${FAKE_MODEL_PORT:-3099} (a cloud address must be https). Its
// certificate is made once, and the fake Sink is told to trust it:
//   openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=127.0.0.1 -addext subjectAltName=IP:127.0.0.1 \
//     -keyout /tmp/folds-key.pem -out /tmp/folds-cert.pem
//   NODE_EXTRA_CA_CERTS=/tmp/folds-cert.pem node --import tsx server/test/fake-server.ts /tmp/sink-fake 3091
//   SINK_URL=http://127.0.0.1:3091 node web/test/model-limits-folds-browser.mjs
// CERT_DIR says where the two files are (default /tmp). The phone has its own Settings, without this page.
import fs from 'node:fs';
import https from 'node:https';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const modelPort = Number(process.env.FAKE_MODEL_PORT ?? 3099);
const shots = process.env.SHOTS_DIR ?? '/tmp/model-limits-folds-shots';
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

// The cloud stand-in lists 300 models with their numbers, as OpenRouter does; the "plain" one lists names only.
const cloudModels = Array.from({ length: 300 }, (_, i) => ({
  id: `vendor-${i % 10}/model-${i}`,
  context_length: 1000000,
  max_output_tokens: 128000,
}));
const lists = {
  '/own/models': [{ id: 'qwen-big', context_length: 262144 }, { id: 'qwen-small' }],
  '/cloud/models': cloudModels,
  '/plain/models': [{ id: 'plain-chat' }],
};
const certDir = process.env.CERT_DIR ?? '/tmp';
const tls = {
  key: fs.readFileSync(`${certDir}/folds-key.pem`),
  cert: fs.readFileSync(`${certDir}/folds-cert.pem`),
};
const fake = https.createServer(tls, (req, res) => {
  const list = lists[req.url];
  res.writeHead(list ? 200 : 404, { 'content-type': 'application/json' });
  res.end(JSON.stringify(list ? { data: list } : {}));
});
await new Promise((r) => fake.listen(modelPort, '127.0.0.1', r));

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const group = (name) => page.locator(`[data-sink-provider-models="${name}"]`);
const toggle = (name) => group(name).locator('[data-sink-provider-models-toggle]');
const rows = (name) => group(name).locator('[data-sink-model-row]');
const find = (name) => group(name).getByRole('textbox', { name: `Find a ${name} model to change` });
const heading = async (name) => (await toggle(name).innerText()).replace(/\s+/g, ' ').trim();
const limits = async (name) =>
  (await (await page.request.get(base + '/api/providers')).json()).providers.find(
    (p) => p.name === name,
  )?.modelLimits;
const waitFor = async (fn, ms = 6000) => {
  for (let i = 0; i < ms / 100; i++) {
    if (await fn()) return true;
    await page.waitForTimeout(100);
  }
  return false;
};
const cloudRow = () =>
  page.locator('[data-sink-cloud-models] > [data-sink-provider-models-toggle]');
const openModels = async (openCloud) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Models', exact: true }).first().click();
  await group('Home box').waitFor();
  if (openCloud) await cloudRow().click();
};

try {
  await page.emulateMedia({ colorScheme: process.env.SCHEME ?? 'dark' });
  await page.goto(base);
  const login = page.locator('#sink-login-username');
  await page.waitForTimeout(1500);
  if (await login.isVisible()) {
    await login.fill('admin');
    await page
      .locator('input[type=password]')
      .fill(process.env.SINK_PASSWORD ?? 'test-pass-secret-123');
    await page.locator('button[type=submit]').click();
    await login.waitFor({ state: 'detached' });
  }
  for (const p of (await (await page.request.get(base + '/api/providers')).json()).providers)
    if (p.name !== 'LiteLLM') await page.request.delete(`${base}/api/providers/${p.id}`);
  for (const [name, type, at] of [
    ['Big cloud', 'cloud', 'cloud'],
    ['Home box', 'own', 'own'],
    ['Plain cloud', 'cloud', 'plain'],
  ]) {
    const res = await page.request.post(`${base}/api/providers`, {
      data: {
        name,
        type,
        formats: ['openai'],
        address: `https://127.0.0.1:${modelPort}/${at}`,
      },
    });
    check(`${name} added`, res.ok(), await res.text());
  }
  // Settings saved for a cloud model before (as from the old full list).
  const cloudId = (await (await page.request.get(base + '/api/providers')).json()).providers.find(
    (p) => p.name === 'Big cloud',
  ).id;
  const saved = await page.request.put(`${base}/api/providers/${cloudId}/model-limits`, {
    data: { model: 'vendor-7/model-7', limits: { thinks: true } },
  });
  check('a cloud setting saved before', saved.ok(), String(saved.status()));
  await page.reload();
  await openModels(false);

  // Closed at first, with what is inside said on the heading.
  check(
    "an own server's heading counts its models",
    await waitFor(
      async () => (await heading('Home box')) === 'Home box Your own server · 2 models',
    ),
    await heading('Home box'),
  );
  const cloudText = async () => (await cloudRow().innerText()).replace(/\s+/g, ' ').trim();
  check(
    'one Cloud row counts its providers and the models with own settings',
    (await cloudText()) === 'Cloud 2 providers · 1 with your settings',
    await cloudText(),
  );
  check('the cloud providers are inside it, closed', (await group('Big cloud').count()) === 0);
  const headings = (
    await page.locator('#setting-model-limits [data-sink-provider-models-toggle]').allInnerTexts()
  ).map((h) => h.split('\n')[0].trim());
  check(
    'own servers come first, Cloud last, whatever the order in Settings → Providers',
    headings.at(-1)?.startsWith('Cloud') && headings.at(-2)?.startsWith('Home box'),
    JSON.stringify(headings),
  );
  await page.screenshot({ path: `${shots}/1-closed.png` });
  await cloudRow().click();
  check(
    'a cloud heading counts the models with own settings, not its catalogue',
    (await heading('Big cloud')) === 'Big cloud 1 with your settings',
    await heading('Big cloud'),
  );
  check('a cloud provider with nothing set', (await heading('Plain cloud')) === 'Plain cloud');
  check('no rows while closed', (await page.locator('[data-sink-model-row]').count()) === 0);
  const defaults = page.getByText('Default Pi model');
  await page.screenshot({ path: `${shots}/1a-cloud-open.png` });
  await defaults.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/1b-closed-bottom.png` });

  await toggle('Home box').click();
  check('an own server lists all its models', (await rows('Home box').count()) === 2);
  check('no search on an own server', (await find('Home box').count()) === 0);
  await page.screenshot({ path: `${shots}/2-own-open.png` });
  await toggle('Home box').click();
  check('closes again', (await rows('Home box').count()) === 0);

  // Cloud: only the model with settings, then one found by name.
  await toggle('Big cloud').click();
  check(
    'a cloud provider lists only the model with own settings',
    (await rows('Big cloud').count()) === 1 &&
      (await rows('Big cloud').first().getAttribute('data-sink-model-row')) === 'vendor-7/model-7',
  );
  await find('Big cloud').fill('vendor-3 model');
  check(
    'at most 8 found models show',
    (await group('Big cloud').locator('[data-sink-found-model]').count()) === 8,
  );
  check(
    'the rest is counted',
    await group('Big cloud').getByText('22 more. Type more of the name.').isVisible(),
  );
  await page.screenshot({ path: `${shots}/3-cloud-find.png` });
  await find('Big cloud').fill('nothing-like-it');
  check(
    'no match says so',
    await group('Big cloud')
      .getByText(/No other model of Big cloud/)
      .isVisible(),
  );
  await find('Big cloud').fill('MODEL-123');
  await find('Big cloud').press('Enter');
  const row = group('Big cloud').locator('[data-sink-model-row="vendor-3/model-123"]');
  check('Enter opens the found model', await waitFor(() => row.isVisible()));
  check("with the provider's numbers", (await row.innerText()).includes('1,000,000'));
  check('and saves nothing yet', (await limits('Big cloud'))?.['vendor-3/model-123'] === undefined);
  const choice = (name, label) =>
    row
      .getByRole('radiogroup', { name: `vendor-3/model-123 ${name}` })
      .getByRole('radio', { name: label, exact: true });
  await choice('Sees images', 'Yes').click();
  check(
    'its choice is saved',
    await waitFor(
      async () => (await limits('Big cloud'))?.['vendor-3/model-123']?.seesImages === true,
    ),
  );
  check(
    'the heading counts it',
    await waitFor(async () => (await heading('Big cloud')) === 'Big cloud 2 with your settings'),
  );
  await page.screenshot({ path: `${shots}/4-cloud-set.png` });
  await choice('Sees images', 'Not set').click();
  check(
    'back to Not set drops it, and its row stays to choose again',
    (await waitFor(
      async () => (await limits('Big cloud'))?.['vendor-3/model-123'] === undefined,
    )) && (await row.isVisible()),
  );

  // Reset removes a setting saved before, and with it the row.
  await rows('Big cloud').first().getByText('Reset').click();
  check(
    'Reset removes the saved setting',
    await waitFor(async () => (await limits('Big cloud')) === undefined),
  );
  check(
    'and its row',
    await waitFor(
      async () =>
        (await group('Big cloud').locator('[data-sink-model-row="vendor-7/model-7"]').count()) ===
        0,
    ),
  );

  // A cloud provider that reports no numbers: a number typed for one model.
  await toggle('Plain cloud').click();
  await find('Plain cloud').fill('plain');
  await group('Plain cloud').locator('[data-sink-found-model="plain-chat"]').click();
  await rows('Plain cloud').first().locator('button[title*="Click to edit"]').first().click();
  const input = group('Plain cloud').getByLabel('plain-chat Context window');
  await input.fill('65536');
  await input.press('Enter');
  check(
    'a number typed for it is saved',
    await waitFor(
      async () => (await limits('Plain cloud'))?.['plain-chat']?.contextWindow === 65536,
    ),
  );
  await page.reload();
  await openModels(true);
  check(
    'kept and counted after a reload, closed again',
    (await waitFor(
      async () => (await heading('Plain cloud')) === 'Plain cloud 1 with your settings',
    )) && (await page.locator('[data-sink-model-row]').count()) === 0,
  );
  await toggle('Plain cloud').click();
  check('its row shows when opened', (await rows('Plain cloud').innerText()).includes('65,536'));
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (err) {
  failed += 1;
  console.log('FAIL crashed', err?.message ?? err);
  await page.screenshot({ path: `${shots}/crash.png` }).catch(() => undefined);
} finally {
  await browser.close();
  fake.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
