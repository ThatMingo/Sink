// Auto-scroll and the person's own scrolling (owner's bug, 2026-12-08): small scrolls up while the agent streams
// (a trackpad) used to be pulled back down by every new word. Scrolling up yourself now stops following at once;
// it starts again at the very bottom or with Jump to latest. Desktop (wheel) and phone (touch).
// Run against a fresh fake Sink with slow words: SINK_FAKE_WORD_MS=150 node --import tsx server/test/fake-server.ts /tmp/fk 3091
// then SINK_URL=http://127.0.0.1:3091 node web/test/chat-follow-browser.mjs (needs the fake message "resumes").
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  } else if (process.env.VERBOSE) console.log(`ok   ${name} ${info}`);
};
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);
const login = (ctx) =>
  ctx.request.post(base + '/api/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
const scroller = (page) =>
  page.evaluate(() => {
    // The transcript's own scrolling box: the innermost scrolling box around the turns.
    const sc = [...document.querySelectorAll('div')]
      .filter((d) => getComputedStyle(d).overflowY === 'auto' && d.querySelector('[data-turn-id]'))
      .at(-1);
    return sc
      ? {
          top: Math.round(sc.scrollTop),
          dist: Math.round(sc.scrollHeight - sc.scrollTop - sc.clientHeight),
          h: sc.scrollHeight,
        }
      : null;
  });
const jumpShown = (page) =>
  page
    .getByRole('button', { name: /Jump to latest/ })
    .first()
    .isVisible()
    .catch(() => false);
const sample = async (page, ms) => {
  const out = [];
  const until = Date.now() + ms;
  while (Date.now() < until) {
    out.push(await scroller(page));
    await page.waitForTimeout(50);
  }
  return out;
};

async function setup(ctx, phone) {
  await login(ctx);
  const projects = await (await ctx.request.get(base + '/api/projects')).json();
  const projectId = (projects.projects ?? projects).find((p) => p.name === 'demo-project')?.id;
  const title = `resumes follow ${phone ? 'p' : 'd'}${Date.now() % 100000}`;
  const page = await ctx.newPage();
  await page.goto(base);
  await page.waitForTimeout(1500);
  const sessionId = (
    await (
      await ctx.request.post(base + '/api/sessions', {
        data: { projectId, harnessId: 'claude', text: title },
      })
    ).json()
  ).session?.id;
  await page.waitForTimeout(400);
  if (phone) {
    const row = page.locator('.sink-phone-tree-session').getByText(title, { exact: true });
    if (!(await row.count()))
      await page.getByRole('button', { name: 'demo-project', exact: true }).first().click();
    await page.waitForTimeout(500);
    await row.first().click();
  } else {
    const row = page
      .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: title })
      .first();
    if (!(await row.isVisible()))
      await page
        .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: /demo-project/ })
        .first()
        .click();
    await row.click();
  }
  // The first turn, its restart, and enough text to scroll.
  for (let i = 0; i < 100; i++) {
    const s = await (await ctx.request.get(`${base}/api/sessions/${sessionId}`)).json();
    if (
      s.turns?.at(-1)?.workItems?.some((w) => w.type === 'prose' && w.replyEndedAt) &&
      s.turns.at(-1).completedAt
    )
      break;
    await page.waitForTimeout(150);
  }
  // Two short replies more, so the chat is taller than its place.
  for (const text of ['fill one', 'fill two']) {
    await page.locator('textarea').first().fill(text);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(2500);
  }
  return page;
}

async function send(page, text) {
  await page.locator('textarea').first().fill(text);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(900); // the reply starts streaming
}

