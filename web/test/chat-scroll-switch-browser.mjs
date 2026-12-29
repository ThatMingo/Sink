// Switching sessions keeps each Chat where you left it (the owner's bug: at the bottom of a Codex session, go to a
// Claude session and back, and the Codex transcript sat in the middle of an earlier reply).
// Checks: at the bottom stays at the bottom, a spot in the middle comes back to the same spot, a reply that arrives
// while you are away still shows when you were at the bottom, several cycles in a row, and a reload lands at the bottom.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/chat-scroll-switch-browser.mjs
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
  } else if (process.env.VERBOSE) console.log(`ok   ${name} ${info}`);
};
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const shots = process.env.SHOTS_DIR;
let projectId = null;

// One "word" per paragraph so the fake streams it at once: a reply many screens tall.
const tall = (tag, n) =>
  Array.from({ length: n }, (_, i) => `${tag}_paragraph_${i + 1}_of_${n}`).join('\n\n');
const waitIdle = async (sid) => {
  for (let i = 0; i < 60; i += 1) {
    const res = await (await page.request.get(`${base}/api/sessions/${sid}`)).json();
    const last = res.turns?.at(-1);
    if (last?.completedAt) return;
    await page.waitForTimeout(250);
  }
};
const scroller = () =>
  page.evaluate(() => {
    const md = document.querySelector('[data-turn-id]');
    let el = md?.parentElement;
    while (el && getComputedStyle(el).overflowY !== 'auto') el = el.parentElement;
    el?.setAttribute('data-test-chat-scroll', '');
    return !!el;
  });
const metrics = () =>
  page.evaluate(() => {
    const el = document.querySelector('[data-test-chat-scroll]');
    const top = el.getBoundingClientRect().top;
    const rows = [...el.querySelectorAll('[data-turn-id]')];
    const anchor = rows.find((r) => r.getBoundingClientRect().bottom > top);
    return {
      top: el.scrollTop,
      dist: el.scrollHeight - el.scrollTop - el.clientHeight,
      height: el.scrollHeight,
      anchorId: anchor?.dataset.turnId,
      anchorOffset: anchor ? anchor.getBoundingClientRect().top - top : null,
    };
  });
