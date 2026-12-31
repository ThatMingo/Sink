// A step that waits for a helper says so, with the helper's latest words; a failed step opens by itself without making
// the chat jump, and not at all with Settings → Chat → Open failed steps off (CHAT.md). Computer and phone.
//   SINK_FAKE_NARRATE_MS=1000 node --import tsx server/test/fake-server.ts /tmp/fk 3091   (fresh folder)
//   SINK_URL=http://127.0.0.1:3091 node web/test/waiting-and-failed-steps-browser.mjs
// Screenshots go to /tmp/waiting-*.png and /tmp/failed-*.png.
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const failures = [];
let checks = 0;
const check = (name, ok, what = '') => {
  checks += 1;
  if (!ok) {
    failures.push(name);
    console.log(`FAIL ${name}: ${what}`);
  }
};
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);
const mark = `t${Date.now() % 100000}`;

try {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
  });
  const phone = await browser.newContext({
    ...devices['iPhone 15'],
    defaultBrowserType: undefined,
  });
  for (const c of [ctx, phone]) {
    c.setDefaultTimeout(10_000);
    await c.request.post(base + '/api/auth/login', {
      data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
    });
  }
  const projects = await (await ctx.request.get(base + '/api/projects')).json();
  const projectId = (projects.projects ?? projects).find((p) => p.name === 'demo-project')?.id;
  const ask = (text) =>
    ctx.request.post(base + '/api/sessions', { data: { projectId, harnessId: 'claude', text } });
  const page = await ctx.newPage();
  await page.goto(base);
  const small = await phone.newPage();
  await small.goto(base);
  const rowOn = (on, text) =>
    on
      .locator(
        on === page
          ? '[aria-label="Projects and sessions"] [role=button]'
          : '.sink-phone-tree-session',
      )
      .filter({ hasText: text })
      .first();
  const open = async (on, text) => {
    const row = rowOn(on, text);
    const project =
      on === page
        ? rowOn(on, 'demo-project')
        : on.locator('.sink-phone-tree-button', { hasText: 'demo-project' }).first();
    await project.waitFor();
    await on.waitForTimeout(700);
    if (!(await row.isVisible())) await project.click();
    await row.click();
  };

  // Waiting for a helper.
  const task = `ask codex: The menu covers the logo ${mark}`;
  await ask(task);
  await Promise.all([open(page, task), open(small, task)]);
  for (const [on, name] of [
    [page, 'computer'],
    [small, 'phone'],
  ]) {
    const words = on.locator('[data-helper-words]').last();
    await words.waitFor();
    const first = await words.textContent();
    const row = await on.locator('[data-step-id]', { has: words }).last().innerText();
    check(`${name}: the row says that it waits`, /Waiting for helper/.test(row), row);
    check(`${name}: and not the tool's name`, !/check_helper|ask_agent/.test(row), row);
    await on.screenshot({ path: `/tmp/waiting-${name}.png` });
    await on
      .waitForFunction(
        (was) => {
          const all = document.querySelectorAll('[data-helper-words]');
          return all.length > 0 && all[all.length - 1].textContent !== was;
        },
        first,
        { timeout: 10_000 },
      )
      .then(
        () => check(`${name}: the words go on`, true),
        () => check(`${name}: the words go on`, false, first),
      );
    const { overflow } = await on.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }));
    check(`${name}: nothing sticks out`, overflow <= 0, String(overflow));
  }
  if (await small.getByRole('button', { name: 'Back', exact: true }).count())
    await small.getByRole('button', { name: 'Back', exact: true }).click();

  // The helper waits for the owner: both lines say so, until the answer.
  const needs = `ask codex: approve ${mark}`;
  await ask(needs);
  await Promise.all([open(page, needs), open(small, needs)]);
  for (const [on, name] of [
    [page, 'computer'],
    [small, 'phone'],
  ]) {
    const says = on.getByText('Helper waits for you');
    await says.nth(1).waitFor();
    check(`${name}: the row and the line above say who is waited for`, (await says.count()) >= 2);
    await on.screenshot({ path: `/tmp/waiting-owner-${name}.png` });
  }
  await page.getByRole('button', { name: 'Open chat' }).last().click();
  await page
    .getByRole('button', { name: /^Approve\b/ })
    .first()
    .click();
  await small.getByText('Helper waits for you').first().waitFor({ state: 'detached' });
  check('gone after the answer', true);
  if (await small.getByRole('button', { name: 'Back', exact: true }).count())
    await small.getByRole('button', { name: 'Back', exact: true }).click();

  // A long failure: how high its row gets.
  for (const failedStepsOpen of [true, false]) {
    await ctx.request.patch(base + '/api/settings', { data: { chat: { failedStepsOpen } } });
    const text = `break loudly ${failedStepsOpen ? 'on' : 'off'} ${mark}`;
    await ask(text);
    await Promise.all([open(page, text), open(small, text)]);
    for (const [on, name, most] of [
      [page, 'computer', 330],
      [small, 'phone', 480],
    ]) {
      const step = on.locator('[data-step-id]', { hasText: 'npm run build' });
      await step.getByText('failed').first().waitFor();
      const height = (await step.boundingBox()).height;
      const shot = `/tmp/failed-${failedStepsOpen ? 'on' : 'off'}-${name}.png`;
      await on.screenshot({ path: shot });
      console.log(`${name}, open failed steps ${failedStepsOpen}: the row is ${height} px high`);
      if (failedStepsOpen) {
        check(`${name}: opens by itself, and stays small`, height > 60 && height <= most, height);
      } else {
        check(`${name}: stays closed`, height < 40, height);
        await step.getByRole('button').first().click();
        await step.getByText('Input').waitFor();
        check(`${name}: one click opens it`, true);
      }
    }
    if (await small.getByRole('button', { name: 'Back', exact: true }).count())
      await small.getByRole('button', { name: 'Back', exact: true }).click();
  }
  await ctx.request.patch(base + '/api/settings', { data: { chat: { failedStepsOpen: true } } });

  // The setting itself.
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  const dialog = page.getByRole('dialog').first();
  await dialog.getByRole('button', { name: 'Chat', exact: true }).first().click();
  const toggle = dialog.getByRole('switch', { name: 'Open failed steps' });
  await toggle.click();
  await dialog
    .locator('[role=switch][aria-label="Open failed steps"][aria-checked=false]')
    .waitFor();
  await toggle.scrollIntoViewIfNeeded();
  await page.screenshot({ path: '/tmp/failed-setting.png' });
  const saved = await (await ctx.request.get(base + '/api/settings')).json();
  check('the setting is saved', (saved.settings ?? saved).chat.failedStepsOpen === false);
  await ctx.request.patch(base + '/api/settings', { data: { chat: { failedStepsOpen: true } } });
} catch (err) {
  failures.push('run');
  console.log(`FAIL ${err.message}`);
} finally {
  await browser.close();
}
console.log(`Waiting and failed steps: ${checks} checks, ${failures.length} failed`);
if (failures.length) process.exitCode = 1;
