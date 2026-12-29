// Local-model recovery, plan PR 1 (docs/WORK/local-models/RECOVERY-PLAN.md): a Claude Code chat on a provider's model
// offers the effort levels Claude Code reported for it, and the level shown is the level the next message sends.
// Opening the picker on a model Claude Code hasn't reported yet asks Claude Code for the levels, in a new chat too, so
// the slider is there before the first message (owner, 2026-12-22).
// Run it a second time against a fake Sink with SINK_FAKE_NO_EFFORT_ANSWER=1, and the same variable here: Claude Code
// doesn't answer, the picker says why it has no levels, and a message sent then keeps the chat's saved level (GPT
// review of the recovery, 1).
// Run against a fresh fake Sink:
//   SINK_URL=http://127.0.0.1:3091 node web/test/claude-provider-effort-browser.mjs
// Starts a stand-in model server on 127.0.0.1:${FAKE_MODEL_PORT:-3098}.
import fs from 'node:fs';
import http from 'node:http';
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const modelPort = Number(process.env.FAKE_MODEL_PORT ?? 3098);
const shots = process.env.SHOTS_DIR ?? '/tmp/claude-provider-effort-shots';
fs.mkdirSync(shots, { recursive: true });
const noAnswer = process.env.SINK_FAKE_NO_EFFORT_ANSWER === '1';
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};

