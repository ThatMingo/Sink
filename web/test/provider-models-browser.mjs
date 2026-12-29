// Going public, step 4 (PROVIDERS.md "Models"): an own server's **Only models starting with** filter per format, and
// a provider that can't be reached keeping its last list, shown as offline (review A, finding 21).
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/provider-models-browser.mjs
// Starts a stand-in model server on 127.0.0.1:${FAKE_MODEL_PORT:-3098}, and stops it to make the provider unreachable.
import http from 'node:http';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const modelPort = Number(process.env.FAKE_MODEL_PORT ?? 3098);
const modelBase = `http://127.0.0.1:${modelPort}`;
const shots = process.env.SHOTS_DIR ?? '/tmp/provider-models-shots';
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};

// One server that offers each model under an Anthropic name (mac/…) and an OpenAI name (…-oai/…), like a gateway.
const NAMES = ['mac/qwen', 'mac-oai/qwen', 'pc-oai/llama'];
let fake = null;
const startFake = async () => {
  fake = http.createServer((req, res) => {
    res.writeHead(req.url === '/v1/models' ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify(req.url === '/v1/models' ? { data: NAMES.map((id) => ({ id })) } : {}));
  });
  await new Promise((r) => fake.listen(modelPort, '127.0.0.1', r));
};
const stopFake = async () => {
  fake.closeAllConnections();
  await new Promise((r) => fake.close(r));
};
await startFake();

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const card = () => page.locator('[data-sink-provider="Gate"]');
const statusOf = async () => {
  for (let i = 0; i < 60; i++) {
    const s = await card()
      .locator('[data-sink-provider-status]')
      .first()
      .getAttribute('data-sink-provider-status');
    if (s !== 'checking') return s;
    await page.waitForTimeout(200);
  }
  return 'checking';
};
// What answered and the models are under Details (closed at first).
const openDetails = async () => {
  const toggle = card().locator('[data-sink-provider-details-toggle]');
  if ((await toggle.count()) && (await toggle.getAttribute('aria-expanded')) !== 'true')
    await toggle.click();
};
const modelsShown = async () =>
  (await openDetails(),
  await card()
    .locator('[data-sink-provider-model]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-sink-provider-model')))).sort();
const openProviders = async () => {
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Providers', exact: true }).first().click();
  await card().waitFor();
};
const prefixField = (format) =>
  card().getByLabel(`Only ${format} models starting with`, { exact: true });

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
    data: { name: 'Gate', type: 'own', formats: ['openai', 'anthropic'], address: modelBase },
  });
  await page.reload();
  await main.waitFor();
  await openProviders();
  check('the server is Online', (await statusOf()) === 'online');
  check(
    'without a filter each name shows in both formats',
    (await card().innerText()).includes('6 models'),
  );

  // The filter, per ticked format, saved when the field is left.
  await card().getByRole('button', { name: 'Expand Gate', exact: true }).click();
  check(
    'a filter field per format',
    (await prefixField('OpenAI-compatible').isVisible()) &&
      (await prefixField('Anthropic').isVisible()),
  );
  await prefixField('OpenAI-compatible').fill('mac-oai/, pc-oai/');
  await prefixField('OpenAI-compatible').press('Enter');
  await page.waitForTimeout(500);
  await prefixField('Anthropic').fill('mac/');
  await prefixField('Anthropic').press('Enter');
  await page.waitForTimeout(500);
  check('the filters leave each name in its own format', (await statusOf()) === 'online');
  await openDetails();
  const rows = await card()
    .locator('[data-sink-provider-model]')
    .evaluateAll((els) => els.map((e) => e.innerText.replace(/\s+/g, ' ')));
  check(
    'three models, each in the format it belongs to',
    rows.length === 3 &&
      rows.some((r) => r.startsWith('mac/qwen Anthropic')) &&
      rows.some((r) => r.startsWith('mac-oai/qwen OpenAI-compatible')) &&
      rows.some((r) => r.startsWith('pc-oai/llama OpenAI-compatible')),
    JSON.stringify(rows),
  );
  const saved = (await (await page.request.get(base + '/api/providers')).json()).providers.find(
    (p) => p.name === 'Gate',
  );
  check(
    'the filters are saved per format',
    JSON.stringify(saved.modelPrefixes) ===
      JSON.stringify({ openai: ['mac-oai/', 'pc-oai/'], anthropic: ['mac/'] }),
    JSON.stringify(saved.modelPrefixes),
  );
  await page.screenshot({ path: `${shots}/filter.png` });

  // A bad beginning says why, under its field.
  await prefixField('Anthropic').fill('mac/, ' + 'x'.repeat(101));
  await prefixField('Anthropic').press('Enter');
  await page.waitForTimeout(500);
  check(
    'a beginning that is too long says why',
    (await card().innerText()).includes('at most 100 characters'),
  );
  await prefixField('Anthropic').fill('mac/');
  await prefixField('Anthropic').press('Enter');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${shots}/retyped.png` });
  check(
    'typing again takes the reason away',
    !(await card().innerText()).includes('at most 100 characters'),
  );

  // The server goes off: the last list stays, shown as offline.
  await stopFake();
  await page.getByRole('button', { name: 'Refresh', exact: true }).first().click();
  await page.waitForTimeout(400);
  const off = await statusOf();
  check('the stopped server is not reachable', off === 'not_running', off);
  check(
    'the closed card counts the last list',
    (await card().innerText()).includes('last list, 3 models'),
  );
  await openDetails();
  check(
    'the last list says it is the last one',
    await card().locator('[data-sink-provider-kept]').isVisible(),
  );
  check(
    'the last list keeps its models',
    JSON.stringify(await modelsShown()) ===
      JSON.stringify(['mac-oai/qwen', 'mac/qwen', 'pc-oai/llama']),
    JSON.stringify(await modelsShown()),
  );
  await page.screenshot({ path: `${shots}/offline.png` });

  // After a reload the last list still shows (it is saved, and the check comes from the server).
  await page.reload();
  await main.waitFor();
  await openProviders();
  check('after a reload still not reachable', (await statusOf()) === 'not_running');
  check(
    'after a reload the last list still shows',
    (await card().innerText()).includes('last list, 3 models'),
  );
  await card().getByRole('button', { name: 'Expand Gate', exact: true }).click();
  check(
    'the filters stay after a reload',
    (await prefixField('OpenAI-compatible').inputValue()) === 'mac-oai/, pc-oai/',
  );

  // Back on: the list is read again, and the note goes.
  await startFake();
  await page.getByRole('button', { name: 'Refresh', exact: true }).first().click();
  await page.waitForTimeout(400);
  const back = await statusOf();
  await openDetails();
  check('back on: Online', back === 'online', back);
  check(
    'back on: no last-list note',
    (await card().locator('[data-sink-provider-kept]').count()) === 0,
  );

  // The latest checks for the model picker.
  const latest = await (await page.request.get(base + '/api/providers/models')).json();
  const gate = latest.checks.find((c) => c.providerId === saved.id);
  check('the picker gets the latest check', gate?.status === 'online', JSON.stringify(gate));
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (err) {
  failed += 1;
  console.log('FAIL crashed', err?.message ?? err);
  await page.screenshot({ path: `${shots}/crash.png` }).catch(() => {});
} finally {
  const left = await page.request
    .get(base + '/api/providers')
    .then((r) => r.json())
    .catch(() => ({ providers: [] }));
  for (const p of left.providers ?? [])
    if (p.name !== 'LiteLLM')
      await page.request.delete(`${base}/api/providers/${p.id}`).catch(() => {});
  await browser.close();
  await stopFake().catch(() => {});
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
