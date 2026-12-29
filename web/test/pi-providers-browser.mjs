// Going public, step 7a (PROVIDERS.md "Harnesses and providers"): Pi's model list shows each provider in Settings →
// Providers as its own group, a model from it can be chosen, and a provider that goes off keeps its models, saying so.
// Run against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/pi-providers-browser.mjs
// (start it with SINK_FAKE_PROVIDER_CHECK_MS=2000 so the provider that goes off is noticed quickly).
// Starts a stand-in model server on 127.0.0.1:${FAKE_MODEL_PORT:-3098}.
import http from 'node:http';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const modelPort = Number(process.env.FAKE_MODEL_PORT ?? 3098);
const shots = process.env.SHOTS_DIR ?? '/tmp/pi-providers-shots';
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};

let fake = null;
const startFake = async () => {
  fake = http.createServer((req, res) => {
    res.writeHead(req.url === '/v1/models' ? 200 : 404, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify(
        req.url === '/v1/models' ? { data: [{ id: 'org/qwen-32b' }, { id: 'llama' }] } : {},
      ),
    );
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
const options = async () => {
  await page.locator('button.sink-pill[data-kind="picker"]').last().click();
  await page.locator('button.sink-pill[data-kind="dropdown"]').first().click();
  await page.getByRole('option').first().waitFor({ timeout: 5000 });
  return page.getByRole('option').allInnerTexts();
};
const closeList = async () => {
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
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
  const added = await (
    await page.request.post(`${base}/api/providers`, {
      data: {
        name: 'Home box',
        type: 'own',
        formats: ['openai'],
        address: `http://127.0.0.1:${modelPort}`,
      },
    })
  ).json();
  const providerId = added.provider?.id;
  await page.request.get(`${base}/api/providers/${providerId}/check`);

  const projects = (await (await page.request.get(`${base}/api/projects`)).json()).projects;
  const projectId = projects.find((p) => p.name === 'demo-project')?.id;
  const session = (
    await (
      await page.request.post(`${base}/api/sessions`, {
        data: { projectId, harnessId: 'pi', text: 'pi providers hello' },
      })
    ).json()
  ).session;
  await page.reload();
  await main.waitFor();
  await page
    .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: 'demo-project' })
    .first()
    .click();
  await page
    .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: 'pi providers' })
    .first()
    .click();
  await page.waitForTimeout(1500);

  const list = await options();
  check(
    "the provider's models are in Pi's list",
    list.some((t) => t.startsWith('org/qwen-32b')) && list.some((t) => t.startsWith('llama')),
    JSON.stringify(list),
  );
  check(
    'LiteLLM models are still there',
    list.some((t) => t.includes('mac-oai/')),
    JSON.stringify(list),
  );
  const body = await page.locator('body').innerText();
  check('the provider is its own group', body.includes('Home box'));
  await page.screenshot({ path: `${shots}/1-groups.png` });

  await page
    .getByRole('option', { name: /^org\/qwen-32b/ })
    .first()
    .click();
  await page.waitForTimeout(800);
  const saved = (await (await page.request.get(`${base}/api/sessions/${session.id}`)).json())
    .session;
  check(
    'the session keeps the provider and the model',
    saved?.model === `sink-${providerId}/org/qwen-32b`,
    JSON.stringify(saved?.model),
  );
  await closeList();

  // The provider goes off: its models stay, saying so.
  await stopFake();
  await page.request.get(`${base}/api/providers/${providerId}/check`);
  await page.waitForTimeout(2500);
  const offList = await options();
  const qwen = offList.find((t) => t.startsWith('org/qwen-32b')) ?? '';
  check('its models stay when it is off', Boolean(qwen), JSON.stringify(offList));
  check('they say the provider is offline', /Home box is offline/.test(qwen), qwen);
  await page.screenshot({ path: `${shots}/2-offline.png` });
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (err) {
  failed += 1;
  console.log('FAIL crashed', err?.message ?? err);
  await page.screenshot({ path: `${shots}/crash.png` }).catch(() => {});
} finally {
  const left = await page.request
    .get(`${base}/api/providers`)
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