let slowList = 0;
const fake = http.createServer(async (req, res) => {
  if (slowList && req.url === '/v1/models') await new Promise((r) => setTimeout(r, slowList));
  res.writeHead(req.url === '/v1/models' ? 200 : 404, { 'content-type': 'application/json' });
  res.end(
    JSON.stringify(
      req.url === '/v1/models'
        ? { data: ['qwen3-30b', 'qwen-small', 'new-desktop', 'new-phone'].map((id) => ({ id })) }
        : {},
    ),
  );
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
const chat = async () =>
  ((await (await page.request.get(`${base}/api/bootstrap`)).json()).sessions ?? []).find(
    (s) => s.harnessId === 'claude',
  );

/** A new Claude Code chat in the demo project, with the model of that name picked and the picker open. */
async function newChat(p, phone, model) {
  await p.goto(base);
  const start = p.getByRole('button', { name: 'New session in demo-project', exact: true });
  if (!phone)
    await p
      .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: 'demo-project' })
      .first()
      .hover();
  await start.waitFor();
  await start.click();
  const choices = p.getByRole('menu', { name: 'Choose harness for new session' });
  await choices.getByText('Claude Code', { exact: true }).click();
  await choices.waitFor({ state: 'detached' });
  await p.locator('textarea').first().waitFor();
  await p.locator('button.sink-pill[data-kind="picker"]').last().click();
  await p.locator('button.sink-pill[data-kind="dropdown"]').first().click();
  await p.getByRole('option').filter({ hasText: model }).first().click();
}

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
  const big = `sink-${providerId}/qwen3-30b`;

  let before = null;
  for (let i = 0; i < 40 && !before; i++) {
    await page.waitForTimeout(250);
    before = (await claudeModels()).find((m) => m.id === big);
  }
  check(
    'before the first message: no levels, and the reason',
    before?.effortLevels?.length === 0 && /first message/.test(before?.effortPendingReason ?? ''),
    JSON.stringify(before),
  );

  const projects = (await (await page.request.get(`${base}/api/projects`)).json()).projects;
  const projectId = projects.find((p) => p.name === 'demo-project')?.id;
  await page.request.post(`${base}/api/sessions`, {
    data: { projectId, harnessId: 'claude', text: 'effort hello', model: big },
  });
  let after = null;
  for (let i = 0; i < 40 && !after?.effortLevels?.length; i++) {
    await page.waitForTimeout(250);
    after = (await claudeModels()).find((m) => m.id === big);
  }
  check(
    'after the first message: the levels Claude Code reported',
    JSON.stringify(after?.effortLevels?.map((l) => l.id)) ===
      JSON.stringify(['low', 'medium', 'high', 'xhigh', 'max']),
    JSON.stringify(after),
  );

  await page.reload();
  await main.waitFor();
  await page
    .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: 'demo-project' })
    .first()
    .click();
  await page
    .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: 'effort hello' })
    .first()
    .click();
  await page.waitForTimeout(1500);
  await page.locator('button.sink-pill[data-kind="picker"]').last().click();
  const slider = page.getByRole('slider', { name: 'Effort' });
  await slider.waitFor({ timeout: 5000 }).catch(() => {});
  check('the picker shows the effort slider', await slider.isVisible());
  check(
    'it starts at Medium, as for the sign-in models',
    (await slider.getAttribute('aria-valuetext')) === 'Medium',
    String(await slider.getAttribute('aria-valuetext')),
  );
  await slider.focus();
  await page.keyboard.press('Home');
  await page.waitForTimeout(500);
  check('Low is shown', (await slider.getAttribute('aria-valuetext')) === 'Low');
  await page.screenshot({ path: `${shots}/1-low.png` });
  check(
    'the chat saved Low',
    (await chat())?.effort === 'low',
    JSON.stringify((await chat())?.effort),
  );

  // A provider's model not used yet: no levels, and the picker says why, until Claude Code answers.
  await page.locator('button.sink-pill[data-kind="dropdown"]').first().click();
  await page.getByRole('option').filter({ hasText: 'qwen-small' }).first().click();
  await page.waitForTimeout(800);
  const pending = page.locator('[data-effort-pending]');
  if (!(await pending.isVisible()))
    await page.locator('button.sink-pill[data-kind="picker"]').last().click();
  if (noAnswer) {
    await page.waitForTimeout(1500);
    check(
      'a model not reported yet says why it has no levels',
      /first message/.test((await pending.textContent().catch(() => '')) ?? ''),
    );
    await page.screenshot({ path: `${shots}/2-pending.png` });
  } else {
    await slider.waitFor({ timeout: 5000 }).catch(() => {});
    check(
      'the slider comes without a message, still at Low',
      (await slider.getAttribute('aria-valuetext').catch(() => '')) === 'Low',
    );
    check('the line about waiting is gone', !(await pending.isVisible()));
    await page.screenshot({ path: `${shots}/2-asked.png` });
  }

  // GPT review of the recovery, 1: a message sent while the levels are not known yet (as after Sink restarts) keeps
  // the chat's saved level, and sends it.
  await page.keyboard.press('Escape');
  const box = page.locator('textarea').first();
  await box.click();
  await box.fill('keep my level');
  await page.keyboard.press('Enter');
  let kept = null;
  for (let i = 0; i < 40 && kept === null; i++) {
    await page.waitForTimeout(250);
    const s = await chat();
    if (s?.model?.endsWith('/qwen-small')) kept = s.effort;
  }
  check('a send before the levels are known keeps Low', kept === 'low', JSON.stringify(kept));

  // A new chat, on the desktop and on a phone: picking the model is enough, and the first message carries the level.
  if (!noAnswer) {
    for (const [i, name] of ['new-desktop', 'new-phone'].entries()) {
      const phone = name === 'new-phone';
      const p = phone
        ? await (
            await browser.newContext({
              ...devices['iPhone 15'],
              storageState: await page.context().storageState(),
            })
          ).newPage()
        : page;
      p.on('pageerror', (e) => errors.push(e.message));
      await newChat(p, phone, name);
      const asking = p.locator('[data-effort-pending]', { hasText: 'asking Claude Code' });
      await asking.waitFor({ timeout: 3000 }).catch(() => {});
      check(`${name}: says it is asking`, await asking.isVisible());
      await p.screenshot({ path: `${shots}/${3 + i * 2}-${name}-asking.png` });
      const s = p.getByRole('slider', { name: 'Effort' });
      await s.waitFor({ timeout: 5000 }).catch(() => {});
      check(`${name}: the slider is there before any message`, await s.isVisible());
      await s.focus();
      await p.keyboard.press('Home');
      await p.screenshot({ path: `${shots}/${4 + i * 2}-${name}-slider.png` });
      await p.keyboard.press('Escape');
      const area = p.locator('textarea').first();
      await area.fill(`first ${name}`);
      const [sent] = await Promise.all([
        p.waitForRequest((q) => q.method() === 'POST' && /\/api\/sessions$/.test(q.url())),
        phone
          ? p.getByRole('button', { name: 'Send', exact: true }).click()
          : p.keyboard.press('Enter'),
      ]);
      check(
        `${name}: the first message carries Low`,
        sent.postDataJSON().effort === 'low',
        sent.postData(),
      );
    }
  }

  // The owner, 2026-12-28: levels ticked in Settings → Models are the ones the picker offers, in an open chat too.
  if (!noAnswer) {
    const opened = async () => {
      await page.goto(base);
      await main.waitFor();
      await page
        .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: 'effort hello' })
        .first()
        .click();
      await page.waitForTimeout(1000);
    };
    await opened();
    await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
    await page.getByRole('button', { name: 'Models', exact: true }).first().click();
    const group = page.locator('[data-sink-provider-models="Home box"]');
    await group.waitFor();
    const row = group.locator('[data-sink-model-row="qwen-small"]');
    if (!(await row.isVisible())) await group.getByRole('button').first().click();
    await row
      .getByRole('radiogroup', { name: 'qwen-small Thinks' })
      .getByRole('radio', { name: 'Yes', exact: true })
      .click();
    for (const level of ['Off', 'High', 'Max']) {
      await row.getByRole('checkbox', { name: `qwen-small ${level}`, exact: true }).click();
      await page.waitForTimeout(400);
    }
    check(
      'Settings says that Claude Code has no Off',
      /Claude Code has no Off/.test(
        (await row.locator('[data-sink-levels-note]').textContent()) ?? '',
      ),
    );
    await page.screenshot({ path: `${shots}/7-ticked-settings.png` });
    await opened();
    await page.locator('button.sink-pill[data-kind="picker"]').last().click();
    await slider.waitFor({ timeout: 5000 }).catch(() => {});
    const shown = [];
    await slider.focus();
    await page.keyboard.press('Home');
    for (let i = 0; i < 5; i++) {
      await page.waitForTimeout(200);
      const at = await slider.getAttribute('aria-valuetext');
      if (at !== shown.at(-1)) shown.push(at);
      await page.keyboard.press('ArrowRight');
    }
    check('the picker offers only High and Max', shown.join() === 'High,Max', shown.join());
    await page.waitForTimeout(400);
    // Newer chats of Claude Code are in the list by now: this one is found by its model.
    const { sessions } = await (await page.request.get(`${base}/api/bootstrap`)).json();
    const saved = sessions.filter((s) => s.model?.endsWith('/qwen-small')).map((s) => s.effort);
    check('and saves the one picked', saved.join() === 'max', saved.join());
    await page.screenshot({ path: `${shots}/8-ticked-picker.png` });
  }

  // GPT's re-check of the recovery, A: after a real restart, while the provider is still listing its models, Low and
  // High both stay. Needs SINK_RESTART: a command that restarts the fake Sink on the same data and returns.
  if (process.env.SINK_RESTART) {
    const { execSync } = await import('node:child_process');
    for (const level of ['low', 'high']) {
      slowList = 0;
      const id = (await chat()).id;
      await page.request.patch(`${base}/api/sessions/${id}`, { data: { effort: level } });
      slowList = 15_000;
      execSync(process.env.SINK_RESTART, { stdio: 'ignore' });
      await page.goto(base);
      await login.or(main).first().waitFor();
      if (await login.isVisible()) {
        await login.fill('admin');
        await page
          .locator('input[type=password]')
          .fill(process.env.SINK_PASSWORD ?? 'test-pass-secret-123');
        await page.locator('button[type=submit]').click();
      }
      await main.waitFor();
      const area = page.locator('textarea').first();
      if (!(await area.isVisible()))
        await page
          .locator('[aria-label="Projects and sessions"] [role=button]', {
            hasText: 'effort hello',
          })
          .first()
          .click();
      await area.waitFor();
      const listedYet = (await claudeModels()).some((m) => m.id.endsWith('/qwen-small'));
      const [sent] = await Promise.all([
        page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/${id}/turns`)),
        area.fill(`after restart ${level}`).then(() => page.keyboard.press('Enter')),
      ]);
      await sent.response();
      check(`${level}: sent while the model is not listed`, !listedYet);
      check(
        `${level}: the send carries it and the chat keeps it`,
        sent.postDataJSON().effort === level && (await chat())?.effort === level,
        JSON.stringify([sent.postDataJSON().effort, (await chat())?.effort]),
      );
      await page.waitForTimeout(16_000);
      check(`${level}: still saved once the list came`, (await chat())?.effort === level);
    }
  }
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
