// Resizing keeps what stands in the Terminal, also over a slow connection and after a reload (owner, 2026-12-31).
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/terminal-resize-browser.mjs
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const LINES = 40;
const LATE_MS = 40; // each way, like a server far away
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
// The Terminal gets a third of the window's height: high enough to see all lines at once.
const HEIGHT = 4200;
const page = await browser.newPage({ viewport: { width: 1440, height: HEIGHT } });
page.setDefaultTimeout(8000);
await page.routeWebSocket(/.*/, (ws) => {
  const server = ws.connectToServer();
  ws.onMessage((m) => setTimeout(() => server.send(m), LATE_MS));
  server.onMessage((m) => setTimeout(() => ws.send(m), LATE_MS));
});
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
  // A prompt that needs one line when wide and two when narrow; bash redraws it at each new size.
  const type = async (text) => {
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
  };
  await type('exec bash --norc -i');
  await page.waitForTimeout(500);
  await type(`PS1='${'prompt'.padEnd(95, '-')}$ '; clear; seq -f "line %g" ${LINES}`);
  await page.waitForTimeout(700);

  const look = () =>
    page.evaluate(() => {
      const rows = [...document.querySelectorAll('.xterm-rows > *')].map((r) =>
        r.textContent.trimEnd(),
      );
      return {
        lines: rows.filter((r) => /^line \d+$/.test(r)).length,
        prompts: rows.filter((r) => r.startsWith('prompt-')).length,
        cols: rows.find((r) => r.startsWith('prompt-'))?.length,
      };
    });
  const whole = async (when) => {
    const at = await look();
    check(`${when}: every line of output is there`, at.lines === LINES, JSON.stringify(at));
    check(`${when}: the prompt stands there once`, at.prompts === 1, JSON.stringify(at));
    return at;
  };
  const drag = async (from, to, pauseEvery = 0) => {
    for (let i = 0; i <= 30; i += 1) {
      const width = Math.round(from + ((to - from) * i) / 30);
      await page.setViewportSize({ width, height: HEIGHT });
      await page.waitForTimeout(pauseEvery && i % pauseEvery === 0 ? 170 : 16);
    }
    await page.waitForTimeout(700);
  };

  const wide = await whole('before');
  for (const [name, pauseEvery] of [
    ['in one go', 0],
    ['with short stops', 3],
  ])
    for (let round = 1; round <= 2; round += 1) {
      await drag(1440, 840, pauseEvery);
      const narrow = await whole(`narrower ${name}, round ${round}`);
      check('narrow enough to break the prompt', narrow.cols < wide.cols, JSON.stringify(narrow));
      await drag(840, 1440, pauseEvery);
      const back = await whole(`wider ${name}, round ${round}`);
      check('the prompt is on one line again', back.cols === wide.cols, JSON.stringify(back));
    }

  await page.reload();
  await page.waitForTimeout(2500);
  if (!(await page.locator('.xterm-screen').count()))
    await page.locator('[aria-label="Terminal"]').first().click();
  await page.waitForTimeout(1500);
  await whole('after a reload');
  await page.locator('.xterm-screen').first().click();
  await type('echo still-$((40+2))');
  await page.waitForTimeout(500);
  check(
    'and it still takes typing',
    (await page.locator('.xterm-rows').innerText()).includes('still-42'),
  );

  // A narrower window shows the same shell: this one draws at that size too, until someone goes on here.
  await type('clear');
  const other = await browser.newPage({
    viewport: { width: 840, height: HEIGHT },
    storageState: await page.context().storageState(),
  });
  await other.goto(base);
  await other.locator('.xterm-screen').first().waitFor();
  await page.waitForTimeout(1500);
  const shared = await look();
  check('two windows: the shell’s size in both', shared.cols < wide.cols, JSON.stringify(shared));
  await page
    .locator('#root, body')
    .first()
    .evaluate(() => document.activeElement?.blur());
  await page.locator('.xterm-screen').first().click();
  await page.waitForTimeout(1000);
  const taken = await look();
  check('… and typing here brings its own back', taken.cols === wide.cols, JSON.stringify(taken));
  check('… with one prompt', taken.prompts === 1, JSON.stringify(taken));
} finally {
  await browser.close();
}
console.log(`${checks - failed} of ${checks} checks passed`);
process.exit(failed ? 1 : 0);
