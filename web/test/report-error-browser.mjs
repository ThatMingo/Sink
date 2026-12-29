// Failures show instead of vanishing (audit 2026-12-07, finding 19): keyboard Approve and Stop that fail on the
// server show an error toast and can be tried again; a normal start shows no error toast.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 SINK_PROJECT=/tmp/fk/projects/demo-project node web/test/report-error-browser.mjs
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/report-error-shots';
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};
const fs = await import('node:fs');
fs.mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
let projectId = null;
const toastText = () =>
  page
    .locator('.sink-toast-banner')
    .allInnerTexts()
    .then((t) => t.join(' | '))
    .catch(() => '');
const waitToast = async (re, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (re.test(await toastText())) return true;
    await page.waitForTimeout(150);
  }
  return false;
};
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
  await page.waitForTimeout(3000);
  check(
    'a normal start shows no error toast',
    !/Could not/.test(await toastText()),
    await toastText(),
  );

  const made = await (
    await page.request.post(base + '/api/projects', {
      data: { path: process.env.SINK_PROJECT ?? '/tmp/fk/projects/demo' },
    })
  ).json();
  projectId = made.project?.id;
  check('project added', Boolean(projectId), JSON.stringify(made));
  const open = async (text) => {
    const sid = (
      await (
        await page.request.post(base + '/api/sessions', {
          data: { projectId, harnessId: 'pi', text },
        })
      ).json()
    ).session?.id;
    const saved = (await (await page.request.get(base + '/api/bootstrap')).json()).layout;
    await page.request.put(base + '/api/layout', {
      data: { layout: { ...saved, activeProjectId: projectId, activeSessionId: sid } },
    });
    await page.reload();
    await main.waitFor();
    return sid;
  };

  // 1. Keyboard Approve that the server refuses: a toast says so, the request stays; the next try works.
  await open('approve please');
  const card = page.locator('.sink-approval-card').first();
  await card.waitFor({ timeout: 15_000 });
  await page.route('**/api/approvals/*/resolve', (r) =>
    r.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Test refusal' }),
    }),
  );
  await page.locator('body').click({ position: { x: 700, y: 10 } });
  await page.keyboard.press('Alt+Shift+KeyA');
  check(
    'a failed keyboard Approve shows an error',
    await waitToast(/Could not answer the request/),
    await toastText(),
  );
  await page.screenshot({ path: `${shots}/approve-failed.png` });
  check('the request is still there to answer', (await card.count()) === 1);
  await page.unroute('**/api/approvals/*/resolve');
  await page.keyboard.press('Alt+Shift+KeyA');
  await page.waitForTimeout(1200);
  check(
    'the next keyboard Approve works',
    (await page.locator('.sink-approval-card').count()) === 0,
  );

  // 2. Keyboard Stop that the server refuses: a toast says so; the next try stops the turn.
  const sid = await open('long running turn');
  await page.waitForTimeout(1500);
  await page.route('**/api/sessions/*/interrupt', (r) =>
    r.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Test refusal' }),
    }),
  );
  await page.locator('body').click({ position: { x: 700, y: 10 } });
  await page.keyboard.press('Control+Shift+Period');
  check(
    'a failed keyboard Stop shows an error',
    await waitToast(/Could not stop the agent/),
    await toastText(),
  );
  await page.screenshot({ path: `${shots}/stop-failed.png` });
  await page.unroute('**/api/sessions/*/interrupt');
  await page.keyboard.press('Control+Shift+Period');
  let stopped = false;
  for (let i = 0; i < 40 && !stopped; i += 1) {
    await page.waitForTimeout(250);
    const s = (await (await page.request.get(`${base}/api/sessions/${sid}`)).json()).session ?? {};
    stopped = !s.activeTurnId;
  }
  check('the next keyboard Stop stops the turn', stopped);
  check('no page errors', errors.length === 0, errors.join(' | '));
} finally {
  if (projectId) await page.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  await browser.close();
}
console.log(`Errors shown: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
