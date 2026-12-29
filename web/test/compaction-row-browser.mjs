// One compaction is one row in the reply (owner, 2026-12-07): while the harness compacts, "Compacting context…"
// with a moving bar; when it ends, the same row turns into "Context compacted". Never one line per event.
// The fake repeats Claude Code's status "compacting" 8 times ("compacting"), and sends Pi's start/end outside the work
// ("compacting pi", "compacting pi abort"). Checks desktop, reload and the phone page.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/compaction-row-browser.mjs
// SINK_PROJECT = a project folder of that fake (default /tmp/fake1/projects/demo-project). SHOTS_DIR = screenshots.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR;
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  } else if (process.env.VERBOSE) console.log(`ok   ${name} ${info}`);
};
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});

const login = async (page) => {
  await page.goto(base);
  const user = page.locator('#sink-login-username');
  const main = page.locator('[data-sink-main-area], [data-phone-shell]');
  await user.or(main).first().waitFor();
  if (await user.isVisible()) {
    await user.fill('admin');
    await page
      .locator('input[type=password]')
      .fill(process.env.SINK_PASSWORD ?? 'test-pass-secret-123');
    await page.locator('button[type=submit]').click();
  }
  await page.waitForTimeout(1500);
};
const rowCounts = async (page) => ({
  running: await page.locator('[data-compaction-row="running"]').count(),
  done: await page.locator('[data-compaction-row="done"]').count(),
  aborted: await page.locator('[data-compaction-row="aborted"]').count(),
  stopped: await page.locator('[data-compaction-row="stopped"]').count(),
  bars: await page.locator('[data-compaction-row="running"] [role=progressbar]').count(),
  lines: await page.getByText('Compacting context…', { exact: true }).count(),
});
const openSession = async (page, title) => {
  const list = '[aria-label="Projects and sessions"] [role=button]';
  const row = page.locator(list, { hasText: title }).first();
  if (!(await row.isVisible().catch(() => false))) {
    await page.locator(list, { hasText: 'demo-project' }).first().click();
    await row.waitFor({ timeout: 5000 });
  }
  await row.click();
  await page.waitForTimeout(800);
};
// After the turn the Work block folds (Chat setting "Steps after turn"); the row is inside it, like the steps.
const unfold = async (page) => {
  const header = page.locator('button', { hasText: /^Ran \d+ command/ }).last();
  if (
    (await header.isVisible().catch(() => false)) &&
    (await page.locator('[data-compaction-row]').count()) === 0
  )
    await header.click();
  await page.waitForTimeout(300);
};
const waitFor = async (page, fn, ms = 15000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await page.waitForTimeout(200);
  }
  return false;
};

