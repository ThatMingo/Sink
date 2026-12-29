// The Settings window's size (SETTINGS.md "Settings window"; owner, 2026-12-27): 1280 by 900 at most, smaller on a smaller
// screen, always whole on the screen, with every page's buttons and fields inside it.
// Needs a running fake server: SINK_URL (default http://127.0.0.1:3091), CHROME_PATH.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
let checks = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  checks += 1;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${detail}`}`);
};
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
  // Scroll bars that take room, as with a mouse.
  ignoreDefaultArgs: ['--hide-scrollbars'],
});

try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  await page.goto(base);
  await page.locator('#sink-login-username').fill('admin');
  await page.locator('input[type=password]').fill('test-pass-secret-123');
  await page.locator('button[type=submit]').click();
  await page.locator('#sink-login-username').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  const sections = [
    'Harnesses',
    'Providers',
    'Models',
    'Server Stats',
    'Chat',
    'Notifications',
    'Modules',
    'Appearance',
    'Layout',
    'Keyboard',
    'General',
    'Storage',
  ];
  for (const [width, height, wide, high] of [
    [1600, 1000, 1280, 900],
    [1280, 800, 1232, 752],
    [1000, 640, 952, 592],
    [760, 500, 712, 452],
  ]) {
    await page.setViewportSize({ width, height });
    const wrong = [];
    for (const name of sections) {
      await dialog.getByRole('button', { name, exact: true }).first().click();
      await page.waitForTimeout(150);
      const seen = await dialog.evaluate((overlay) => {
        const box = overlay.firstElementChild;
        const w = box.getBoundingClientRect();
        const outside = [...box.querySelectorAll('button, input')]
          .map((el) => [el, el.getBoundingClientRect()])
          .filter(([, r]) => r.width > 0 && (r.left < w.left - 1 || r.right > w.right + 1))
          .map(([el]) => el.getAttribute('aria-label') || el.textContent);
        return { size: [w.width, w.height, w.left, w.top].map(Math.round), outside };
      });
      const right = [wide, high, (width - wide) / 2, (height - high) / 2];
      if (seen.outside.length || String(seen.size) !== String(right)) wrong.push({ name, ...seen });
    }
    check(
      `screen ${width} × ${height}: every page in a window of ${wide} × ${high}, nothing outside it`,
      wrong.length === 0,
      JSON.stringify(wrong),
    );
  }

  // In a low window both lists scroll. Both scroll bars stand near their Panel's edge, and what scrolls keeps clear of them.
  await page.setViewportSize({ width: 1280, height: 500 });
  await dialog.getByRole('button', { name: 'Models', exact: true }).first().click();
  await page.waitForTimeout(150);
  const bars = await dialog.evaluate((overlay) =>
    [...overlay.firstElementChild.children].map((panel) => {
      const list = panel.querySelector(':scope > .sink-soft-edges');
      const box = list.getBoundingClientRect();
      const bar = list.offsetWidth - list.clientWidth;
      const rows = [...list.querySelectorAll('button, input')].map((el) =>
        el.getBoundingClientRect(),
      );
      return {
        bar,
        toEdge: panel.getBoundingClientRect().right - box.right,
        toRows: Math.min(...rows.map((r) => box.right - bar - r.right)),
      };
    }),
  );
  check(
    'the scroll bars are 4 from the edge',
    bars.every((b) => b.bar > 0 && b.toEdge === 4),
    JSON.stringify(bars),
  );
  check(
    'and not against the rows',
    bars[0].toRows >= 6 && bars[1].toRows >= 16,
    JSON.stringify(bars),
  );
} finally {
  await browser.close();
}
console.log(`${checks} checks, ${failed} failed`);
if (failed) process.exitCode = 1;
