// The owner's M3 test (2026-12-19): a Claude Code chat on its own sign-in, with a role that Settings → Models sends to a
// provider's model. The role leaves the picker as it is (a chat runs on the model picked for it, owner 2026-12-23),
// Settings → Models says so, and a switch Claude Code refuses is said in the Composer
// instead of leaving the picker looking stuck.
// Run against a fresh fake Sink started with SINK_FAKE_REFUSE_MODEL=sink-signin/default:
//   SINK_URL=http://127.0.0.1:3091 node web/test/claude-model-switch-browser.mjs
// Starts a stand-in model server on 127.0.0.1:${FAKE_MODEL_PORT:-3098}.
import fs from 'node:fs';
import http from 'node:http';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const modelPort = Number(process.env.FAKE_MODEL_PORT ?? 3098);
const shots = process.env.SHOTS_DIR ?? '/tmp/claude-model-switch-shots';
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
  res.end(JSON.stringify(req.url === '/v1/models' ? { data: [{ id: 'qwen3-30b' }] } : {}));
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
const claudeModels = async () =>
  (await (await page.request.get(`${base}/api/harnesses`)).json()).capabilities.claude?.models ??
  [];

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
  // Claude Code's own sign-in, as Settings → Harnesses does it.
  await page.request.post(`${base}/api/harnesses/claude/sign-in`, { data: { action: 'start' } });
  await page.request.post(`${base}/api/harnesses/claude/sign-in`, {
    data: { action: 'code', code: 'good-code' },
  });
  // Settings → Models: the Sonnet role goes to the box's model.
  await page.request.patch(`${base}/api/settings`, {
    data: { litellm: { claudeSonnetModel: `sink-${providerId}/qwen3-30b` } },
  });
  await page.waitForTimeout(1500);
  const sonnet = (await claudeModels()).find((m) => m.id === 'sink-signin/sonnet');
  check(
    "the list keeps Claude Code's own words for Sonnet",
    sonnet?.description === 'Efficient for routine tasks',
    JSON.stringify(sonnet),
  );

  const projects = (await (await page.request.get(`${base}/api/projects`)).json()).projects;
  const projectId = projects.find((p) => p.name === 'demo-project')?.id;
  await page.request.post(`${base}/api/sessions`, {
    data: { projectId, harnessId: 'claude', text: 'switch hello', model: 'sink-signin/sonnet' },
  });
  await page.reload();
  await main.waitFor();
  await page
    .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: 'demo-project' })
    .first()
    .click();
  await page
    .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: 'switch hello' })
    .first()
    .click();
  await page.waitForTimeout(1500);
  await page.locator('button.sink-pill[data-kind="picker"]').last().click();
  await page.locator('button.sink-pill[data-kind="dropdown"]').first().click();
  await page.getByRole('option').first().waitFor({ timeout: 5000 });
  const list = await page.getByRole('option').allInnerTexts();
  check(
    'the picker shows Sonnet as Sonnet, not as its role',
    list.some((t) => t.startsWith('Sonnet') && t.includes('Efficient for routine tasks')) &&
      !list.some((t) => t.includes('Goes to')),
    JSON.stringify(list),
  );
  await page
    .getByRole('option')
    .filter({ hasText: 'Efficient for routine tasks' })
    .first()
    .scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/1-picker.png` });

  // Claude Code refuses the switch: the Composer says so, and the chat keeps its model.
  await page.getByRole('option').filter({ hasText: 'Default (recommended)' }).first().click();
  const refusal = page.getByText('Unable to validate model: sink-signin/default');
  await refusal.waitFor({ timeout: 5000 }).catch(() => {});
  check('a refused switch is said in the Composer', await refusal.isVisible());
  const sessions = (await (await page.request.get(`${base}/api/bootstrap`)).json()).sessions ?? [];
  const chat = sessions.find((s) => s.harnessId === 'claude');
  check(
    'the chat keeps its model',
    chat?.model === 'sink-signin/sonnet',
    JSON.stringify(chat?.model),
  );
  await page.screenshot({ path: `${shots}/2-refused.png` });

  // Settings → Models says what the roles are for.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Alt+,');
  await page.getByText('Models', { exact: true }).first().click();
  const words = page.getByText('A chat always runs on the model you pick for it.');
  await words.waitFor({ timeout: 5000 }).catch(() => {});
  check('Settings → Models says a role never changes the chat', await words.isVisible());
  await words.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/3-settings.png` });
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (err) {
  failed += 1;
  console.log('FAIL crashed', err?.message ?? err);
  await page.screenshot({ path: `${shots}/crash.png` }).catch(() => {});
} finally {
  await browser.close();
  fake.closeAllConnections();
  await new Promise((r) => fake.close(r));
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
