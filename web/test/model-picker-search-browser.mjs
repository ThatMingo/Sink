// The Composer's model list (PROVIDERS.md "Models"; the stranger's look, 5): a cloud provider's long list has a search
// field, and nobody's first message goes to a model picked by chance: Send opens the list first. The next new chat
// takes the model of the newest one. On a computer and on a phone.
//   Certificate for the stand-in cloud provider and a fresh fake Sink that trusts it:
//   openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=127.0.0.1 -addext subjectAltName=IP:127.0.0.1 \
//     -keyout /tmp/folds-key.pem -out /tmp/folds-cert.pem
//   NODE_EXTRA_CA_CERTS=/tmp/folds-cert.pem node --import tsx server/test/fake-server.ts /tmp/mp 3091
//   SINK_URL=http://127.0.0.1:3091 node web/test/model-picker-search-browser.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import https from 'node:https';

const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const port = Number(process.env.FAKE_MODEL_PORT ?? 3099);
const certDir = process.env.CERT_DIR ?? '/tmp';
const shots = process.env.SINK_SCREENSHOTS ?? '/tmp/model-picker';
fs.mkdirSync(shots, { recursive: true });
const cloud = https.createServer(
  {
    key: fs.readFileSync(`${certDir}/folds-key.pem`),
    cert: fs.readFileSync(`${certDir}/folds-cert.pem`),
  },
  (req, res) => {
    const list = req.url.startsWith('/v1/models');
    const data = Array.from({ length: 300 }, (_, i) => ({ id: `vendor-${i % 10}/model-${i}` }));
    res.writeHead(list ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify(list ? { data } : {}));
  },
);
await new Promise((r) => cloud.listen(port, '127.0.0.1', r));

const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);
const login = { username: 'admin', password: 'test-pass-secret-123' };
const open = async (options) => {
  const context = await browser.newContext({ deviceScaleFactor: 2, ...options });
  context.setDefaultTimeout(8000);
  await context.request.post(`${base}/api/auth/login`, { data: login });
  const page = await context.newPage();
  page.on('pageerror', (error) => assert.fail(error.message));
  return page;
};
const page = await open({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
const call = async (method, path, data) => {
  const res = await page.context().request.fetch(`${base}/api${path}`, { method, data });
  assert.ok(res.ok(), `${path}: ${res.status()} ${await res.text()}`);
  return res.json();
};
const { settings } = await call('GET', '/bootstrap');
// The fake's own server offers nothing to Pi here: its first model would be taken, and costs nothing.
for (const p of settings.providers ?? [])
  await call('PUT', `/providers/${p.id}`, {
    name: p.name,
    type: p.type,
    formats: ['anthropic'],
    address: p.address,
  });
await call('PATCH', '/settings', { harnesses: { defaultHarness: 'pi' } });
await call('POST', '/providers', {
  name: 'Router',
  type: 'cloud',
  formats: ['openai'],
  address: `https://127.0.0.1:${port}/v1`,
  key: 'test-key',
});
await call('GET', '/providers/models'); // Settings → Providers asks for this check.
const list = (p) => p.locator('[data-sink-model-list]');
const search = (p) => p.getByPlaceholder('Search 300 models');

await page.goto(base);
await page.getByText('Choose a model', { exact: true }).waitFor();
const box = page.getByPlaceholder('Message Pi…');
await box.fill('hello there');
await box.press('Enter');
await list(page).waitFor();
assert.equal(await box.inputValue(), 'hello there', 'the message stays until a model is chosen');
assert.equal(await list(page).getByRole('option').count(), 300);
await search(page).fill('VENDOR-7 model-27');
assert.equal(await list(page).getByRole('option').count(), 2, 'model-27 and model-277');
await page.screenshot({ path: `${shots}/search.png` });
await search(page).fill('nothing like it');
await page.getByText('No model has that name.').waitFor();
await search(page).fill('model-277');
await search(page).press('Enter');
await page.getByText('model-277 · Router').first().waitFor();
await box.press('Enter');
await page.getByText('Fake answer to: hello there').first().waitFor();

// The next new chat starts on the newest chat's model, so a cloud-only owner chooses once.
await page.locator('[data-container-id="sidebar"]').getByText('demo-project').first().hover();
await page.getByRole('button', { name: 'New session in demo-project', exact: true }).click();
await page.locator('.sink-popup-item').filter({ hasText: /Pi/ }).first().click();
await page.getByText('Send a message to start one.').waitFor();
await page.getByText('model-277 · Router').first().waitFor();

const phone = await open({ ...devices['iPhone 15'], defaultBrowserType: undefined });
await phone.goto(base);
await phone
  .getByRole('button', { name: /^New session/ })
  .first()
  .click();
await phone.locator('.sink-popup-item').filter({ hasText: /Pi/ }).first().click();
await phone.getByRole('button', { name: 'Model and effort' }).click();
await phone
  .getByRole('button', { name: /model-277/ })
  .last()
  .click();
await list(phone).waitFor();
await phone.screenshot({ path: `${shots}/phone.png` });
await search(phone).fill('model-299');
assert.equal(await list(phone).getByRole('option').count(), 1);
await phone.screenshot({ path: `${shots}/phone-search.png` });
await browser.close();
cloud.close();
console.log('model-picker-search: ok');
