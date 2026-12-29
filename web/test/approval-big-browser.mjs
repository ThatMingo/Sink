// A huge approval (a Codex heredoc writing a whole file) keeps its answers in view (CHAT.md approvals):
// the body scrolls on its own and the "Session scope" line folds to 3 lines until clicked.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/approval-big-browser.mjs
// Needs a Git project folder for the fake Sink: SINK_PROJECT (default /tmp/fk/projects/demo).
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
let projectId = null;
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
  const made = await (
    await page.request.post(base + '/api/projects', {
      data: { path: process.env.SINK_PROJECT ?? '/tmp/fk/projects/demo' },
    })
  ).json();
  projectId = made.project?.id;
  check('project added', Boolean(projectId), JSON.stringify(made));
  const sid = (
    await (
      await page.request.post(base + '/api/sessions', {
        data: { projectId, harnessId: 'pi', text: 'bigask please' },
      })
    ).json()
  ).session?.id;
  const saved = (await (await page.request.get(base + '/api/bootstrap')).json()).layout;
  await page.request.put(base + '/api/layout', {
    data: { layout: { ...saved, activeProjectId: projectId, activeSessionId: sid } },
  });

  for (const [w, h] of [
    [1440, 900],
    [1000, 560],
  ]) {
    await page.setViewportSize({ width: w, height: h });
    await page.reload();
    await main.waitFor();
    const card = page.locator('.sink-approval-card').first();
    await card.waitFor({ timeout: 15_000 });
    await page.waitForTimeout(600);
    const buttons = await card.locator('button').evaluateAll((bs) =>
      bs.map((b) => {
        const r = b.getBoundingClientRect();
        return { t: b.textContent, top: r.top, bottom: r.bottom };
      }),
    );
    const answers = buttons.filter((b) => ['Approve', 'Approve for session', 'Deny'].includes(b.t));
    check(`${w}x${h}: three answers shown`, answers.length === 3, JSON.stringify(buttons));
    check(
      `${w}x${h}: answers inside the window`,
      answers.every((b) => b.top >= 0 && b.bottom <= h),
      JSON.stringify(answers),
    );
    const detail = card.locator('[data-sink-approval-detail]');
    const closedH = await detail.evaluate((el) => el.getBoundingClientRect().height);
    check(`${w}x${h}: scope line folded to 3 lines`, closedH < 13 * 1.5 * 3 + 4, String(closedH));
    await page.screenshot({ path: `/tmp/approval-big-${w}.png` });
    await detail.click();
    const openH = await detail.evaluate((el) => el.getBoundingClientRect().height);
    check(`${w}x${h}: click opens the scope line`, openH > closedH * 2, `${closedH} -> ${openH}`);
    const body = await card
      .locator('[data-sink-approval-body]')
      .evaluate((el) => ({ sh: el.scrollHeight, ch: el.clientHeight }));
    check(
      `${w}x${h}: opened body scrolls inside the card`,
      body.sh > body.ch,
      JSON.stringify(body),
    );
    const after = await card
      .getByRole('button', { name: 'Deny', exact: true })
      .evaluate((b) => b.getBoundingClientRect().bottom);
    check(`${w}x${h}: answers still inside the window when opened`, after <= h, String(after));
    await detail.click();
  }
  await page
    .locator('.sink-approval-card')
    .first()
    .getByRole('button', { name: 'Deny', exact: true })
    .click();
  await page.waitForTimeout(800);
  check('Deny answers the approval', (await page.locator('.sink-approval-card').count()) === 0);
} finally {
  if (projectId) await page.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  const saved = (await (await page.request.get(base + '/api/bootstrap')).json()).layout;
  await page.request
    .put(base + '/api/layout', { data: { layout: { ...saved, activeSessionId: null } } })
    .catch(() => {});
  await browser.close();
}
console.log(`Big approval: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
