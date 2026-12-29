// The Composer's height follows its text only (CHAT.md "The composer grows upward with its text ... then
// scrolls"). Owner round 2: it "randomly changed height". Cause: the height was measured only when the text
// changed, so a measure taken while its place was squeezed (the placeholder wrapping letter by letter) stuck.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/composer-height-browser.mjs
// SINK_PROJECT: a folder for the fake Sink to open (default /tmp/fk/projects/demo).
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
  const saved = (await (await page.request.get(base + '/api/bootstrap')).json()).layout;
  await page.request.put(base + '/api/layout', {
    data: { layout: { ...saved, activeProjectId: projectId, activeSessionId: null } },
  });
  await page.reload();
  await main.waitFor();
  await page.waitForTimeout(1000);
  const ta = page.locator('textarea[data-sink-composer-input="true"]').first();
  const height = () => ta.evaluate((e) => e.offsetHeight);
  const setText = (text) =>
    ta.evaluate((e, text) => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(e, text);
      e.dispatchEvent(new Event('input', { bubbles: true }));
    }, text);
  const empty = await height();
  check('empty box is one line', empty === 26, String(empty));

  // Send sits in the box's corner: its radius plus the gap is the box's corner (owner, 2026-12-28).
  const fit = await ta.evaluate((e) => {
    const box = e.parentElement;
    const b = box.getBoundingClientRect();
    const s = box.querySelector('button[data-round] .sink-icon-btn-disc').getBoundingClientRect();
    return {
      size: [s.width, s.height],
      right: b.right - s.right,
      bottom: b.bottom - s.bottom,
      corner: parseFloat(getComputedStyle(box).borderBottomRightRadius),
    };
  });
  check('Send is 32 wide and tall', String(fit.size) === '32,32', JSON.stringify(fit));
  check(
    "Send follows the box's corner",
    fit.right === fit.bottom && fit.size[0] / 2 + fit.right === fit.corner,
    JSON.stringify(fit),
  );

  // Text changes while the Composer's place is squeezed, then the place gets its width back.
  await ta.evaluate((e) => {
    const box = e.closest('[data-sink-composer-dock]') ?? e.parentElement.parentElement;
    box.style.width = '60px';
    box.dataset.squeezed = '1';
  });
  await setText('x');
  await page.waitForTimeout(100);
  await setText('');
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    document.querySelector('[data-squeezed]').style.width = '';
  });
  await page.waitForTimeout(400);
  check(
    'back to one line once its width is back',
    (await height()) === empty,
    String(await height()),
  );

  await ta.fill('one\ntwo\nthree\nfour');
  await page.waitForTimeout(200);
  const four = await height();
  check('grows with its text', four > empty * 3, String(four));
  await ta.fill(Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n'));
  await page.waitForTimeout(200);
  check('stops at 200 and scrolls', (await height()) === 200, String(await height()));
  await ta.fill('');
  await page.waitForTimeout(200);
  check('shrinks back when cleared', (await height()) === empty, String(await height()));

  // Window resizes alone never change an empty box.
  for (const w of [1000, 1920, 1440]) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.waitForTimeout(300);
    check(`empty box stays one line at ${w}`, (await height()) === empty);
  }
  await page.screenshot({ path: '/tmp/composer-height.png' });
} finally {
  if (projectId) await page.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  await browser.close();
}
console.log(`Composer height: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
