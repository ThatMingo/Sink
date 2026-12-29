// Going public, step 8 (PROVIDERS.md "Harnesses and providers"): Claude Code's model list shows each Anthropic-format
// provider in Settings → Providers as its own group, and in a chat under one provider, every other provider's model
// says first that the chat continues under it (Claude Code uses one provider per chat).
// Run against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/claude-providers-browser.mjs
// (start it with SINK_FAKE_PROVIDER_CHECK_MS=2000 so the provider that goes off is noticed quickly).
// Starts a stand-in model server on 127.0.0.1:${FAKE_MODEL_PORT:-3098}.
import http from 'node:http';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const modelPort = Number(process.env.FAKE_MODEL_PORT ?? 3098);
const shots = process.env.SHOTS_DIR ?? '/tmp/claude-providers-shots';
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
        formats: ['anthropic'],
        address: `http://127.0.0.1:${modelPort}`,
      },
    })
  ).json();
  const providerId = added.provider?.id;
  await page.request.get(`${base}/api/providers/${providerId}/check`);

  const projects = (await (await page.request.get(`${base}/api/projects`)).json()).projects;
  const projectId = projects.find((p) => p.name === 'demo-project')?.id;
  await page.request.post(`${base}/api/sessions`, {
    data: {
      projectId,
      harnessId: 'claude',
      text: 'claude providers hello',
      model: `sink-${providerId}/org/qwen-32b`,
    },
  });
  await page.reload();
  await main.waitFor();
  await page
    .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: 'demo-project' })
    .first()
    .click();
  await page
    .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: 'claude providers' })
    .first()
    .click();
  await page.waitForTimeout(1500);

  const list = await options();
  const qwen = list.find((t) => t.startsWith('org/qwen-32b')) ?? '';
  const litellmModel = list.find((t) => t.startsWith('mac/')) ?? '';
  check("the provider's models are in Claude Code's list", Boolean(qwen), JSON.stringify(list));
  check(
    'the provider is its own group',
    (await page.locator('body').innerText()).includes('Home box'),
  );
  check("the chat's own provider says nothing more", !/Continues/.test(qwen), qwen);
  check(
    'a model of another provider says the chat continues under it',
    /Continues this chat under LiteLLM/.test(litellmModel),
    litellmModel,
  );
  await page.screenshot({ path: `${shots}/1-claude-list.png` });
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
