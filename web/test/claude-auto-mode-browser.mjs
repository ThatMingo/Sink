// Claude Code's Auto in the Composer (owner's screenshot, 2026-12-23): it can be chosen with a Claude model on Claude
// Code's own sign-in, and elsewhere says the real reason. On the desktop and on a phone: a new chat, and a switch of the
// model in an open chat, there and back.
// Run against a fresh fake Sink:
//   SINK_URL=http://127.0.0.1:3091 node web/test/claude-auto-mode-browser.mjs
// Starts a stand-in model server on 127.0.0.1:${FAKE_MODEL_PORT:-3098}.
import fs from 'node:fs';
import http from 'node:http';
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const modelPort = Number(process.env.FAKE_MODEL_PORT ?? 3098);
const shots = process.env.SHOTS_DIR ?? '/tmp/claude-auto-mode-shots';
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
let current = page;

const pickModel = async (p, model) => {
  await p.keyboard.press('Escape');
  await p.locator('button.sink-pill[data-kind="picker"]').last().click();
  // A model without levels opens the list itself.
  await p.locator('button.sink-pill[data-kind="dropdown"], [role="option"]').first().waitFor();
  if (!(await p.getByRole('option').count()))
    await p.locator('button.sink-pill[data-kind="dropdown"]').first().click();
  await p.getByRole('option').filter({ hasText: model }).first().click();
  await p.waitForTimeout(500);
};
/** Opens the permission modes and says what Auto is there. */
const modes = async (p) => {
  const auto = p.getByRole('button', { name: 'Auto', exact: true });
  if (!(await auto.isVisible())) await p.getByRole('button', { name: /^Permission mode/ }).click();
  await auto.waitFor({ timeout: 5000 });
  const why = p.getByText(/^Auto: /);
  return {
    auto,
    disabled: await auto.isDisabled(),
    why: (await why.count()) ? await why.first().textContent() : null,
  };
};
const chats = async () =>
  (await (await page.request.get(`${base}/api/bootstrap`)).json()).sessions ?? [];
const until = async (get, ok) => {
  let v = await get();
  for (let i = 0; i < 40 && !ok(v); i++) {
    await page.waitForTimeout(250);
    v = await get();
  }
  return v;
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
  const local = `sink-${added.provider?.id}/qwen3-30b`;
  await page.request.get(`${base}/api/providers/${added.provider?.id}/check`);
  for (const data of [{ action: 'start' }, { action: 'code', code: 'good-code' }])
    await page.request.post(`${base}/api/harnesses/claude/sign-in`, { data });
  const setSonnetRole = async (model) => {
    await page.request.patch(`${base}/api/settings`, {
      data: { litellm: { claudeSonnetModel: model } },
    });
  };
  const listed = async () =>
    (await (await page.request.get(`${base}/api/harnesses`)).json()).capabilities.claude?.models ??
    [];
  const all = await until(
    listed,
    (l) => l.some((m) => m.id === local) && l.some((m) => m.id === 'sink-signin/sonnet'),
  );
  check(
    'the models are listed',
    all.some((m) => m.id === local),
    JSON.stringify(all),
  );

  for (const phone of [false, true]) {
    const where = phone ? 'phone' : 'desktop';
    const p = phone
      ? await (
          await browser.newContext({
            ...devices['iPhone 15'],
            colorScheme: 'dark',
            storageState: await page.context().storageState(),
          })
        ).newPage()
      : page;
    current = p;
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(base);
    if (!phone)
      await p
        .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: 'demo-project' })
        .first()
        .hover();
    await p.getByRole('button', { name: 'New session in demo-project', exact: true }).click();
    const choices = p.getByRole('menu', { name: 'Choose harness for new session' });
    await choices.getByText('Claude Code', { exact: true }).click();
    await choices.waitFor({ state: 'detached' });
    await p.locator('textarea').first().waitFor();

    await pickModel(p, 'qwen3-30b');
    let m = await modes(p);
    check(
      `${where}: a local model has no Auto, with the real reason`,
      m.disabled && /Only for Claude models on Claude Code's own sign-in/.test(m.why ?? ''),
      m.why,
    );
    await p.screenshot({ path: `${shots}/${where}-1-local.png` });
    await pickModel(p, 'Haiku 4.5');
    m = await modes(p);
    check(
      `${where}: a Claude model without Auto says so`,
      m.disabled && /Claude Code doesn't offer Auto for this model/.test(m.why ?? ''),
      m.why,
    );
    await pickModel(p, 'Sonnet');
    m = await modes(p);
    check(`${where}: Sonnet can have Auto`, !m.disabled && m.why === null, m.why);
    if (m.disabled) continue;
    await m.auto.click();
    await p.screenshot({ path: `${shots}/${where}-2-sonnet.png` });
    await p.keyboard.press('Escape');

    const text = `auto ${where}`;
    await p.locator('textarea').first().fill(text);
    if (phone) await p.getByRole('button', { name: 'Send', exact: true }).click();
    else await p.keyboard.press('Enter');
    const chat = async () => (await chats()).find((s) => s.title === text);
    const saved = await until(chat, (s) => s && !s.signs.working);
    check(
      `${where}: the first message goes in Auto`,
      saved?.permissionModes?.permissionMode === 'auto',
      JSON.stringify(saved?.permissionModes),
    );

    // The open chat: to the local model and back without a message, then a message on the local model.
    await pickModel(p, 'qwen3-30b');
    m = await modes(p);
    check(`${where}: open chat, local model: Auto is off`, m.disabled, m.why);
    await p.screenshot({ path: `${shots}/${where}-3-switched.png` });
    await pickModel(p, 'Sonnet');
    m = await modes(p);
    const note = 'Runs on its own; Anthropic checks each action and blocks risky ones';
    check(
      `${where}: back on Sonnet, the chat is still in Auto`,
      !m.disabled && (await p.getByText(note, { exact: true }).isVisible()),
    );
    await pickModel(p, 'qwen3-30b');
    await p.keyboard.press('Escape');
    await p.locator('textarea').first().fill('now local');
    if (phone) await p.getByRole('button', { name: 'Send', exact: true }).click();
    else await p.locator('textarea').first().press('Enter');
    const after = await until(chat, (s) => s?.permissionModes?.permissionMode === 'default');
    check(
      `${where}: a message on the local model is sent, in Default`,
      after?.permissionModes?.permissionMode === 'default' && after?.approvalMode === 'ask',
      JSON.stringify(after?.permissionModes),
    );
  }

  // The Sonnet role on the local model: a chat on Sonnet stays on Sonnet, so it keeps Auto.
  await setSonnetRole(local);
  await page.waitForTimeout(1500);
  current = page;
  await page.reload();
  await main.waitFor();
  await page
    .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: 'auto desktop' })
    .first()
    .click();
  await page.waitForTimeout(1000);
  await pickModel(page, 'Sonnet');
  const m = await modes(page);
  check('Sonnet with its role on a local model can still have Auto', !m.disabled, m.why);
  await page.screenshot({ path: `${shots}/4-role.png` });
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (err) {
  failed += 1;
  console.log('FAIL crashed', err?.message ?? err);
  await current.screenshot({ path: `${shots}/crash.png` }).catch(() => {});
} finally {
  await browser.close();
  fake.closeAllConnections();
  await new Promise((r) => fake.close(r));
}
console.log(`${checks - failed}/${checks} passed`);
process.exit(failed ? 1 : 0);