try {
  for (const scheme of ['dark', 'light']) {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      colorScheme: scheme,
    });
    await login(page);
    const projectId = (
      await (
        await page.request.post(base + '/api/projects', {
          data: { path: process.env.SINK_PROJECT ?? '/tmp/fake1/projects/demo-project' },
        })
      ).json()
    ).project?.id;
    for (const [harness, text, end] of [
      ['claude', 'compacting', 'done'],
      ['pi', 'compacting pi', 'done'],
      ['pi', 'compacting pi abort', 'aborted'],
    ]) {
      const title = `${scheme} ${text}`;
      const sid = (
        await (
          await page.request.post(base + '/api/sessions', {
            data: { projectId, harnessId: harness, text: title },
          })
        ).json()
      ).session?.id;
      await openSession(page, title);
      const running = await waitFor(page, async () => (await rowCounts(page)).running === 1, 5000);
      check(`${title}: running row shows`, running);
      await page.waitForTimeout(3500); // several repeated "compacting" events arrive meanwhile
      const during = await rowCounts(page);
      check(
        `${title}: one row while compacting`,
        during.running === 1 && during.lines === 1 && during.done === 0,
        JSON.stringify(during),
      );
      check(`${title}: moving bar`, during.bars === 1, JSON.stringify(during));
      const anim = await page
        .locator('.sink-progress-indeterminate')
        .first()
        .evaluate((el) => getComputedStyle(el).animationName)
        .catch(() => '');
      check(`${title}: bar animates`, anim === 'sink-work', anim);
      if (shots && harness === 'claude')
        await page
          .locator('[data-compaction-row]')
          .first()
          .screenshot({ path: `${shots}/desktop-${scheme}-running-row.png` })
          .catch(() => {});
      if (shots && harness === 'claude')
        await page.screenshot({ path: `${shots}/desktop-${scheme}-running.png` });
      const ended = await waitFor(
        page,
        async () => {
          await unfold(page);
          return (await rowCounts(page))[end] === 1;
        },
        12000,
      );
      const after = await rowCounts(page);
      check(
        `${title}: turns into ${end} in place`,
        ended && after.running === 0 && after.lines === 0 && after.bars === 0,
        JSON.stringify(after),
      );
      if (shots && (harness === 'claude' || end === 'aborted'))
        await page.screenshot({
          path: `${shots}/desktop-${scheme}-${end}${harness === 'pi' ? '-pi' : ''}.png`,
        });
      const saved = (
        await (await page.request.get(`${base}/api/sessions/${sid}`)).json()
      ).turns?.at(-1);
      const items = (saved?.workItems ?? []).filter((w) => w.harnessEvent).length;
      check(`${title}: server keeps one start and one end`, items === 2, String(items));
      await page.reload();
      await page.waitForTimeout(1500);
      await openSession(page, title);
      await unfold(page);
      const reloaded = await rowCounts(page);
      check(
        `${title}: same after reload`,
        reloaded[end] === 1 && reloaded.running === 0 && reloaded.lines === 0,
        JSON.stringify(reloaded),
      );
    }
    await page.close();
  }

  // Phone page (iPhone 15): same shared chat code.
  const ctx = await browser.newContext({
    viewport: { width: 393, height: 852 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 3,
    colorScheme: 'dark',
  });
  const phone = await ctx.newPage();
  await login(phone);
  const projectId = (
    await (
      await phone.request.post(base + '/api/projects', {
        data: { path: process.env.SINK_PROJECT ?? '/tmp/fake1/projects/demo-project' },
      })
    ).json()
  ).project?.id;
  await phone.request.post(base + '/api/sessions', {
    data: { projectId, harnessId: 'claude', text: 'phone compacting' },
  });
  await phone.reload();
  await phone.waitForTimeout(1500);
  const phoneRow = phone
    .locator('.sink-phone-tree-session')
    .getByText('phone compacting', { exact: true });
  if (!(await phoneRow.isVisible()))
    await phone.getByText('demo-project', { exact: true }).first().click();
  await phoneRow.click();
  const phoneRunning = await waitFor(
    phone,
    async () => (await rowCounts(phone)).running === 1,
    6000,
  );
  const pDuring = await rowCounts(phone);
  check(
    'phone: one running row with a bar',
    phoneRunning && pDuring.lines === 1 && pDuring.bars === 1,
    JSON.stringify(pDuring),
  );
  const width = await phone.evaluate(() => document.documentElement.scrollWidth);
  check('phone: no sideways scroll', width <= 393, String(width));
  if (shots) await phone.screenshot({ path: `${shots}/phone-running.png` });
  const pEnded = await waitFor(
    phone,
    async () => {
      await unfold(phone);
      return (await rowCounts(phone)).done === 1;
    },
    12000,
  );
  check('phone: turns into done', pEnded && (await rowCounts(phone)).lines === 0);
  if (shots) await phone.screenshot({ path: `${shots}/phone-done.png` });
} catch (err) {
  failed += 1;
  console.log('FAIL exception', err?.stack ?? err);
} finally {
  await browser.close();
}
console.log(`compaction-row-browser: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
