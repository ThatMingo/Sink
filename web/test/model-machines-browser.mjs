// Going public, step 11 (PROVIDERS.md "Model machines"): Settings → Models lists the computers the own servers run
// on, each once however many servers it has, online when any of them answered Sink's check, offline when none did.
// Cloud services never show.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/model-machines-browser.mjs
// Starts a stand-in model server on 127.0.0.1:${FAKE_MODEL_PORT:-3099}, and on 127.0.0.2 one that never answers,
// which Sink's check counts as a computer that is off (nothing answers before the time limit).
import fs from 'node:fs';
import http from 'node:http';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const modelPort = Number(process.env.FAKE_MODEL_PORT ?? 3099);
const shots = process.env.SHOTS_DIR ?? '/tmp/model-machines-shots';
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
  res.writeHead(req.url === '/v1/models' ? 200 : 404, { 'content-type': 'application/json' });
  res.end(JSON.stringify(req.url === '/v1/models' ? { data: [{ id: 'qwen' }] } : {}));
});
await new Promise((r) => fake.listen(modelPort, '127.0.0.1', r));
const silent = http.createServer(() => {
  /* never answers */
});
await new Promise((r) => silent.listen(modelPort, '127.0.0.2', r));

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const machines = () => page.locator('[data-sink-model-machine]');
const machine = (host) => page.locator(`[data-sink-model-machine="${host}"]`);
const waitFor = async (fn, ms = 20000) => {
  for (let i = 0; i < ms / 200; i++) {
    if (await fn()) return true;
    await page.waitForTimeout(200);
  }
  return false;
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
  for (const p of (await (await page.request.get(base + '/api/providers')).json()).providers)
    if (p.name !== 'LiteLLM') await page.request.delete(`${base}/api/providers/${p.id}`);
  const add = (data) => page.request.post(`${base}/api/providers`, { data });
  // A second server on the fake LiteLLM's computer, a computer that is off, and a cloud service.
  await add({
    name: 'Home box',
    type: 'own',
    formats: ['openai'],
    address: `http://127.0.0.1:${modelPort}`,
  });
  await add({
    name: 'Studio',
    type: 'own',
    formats: ['openai'],
    address: `http://127.0.0.2:${modelPort}`,
  });
  await add({
    name: 'Router',
    type: 'cloud',
    formats: ['openai'],
    address: 'https://router.example/api/v1',
  });
  await page.reload();
  await main.waitFor();
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Models', exact: true }).first().click();
  await page.locator('[data-sink-model-machines]').waitFor();

  check(
    'each own computer once, cloud services never',
    JSON.stringify(
      await machines().evaluateAll((els) => els.map((e) => e.dataset.sinkModelMachine)),
    ) === JSON.stringify(['127.0.0.1', '127.0.0.2']),
    JSON.stringify(
      await machines().evaluateAll((els) => els.map((e) => e.dataset.sinkModelMachine)),
    ),
  );
  check(
    'a computer names its servers in order',
    (await machine('127.0.0.1').innerText()).startsWith('LiteLLM, Home box'),
    await machine('127.0.0.1').innerText(),
  );
  check(
    'a computer whose server answered is online',
    await waitFor(async () => (await machine('127.0.0.1').getAttribute('data-online')) === 'true'),
    String(await machine('127.0.0.1').getAttribute('data-online')),
  );
  check(
    'a computer that never answers is offline',
    await waitFor(async () => (await machine('127.0.0.2').getAttribute('data-online')) === 'false'),
    String(await machine('127.0.0.2').getAttribute('data-online')),
  );
  check(
    'the row says an offline computer keeps its models',
    await page.getByText('A computer that is off keeps its models in the lists').isVisible(),
  );
  await page.locator('[data-sink-model-machines]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/machines.png` });

  // The server's port refuses: the computer still answered (Not running), so it stays online.
  await new Promise((r) => fake.close(r));
  fake.closeAllConnections?.();
  await page.request.get(`${base}/api/providers/models?fresh=1`);
  const home = (await (await page.request.get(base + '/api/providers')).json()).providers.find(
    (p) => p.name === 'Home box',
  );
  const after = await (await page.request.get(`${base}/api/providers/${home.id}/check`)).json();
  check('the stopped server is Not running', after.status === 'not_running', after.status);
  check(
    'its computer is still online',
    (await machine('127.0.0.1').getAttribute('data-online')) === 'true',
  );
  const words = 'online, but not running: Home box';
  check(
    'and the row says which server on it is not running',
    await waitFor(async () => (await machine('127.0.0.1').innerText()).includes(words), 90_000),
    await machine('127.0.0.1').innerText(),
  );

  // Settings search finds the row.
  await page.getByPlaceholder('Search settings').fill('model machines');
  check(
    'Settings search finds Model machines',
    await page.getByText('Model machines', { exact: true }).first().isVisible(),
  );
  check('no page errors', errors.length === 0, errors.join(' | '));
} finally {
  await browser.close();
  fake.close();
  silent.closeAllConnections();
  silent.close();
}
console.log(`Model machines: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
