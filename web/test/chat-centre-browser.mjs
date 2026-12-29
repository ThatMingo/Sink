// The transcript and the Composer sit centred on one line (owner, 2026-12-08: "transcript is shifted to the
// left"). Cause: a mouse-style scrollbar takes room on the transcript's right only, so the transcript's
// centre moved left by half the scrollbar. Also: the text fade above the Composer leaves the scrollbar sharp
// (owner, 2026-12-08: the scrollbar faded near the bottom). Scrollbars are shown here (Playwright hides them by default).
// Run against a fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/chat-centre-browser.mjs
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
const launch = {
  ignoreDefaultArgs: ['--hide-scrollbars'],
  ...(process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {}),
};
const browser = await chromium.launch(launch);
const page = await browser.newPage({ viewport: { width: 1440, height: 700 } });
let projectId = null;
const signIn = async (p) => {
  await p.goto(base);
  const login = p.locator('#sink-login-username');
  const main = p.locator('[data-sink-main-area], .sink-phone-shell, [class*="sink-phone"]');
  await login.or(main).first().waitFor();
  if (await login.isVisible()) {
    await login.fill('admin');
    await p
      .locator('input[type=password]')
      .fill(process.env.SINK_PASSWORD ?? 'test-pass-secret-123');
    await p.locator('button[type=submit]').click();
  }
};
try {
  await signIn(page);
  const main = page.locator('[data-sink-main-area]');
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
  // Enough text that the transcript scrolls, so its scrollbar shows.
  for (let i = 0; i < 4; i++) {
    await ta.fill(`centre check ${i} ` + 'word '.repeat(60));
    await ta.press('Enter');
    await page
      .locator('textarea[data-sink-composer-input="true"][placeholder^="Message"]')
      .first()
      .waitFor({ timeout: 20000 });
  }
  const measure = () =>
    page.evaluate(() => {
      const t = document.querySelector('textarea[data-sink-composer-input="true"]');
      let c = t;
      while (c && !(c.style?.maxWidth ?? '').includes('width-transcript')) c = c.parentElement;
      const s = [...document.querySelectorAll('div')].find(
        (d) =>
          d.style.overflowY === 'auto' &&
          (d.firstElementChild?.style.maxWidth ?? '').includes('width-transcript'),
      );
      const tr = s.firstElementChild.getBoundingClientRect();
      const cr = c.getBoundingClientRect();
      const mask = getComputedStyle(s).maskSize;
      return {
        mask,
        bar: s.offsetWidth - s.clientWidth,
        scrolls: s.scrollHeight > s.clientHeight,
        t: (tr.left + tr.right) / 2,
        c: (cr.left + cr.right) / 2,
        tw: tr.width,
        cw: cr.width,
      };
    });
  for (const w of [1920, 1440, 1100, 800]) {
    await page.setViewportSize({ width: w, height: 700 });
    await page.waitForTimeout(400);
    const m = await measure();
    check(`transcript scrolls with a scrollbar at ${w}`, m.scrolls && m.bar > 0, JSON.stringify(m));
    check(`same centre at ${w}`, Math.abs(m.t - m.c) < 1, JSON.stringify(m));
    check(
      `fade leaves the scrollbar alone at ${w}`,
      m.mask.startsWith(`${m.bar / 2}px 100%`),
      JSON.stringify(m),
    );
    if (w >= 1440) check(`same width at ${w}`, Math.abs(m.tw - m.cw) < 1, JSON.stringify(m));
    await page.screenshot({ path: `/tmp/chat-centre-${w}.png` });
  }
} finally {
  if (projectId) await page.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  await browser.close();
}
console.log(`Chat centre: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
