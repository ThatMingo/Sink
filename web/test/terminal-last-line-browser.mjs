// The Terminal's last line, where the owner types, is whole at every height (owner, 2026-12-27).
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/terminal-last-line-browser.mjs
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
  executablePath: process.env.CHROME_PATH,
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(8000);
try {
  await page.request.post(base + '/api/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
  await page.request.post(base + '/api/layout/reset', { data: {} });
  const boot = await (await page.request.get(base + '/api/bootstrap')).json();
  await page.request.put(base + '/api/layout', {
    data: { layout: { ...boot.layout, activeProjectId: boot.projects[0].id } },
  });
  await page.goto(base);
  await page.locator('[aria-label="Terminal"]').first().click();
  const start = page.getByRole('button', { name: 'New shell' }).first();
  await page.waitForTimeout(1500);
  if (!(await page.locator('.xterm-screen').count())) await start.click();
  await page.locator('.xterm-screen').first().waitFor();
  await page.waitForTimeout(1000);
  await page.locator('.xterm-screen').first().click();
  await page.keyboard.type('seq 200');
  await page.keyboard.press('Enter');
  const look = () =>
    page.evaluate(() => {
      const screen = document.querySelector('.xterm-screen').getBoundingClientRect();
      const scroll = document.querySelector('.xterm').getBoundingClientRect();
      let box = document.querySelector('.xterm').parentElement;
      let bottom = Infinity;
      let right = Infinity;
      for (; box && box !== document.body; box = box.parentElement) {
        if (getComputedStyle(box).overflowY === 'visible') continue;
        bottom = Math.min(bottom, box.getBoundingClientRect().bottom);
        right = Math.min(right, box.getBoundingClientRect().right);
      }
      const line = screen.height / document.querySelector('.xterm-rows').childElementCount;
      return {
        below: bottom - screen.bottom,
        beside: right - screen.right,
        unused: scroll.bottom - screen.bottom,
        line,
      };
    });
  // The Terminal gets a third of the window's height: these are the heights of two whole lines.
  for (let height = 900; height > 750; height -= 7) {
    await page.setViewportSize({ width: 1440, height });
    await page.waitForTimeout(350);
    const at = await look();
    check(`${height} high: the last line is whole`, at.below >= 0, JSON.stringify(at));
    check(`${height} high: and no line is wasted`, at.below < at.line + 20, JSON.stringify(at));
  }
  check('nothing is cut on the right', (await look()).beside >= 0, JSON.stringify(await look()));
} finally {
  await browser.close();
}
console.log(`${checks - failed} of ${checks} checks passed`);
process.exit(failed ? 1 : 0);
