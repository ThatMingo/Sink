// A Panel that fails never stops the rest of Sink (MODULES.md "Failures"): only that Panel shows the error and a
// Restart button, its tab or icon shows the failed sign, and Restart loads it again.
//   SINK_URL=http://127.0.0.1:3091 node web/test/panel-failure-browser.mjs
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const failures = [];
let checks = 0;
const check = (name, ok, what) => {
  checks += 1;
  if (!ok) {
    failures.push(`${name}: ${what}`);
    console.log(`FAIL ${name}: ${what}`);
  }
};
const b = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
try {
  const page = await b.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  page.on('pageerror', () => {});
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
  await page.request.post(base + '/api/layout/reset', { data: {} });

  // Terminal sits alone in its Tile, with no tab or icon to sign.
  for (const [panelId, show, hasTab] of [
    ['file-explorer', 'File Explorer', true],
    ['git', 'Git', true],
    ['terminal', 'Terminal', false],
  ]) {
    await page.evaluate((id) => window.sessionStorage.setItem('sink-test-fail-panel', id), panelId);
    await page.reload();
    await main.waitFor();
    await page.locator(`[aria-label="${show}"]`).first().click();
    const unavailable = page.locator(`[data-sink-panel-unavailable="${panelId}"]`).first();
    const shown = await unavailable.waitFor({ timeout: 8000 }).then(
      () => true,
      () => false,
    );
    check(panelId, shown, 'the failed Panel does not show the Unavailable state');
    check(
      panelId,
      (await unavailable.innerText().catch(() => '')).includes('Test failure'),
      'the error is not shown',
    );
    // The rest keeps working: the Chat composer and the Breadcrumb are still there.
    check(
      panelId,
      await page.locator('textarea[data-sink-composer-input="true"]').first().isVisible(),
      'the Chat composer went away',
    );
    check(
      panelId,
      (await page.locator('[aria-label="Breadcrumb"]').count()) > 0,
      'the Top Bar went away',
    );
    // The failed sign on the Panel's tab or icon.
    const signed = await page.evaluate(
      (label) =>
        [...document.querySelectorAll(`[aria-label="${label}"]`)].some(
          (el) =>
            !el.closest('[data-sink-panel-unavailable]') &&
            !!(
              el.querySelector('[role="img"][aria-label^="Failed"]') ??
              el.parentElement?.querySelector('[role="img"][aria-label^="Failed"]')
            ),
        ),
      show,
    );
    if (hasTab) check(panelId, signed, 'no failed sign on its tab or icon');
    await page.screenshot({ path: `/tmp/panel-failure-${panelId}.png` });
    await page.evaluate(() => window.sessionStorage.removeItem('sink-test-fail-panel'));
    await unavailable.getByRole('button', { name: 'Restart' }).click();
    const back = await unavailable.waitFor({ state: 'detached', timeout: 5000 }).then(
      () => true,
      () => false,
    );
    check(panelId, back, 'Restart did not load the Panel again');
  }
} finally {
  await b.close();
}
console.log(`A failing Panel stops nothing else: ${checks} checks, ${failures.length} failed`);
if (failures.length) process.exitCode = 1;