try {
  // Desktop: a trackpad's small wheel steps up.
  const ctx = await browser.newContext({
    viewport: { width: 900, height: 620 },
    colorScheme: 'dark',
  });
  const page = await setup(ctx, false);
  await send(page, 'resumes again');
  let s = await sample(page, 400);
  check(
    'desktop: follows the stream at the bottom',
    s.every((x) => x.dist <= 2),
    JSON.stringify(s.map((x) => x.dist)),
  );
  await page.mouse.move(700, 300);
  const before = (await scroller(page)).top;
  for (let i = 0; i < 4; i++) {
    await page.mouse.wheel(0, -25);
    await page.waitForTimeout(60);
  }
  const after = (await scroller(page)).top;
  check(
    'desktop: four small scrolls up move the chat up',
    before - after >= 90,
    `${before} -> ${after}`,
  );
  s = await sample(page, 1500);
  check(
    'desktop: the chat stays where the person put it while text streams in',
    s.every((x) => Math.abs(x.top - after) <= 1),
    JSON.stringify(s.map((x) => x.top)),
  );
  check(
    'desktop: the content kept growing meanwhile',
    s.at(-1).h > s[0].h,
    `${s[0].h} -> ${s.at(-1).h}`,
  );
  check('desktop: Jump to latest shows', await jumpShown(page));
  for (let i = 0; i < 10; i++) {
    await page.mouse.wheel(0, 200);
    await page.waitForTimeout(40);
  }
  s = await sample(page, 500);
  check(
    'desktop: back at the very bottom it follows again',
    s.every((x) => x.dist <= 2),
    JSON.stringify(s.map((x) => x.dist)),
  );
  // One wheel notch of a mouse, then Jump to latest.
  await page.waitForTimeout(6000);
  await send(page, 'resumes once more');
  await page.mouse.wheel(0, -100);
  await page.waitForTimeout(300);
  const notch = (await scroller(page)).top;
  s = await sample(page, 400);
  check(
    'desktop: a mouse wheel notch up holds too',
    s.every((x) => Math.abs(x.top - notch) <= 1),
    JSON.stringify(s.map((x) => x.top)),
  );
  await page
    .getByRole('button', { name: /Jump to latest/ })
    .first()
    .click();
  await page.waitForTimeout(700);
  s = await sample(page, 500);
  check(
    'desktop: Jump to latest follows again',
    s.every((x) => x.dist <= 2),
    JSON.stringify(s.map((x) => x.dist)),
  );
  await ctx.close();

  // Phone: a finger drags the chat down a little (scrolls up).
  const phoneCtx = await browser.newContext({ ...devices['iPhone 15'], colorScheme: 'light' });
  const pp = await setup(phoneCtx, true);
  await send(pp, 'resumes again');
  s = await sample(pp, 300);
  check(
    'phone: follows the stream at the bottom',
    s.every((x) => x.dist <= 2),
    JSON.stringify(s.map((x) => x.dist)),
  );
  const pBefore = (await scroller(pp)).top;
  // A finger moving down the screen in small steps, as touch events plus the scrolling they cause. Headless Chrome
  // doesn't scroll from synthetic touches, so the scroll part is done by the test; a real phone does both.
  await pp.evaluate(async () => {
    const sc = [...document.querySelectorAll('div')]
      .filter((d) => getComputedStyle(d).overflowY === 'auto' && d.querySelector('[data-turn-id]'))
      .at(-1);
    const touch = (y) => new Touch({ identifier: 1, target: sc, clientX: 200, clientY: y });
    sc.dispatchEvent(new TouchEvent('touchstart', { touches: [touch(300)], bubbles: true }));
    for (let i = 1; i <= 8; i++) {
      sc.dispatchEvent(
        new TouchEvent('touchmove', { touches: [touch(300 + i * 5)], bubbles: true }),
      );
      sc.scrollTop -= 5;
      await new Promise((r) => requestAnimationFrame(r));
    }
    sc.dispatchEvent(new TouchEvent('touchend', { touches: [], bubbles: true }));
  });
  await pp.waitForTimeout(100);
  const pAfter = (await scroller(pp)).top;
  check('phone: a short drag moves the chat up', pBefore - pAfter >= 30, `${pBefore} -> ${pAfter}`);
  s = await sample(pp, 1500);
  check(
    'phone: the chat stays where the finger left it while text streams in',
    s.every((x) => Math.abs(x.top - pAfter) <= 1),
    JSON.stringify(s.map((x) => x.top)),
  );
  await phoneCtx.close();
} finally {
  await browser.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
