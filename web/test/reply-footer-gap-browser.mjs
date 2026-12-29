// A reply's footer sits one Reply gap (12) under the answer, with no extra paragraph margin
// (the owner's round 2: "message footer has too big of a gap"). Before: 22 from the answer's last line box.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/reply-footer-gap-browser.mjs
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
  projectId = (
    await (
      await page.request.post(base + '/api/projects', {
        data: { path: process.env.SINK_PROJECT ?? '/tmp/fk/projects/demo' },
      })
    ).json()
  ).project?.id;
  const sid = (
    await (
      await page.request.post(base + '/api/sessions', {
        data: { projectId, harnessId: 'pi', text: 'hello footer' },
      })
    ).json()
  ).session?.id;
  await page.waitForTimeout(2500);
  const saved = (await (await page.request.get(base + '/api/bootstrap')).json()).layout;
  await page.request.put(base + '/api/layout', {
    data: { layout: { ...saved, activeProjectId: projectId, activeSessionId: sid } },
  });
  await page.reload();
  await main.waitFor();
  await page.locator('button[aria-label="Copy reply as Markdown"]').first().waitFor();
  const m = await page.evaluate(() => {
    const footer = document.querySelector(
      'button[aria-label="Copy reply as Markdown"]',
    ).parentElement;
    const md = [...document.querySelectorAll('.sink-md')]
      .filter((e) => e.textContent.includes('Fake answer to: hello footer'))
      .pop();
    const last = [...md.querySelectorAll('p')].pop();
    return {
      gap: footer.getBoundingClientRect().top - md.getBoundingClientRect().bottom,
      mdToP: md.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom,
    };
  });
  check('answer has no trailing margin', Math.abs(m.mdToP) < 0.5, JSON.stringify(m));
  check('footer one Reply gap under the answer', Math.abs(m.gap - 12) < 0.5, JSON.stringify(m));
} finally {
  if (projectId) await page.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  const saved = (await (await page.request.get(base + '/api/bootstrap')).json()).layout;
  await page.request
    .put(base + '/api/layout', { data: { layout: { ...saved, activeSessionId: null } } })
    .catch(() => {});
  await browser.close();
}
console.log(`Reply footer gap: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