const openSession = async (title) => {
  await page
    .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: title })
    .first()
    .click();
  await page.waitForTimeout(1500); // transcript reload and drawing settle
  await scroller();
};
const scrollTo = async (fraction) => {
  await page.evaluate((f) => {
    const el = document.querySelector('[data-test-chat-scroll]');
    el.scrollTop = f === 1 ? el.scrollHeight : Math.round((el.scrollHeight - el.clientHeight) * f);
  }, fraction);
  await page.waitForTimeout(300);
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
  projectId = (
    await (
      await page.request.post(base + '/api/projects', {
        data: { path: process.env.SINK_PROJECT ?? '/tmp/fk/projects/demo' },
      })
    ).json()
  ).project?.id;
  const a = (
    await (
      await page.request.post(base + '/api/sessions', {
        data: { projectId, harnessId: 'codex', text: `scrolltestA\n\n${tall('first', 120)}` },
      })
    ).json()
  ).session?.id;
  await waitIdle(a);
  for (const tag of ['second', 'third']) {
    await page.request.post(`${base}/api/sessions/${a}/turns`, { data: { text: tall(tag, 60) } });
    await waitIdle(a);
  }
  const b = (
    await (
      await page.request.post(base + '/api/sessions', {
        data: { projectId, harnessId: 'claude', text: 'scrolltestB short' },
      })
    ).json()
  ).session?.id;
  await waitIdle(b);
  // A medium session: shorter than A, taller than the screen (the owner's case: the jump landed mid-reply, not at the top).
  const c = (
    await (
      await page.request.post(base + '/api/sessions', {
        data: { projectId, harnessId: 'claude', text: `scrolltestC\n\n${tall('medium', 50)}` },
      })
    ).json()
  ).session?.id;
  await waitIdle(c);
  if (process.env.SLOW_MS) {
    // Like a far-away server: every request takes this long, so the transcript reload lands after the switch.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: Number(process.env.SLOW_MS),
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
  }
  const saved = (await (await page.request.get(base + '/api/bootstrap')).json()).layout;
  await page.request.put(base + '/api/layout', {
    data: {
      layout: {
        ...saved,
        activeProjectId: projectId,
        activeSessionId: a,
        expandedProjectIds: [...new Set([...(saved.expandedProjectIds ?? []), projectId])],
      },
    },
  });
  await page.reload();
  await main.waitFor();
  await page.locator('[data-turn-id]').first().waitFor();
  await page.waitForTimeout(1500);
  await scroller();

  const first = await metrics();
  check('opens at the bottom', first.dist <= 56, JSON.stringify(first));
  check('transcript is many screens tall', first.height > 5000, JSON.stringify(first));

  // 1. At the bottom, away and back, five times.
  for (let i = 1; i <= 5; i += 1) {
    await scrollTo(1);
    await openSession(i % 2 ? 'scrolltestB' : 'scrolltestC');
    await openSession('scrolltestA');
    const m = await metrics();
    check(`bottom kept after switch ${i}`, m.dist <= 56, JSON.stringify(m));
    if (shots && i === 1) await page.screenshot({ path: `${shots}/1-back-at-bottom.png` });
  }

  // 2. A spot in the middle comes back to the same spot.
  for (const f of [0.35, 0.6, 0.1, 0.8]) {
    await scrollTo(f);
    const before = await metrics();
    await openSession(f > 0.5 ? 'scrolltestC' : 'scrolltestB');
    await openSession('scrolltestA');
    const after = await metrics();
    check(
      `middle spot ${f} kept`,
      after.anchorId === before.anchorId &&
        Math.abs(after.anchorOffset - before.anchorOffset) <= 4 &&
        Math.abs(after.top - before.top) <= 4,
      JSON.stringify({ before, after }),
    );
    if (shots && f === 0.35) await page.screenshot({ path: `${shots}/2-back-at-middle.png` });
  }

  // 2b. The other session keeps its own spot too.
  await openSession('scrolltestC');
  await scrollTo(0.4);
  const cBefore = await metrics();
  await openSession('scrolltestA');
  await openSession('scrolltestC');
  {
    const cAfter = await metrics();
    check(
      'second session keeps its own middle spot',
      cAfter.anchorId === cBefore.anchorId &&
        Math.abs(cAfter.anchorOffset - cBefore.anchorOffset) <= 4,
      JSON.stringify({ cBefore, cAfter }),
    );
  }

  // 3. At the bottom, a new reply arrives while away: coming back shows it.
  await openSession('scrolltestA');
  await scrollTo(1);
  await openSession('scrolltestB');
  await page.request.post(`${base}/api/sessions/${a}/turns`, {
    data: { text: tall('fourth', 40) },
  });
  await waitIdle(a);
  await openSession('scrolltestA');
  {
    const m = await metrics();
    const lastVisible = await page.evaluate(() => {
      const el = document.querySelector('[data-test-chat-scroll]');
      // The last match is the reply; the user's own message shows the same text, in paragraphs too.
      const hit = [...el.querySelectorAll('p')].findLast((p) =>
        p.textContent.includes('fourth_paragraph_40_of_40'),
      );
      if (!hit) return false;
      const r = hit.getBoundingClientRect();
      const s = el.getBoundingClientRect();
      return r.top >= s.top && r.bottom <= s.bottom;
    });
    check(
      'new reply shown at the bottom after coming back',
      m.dist <= 56 && lastVisible,
      JSON.stringify({ m, lastVisible }),
    );
  }

  // 4. Middle spot, then fast back and forth (no settle time in between).
  await scrollTo(0.5);
  const mid = await metrics();
  for (let i = 0; i < 4; i += 1) {
    await page
      .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: 'scrolltestB' })
      .first()
      .click();
    await page.waitForTimeout(120);
    await page
      .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: 'scrolltestA' })
      .first()
      .click();
    await page.waitForTimeout(120);
  }
  await page.waitForTimeout(1500);
  await scroller();
  {
    const m = await metrics();
    check(
      'middle spot kept after fast switching',
      m.anchorId === mid.anchorId && Math.abs(m.anchorOffset - mid.anchorOffset) <= 4,
      JSON.stringify({ mid, m }),
    );
  }

  // 5. Reload while at the bottom lands at the bottom.
  await scrollTo(1);
  await page.reload();
  await main.waitFor();
  await page.locator('[data-turn-id]').first().waitFor();
  await page.waitForTimeout(1500);
  await scroller();
  {
    const m = await metrics();
    check('bottom after reload', m.dist <= 56, JSON.stringify(m));
    await openSession('scrolltestB');
    await openSession('scrolltestA');
    const m2 = await metrics();
    check('bottom after reload and a switch', m2.dist <= 56, JSON.stringify(m2));
  }
} finally {
  if (projectId) await page.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  const saved = (await (await page.request.get(base + '/api/bootstrap')).json()).layout;
  await page.request
    .put(base + '/api/layout', { data: { layout: { ...saved, activeSessionId: null } } })
    .catch(() => {});
  await browser.close();
}
console.log(`Chat scroll on session switch: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
