// Subagent work in the Chat (owner, 2026-12-07): a subagent's row folds everything the subagent did,
// closed by default; its work sits on its own card in the order it happened, without a name tag on
// every row and its short thoughts as one line of their own text; its prompt still opens from the card.
// Run against an isolated fake Sink: SINK_FAKE_SUBAGENT_STEP_MS=1200 node --import tsx server/test/fake-server.ts /tmp/fk 3091
// then SINK_URL=http://127.0.0.1:3091 node web/test/subagent-fold-browser.mjs
// SINK_PROJECT: a Git folder for the fake Sink to open (default /tmp/fk/projects/demo). SHOTS: a folder for screenshots.
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS;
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
const title = `delegate ${Date.now() % 100000}`;

const login = async (ctx) =>
  ctx.request.post(base + '/api/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
const openSession = async (page, phone) => {
  await page.goto(base);
  await page.waitForTimeout(2000);
  if (phone) {
    const row = page.locator('.sink-phone-tree-session').getByText(title, { exact: true });
    if (!(await row.count()))
      await page
        .getByRole('button', { name: /^Expand demo$/ })
        .first()
        .click();
    await row.first().click();
  } else {
    const row = page
      .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: title })
      .first();
    if (!(await row.isVisible()))
      await page
        .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: /^D?\s*demo$/ })
        .first()
        .click();
    await row.click();
  }
  await page.waitForTimeout(1200);
};
const openWork = async (page) => {
  if (await page.locator('[data-subagent-fold]').count()) return;
  await page
    .locator('button', { hasText: /subagent/ })
    .filter({ hasText: /·/ })
    .first()
    .click();
  await page.waitForTimeout(300);
};
const inspect = (page) =>
  page.evaluate(() => {
    const fold = document.querySelector('[data-subagent-fold]');
    const group = document.querySelector('[data-subagent-group]');
    const rowText = fold?.querySelector('button')?.textContent ?? '';
    const order = group
      ? [
          ...group.querySelectorAll(
            '[data-step-id], [data-subagent-text], [data-subagent-thought], p, span',
          ),
        ]
          .map(
            (el) =>
              el.getAttribute('data-step-id') ??
              el.getAttribute('data-subagent-text') ??
              el.getAttribute('data-subagent-thought') ??
              (el.textContent?.startsWith('Thought for')
                ? 'thought'
                : el.textContent?.includes('lobby screen connects')
                  ? 'prose'
                  : null),
          )
          .filter(Boolean)
      : [];
    const tagsInGroup = group
      ? [...group.querySelectorAll('span')].filter(
          (s) => s.textContent === 'general-purpose' && s.children.length === 0,
        ).length
      : 0;
    return {
      state: fold?.getAttribute('data-subagent-fold'),
      rowText,
      hasGroup: Boolean(group),
      order: [...new Set(order)],
      thoughts: group
        ? [...group.querySelectorAll('span')].filter((s) =>
            /^Thought for/.test(s.textContent ?? ''),
          ).length
        : 0,
      tagsInGroup,
      live: document.querySelector('[data-subagent-live]')?.textContent ?? null,
      groupBg: group ? getComputedStyle(group).backgroundColor : null,
    };
  });

try {
  // Live: while the subagent works, its folded row says what it is doing.
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: 'dark',
  });
  await login(ctx);
  const page = await ctx.newPage();
  const projectId = (
    await (
      await ctx.request.post(base + '/api/projects', {
        data: { path: process.env.SINK_PROJECT ?? '/tmp/fk/projects/demo' },
      })
    ).json()
  ).project?.id;
  const sessionId = (
    await (
      await ctx.request.post(base + '/api/sessions', {
        data: { projectId, harnessId: 'claude', text: title },
      })
    ).json()
  ).session?.id;
  await openSession(page, false);
  let sawLive = null;
  for (let i = 0; i < 40 && !sawLive; i += 1) {
    await openWork(page).catch(() => {});
    const m = await inspect(page);
    if (m.live) {
      sawLive = m;
      if (shots) await page.screenshot({ path: `${shots}/0-live-folded.png` });
    }
    await page.waitForTimeout(150);
  }
  check(
    'while it works, the folded subagent row says what it does',
    /game\/ui\//.test(sawLive?.live ?? ''),
    JSON.stringify(sawLive),
  );
  check(
    'while it works, the subagent is folded',
    sawLive?.state === 'closed' && !sawLive?.hasGroup,
    JSON.stringify(sawLive),
  );
  for (let i = 0; i < 80; i += 1) {
    const s = await (await ctx.request.get(`${base}/api/sessions/${sessionId}`)).json();
    if (s.turns?.at(-1)?.completedAt) break;
    await page.waitForTimeout(250);
  }
  await page.waitForTimeout(800);

  for (let cycle = 0; cycle < 2; cycle += 1) {
    const tag = cycle === 0 ? 'after the turn' : 'after reload';
    if (cycle === 1) await openSession(page, false);
    await openWork(page);
    let m = await inspect(page);
    check(
      `${tag}: subagent is folded by default`,
      m.state === 'closed' && !m.hasGroup,
      JSON.stringify(m),
    );
    check(`${tag}: folded row counts the subagent's steps`, /· 3 steps/.test(m.rowText), m.rowText);
    check(
      `${tag}: folded row shows how long the subagent worked, not the 0.1s launch`,
      !/· 0\.\ds/.test(m.rowText),
      m.rowText,
    );
    check(`${tag}: no live line once done`, m.live === null, String(m.live));
    if (shots && cycle === 0) await page.screenshot({ path: `${shots}/1-folded.png` });

    await page
      .locator('[data-subagent-fold] > button, [data-subagent-fold] > div > button')
      .first()
      .click();
    await page.waitForTimeout(300);
    m = await inspect(page);
    check(
      `${tag}: one click opens the subagent's work`,
      m.state === 'open' && m.hasGroup,
      JSON.stringify(m),
    );
    check(
      `${tag}: work sits on its own card`,
      m.groupBg && m.groupBg !== 'rgba(0, 0, 0, 0)',
      String(m.groupBg),
    );
    check(
      `${tag}: short thoughts are one line of their own text, not "Thought for <1s"`,
      m.thoughts === 0,
      JSON.stringify(m),
    );
    check(
      `${tag}: no name tag on every row inside the card`,
      m.tagsInGroup === 0,
      JSON.stringify(m),
    );
    const want = [
      'Prompt',
      'sub-think-0',
      'sub-read-0',
      'sub-think-1',
      'sub-read-1',
      'sub-think-2',
      'sub-read-2',
      'sub-think-real',
      'prose',
      'Report',
    ];
    check(
      `${tag}: work shows in the order it happened`,
      JSON.stringify(m.order) === JSON.stringify(want),
      JSON.stringify(m.order),
    );
    const t = await page.evaluate(() => {
      const el = document.querySelector('[data-subagent-thought="sub-think-1"]');
      const span = el?.querySelectorAll('span')[1];
      return {
        text: el?.textContent ?? '',
        h: el?.getBoundingClientRect().height ?? 0,
        clipped: span ? span.scrollWidth > span.clientWidth : null,
      };
    });
    check(
      `${tag}: a thought shows its own words on one line`,
      /next I'll read upgrade_draft_ui\.gd/.test(t.text) && t.h <= 26,
      JSON.stringify(t),
    );
    await page.locator('[data-subagent-thought="sub-think-1"]').click();
    await page.waitForTimeout(150);
    const t2 = await page.evaluate(
      () =>
        document.querySelector('[data-subagent-thought="sub-think-1"]')?.getBoundingClientRect()
          .height ?? 0,
    );
    check(
      `${tag}: one click shows the whole thought`,
      t2 > 26 || !t.clipped,
      `${t2} ${JSON.stringify(t)}`,
    );
    const promptBefore = await page.getByText('Report every signal they connect').count();
    await page.locator('[data-subagent-text="Prompt"] button').click();
    await page.waitForTimeout(200);
    check(
      `${tag}: the prompt is closed, then opens`,
      promptBefore === 0 &&
        (await page.getByText('Report every signal they connect').count()) === 1,
    );
    if (shots && cycle === 0) await page.screenshot({ path: `${shots}/2-open-with-prompt.png` });
    // A row inside the card still opens on its own.
    await page.locator('[data-step-id="sub-read-1"] button').first().click();
    await page.waitForTimeout(200);
    check(
      `${tag}: a step inside the card opens`,
      (await page.getByText('# upgrade_draft_ui.gd').count()) === 1,
    );
    await page
      .locator('[data-subagent-fold] > button, [data-subagent-fold] > div > button')
      .first()
      .click();
    await page.waitForTimeout(200);
    m = await inspect(page);
    check(
      `${tag}: one more click folds it again`,
      m.state === 'closed' && !m.hasGroup,
      JSON.stringify(m),
    );
  }
  await ctx.close();

  // Phone and light: the same shared Chat code.
  for (const [name, opts] of [
    ['phone', { ...devices['iPhone 15'], colorScheme: 'dark' }],
    ['desktop light', { viewport: { width: 1440, height: 900 }, colorScheme: 'light' }],
  ]) {
    const c = await browser.newContext(opts);
    await login(c);
    const p = await c.newPage();
    await openSession(p, name === 'phone');
    await openWork(p);
    let m = await inspect(p);
    check(`${name}: subagent folded by default`, m.state === 'closed', JSON.stringify(m));
    await p.locator('[data-subagent-fold] button').first().click();
    await p.waitForTimeout(300);
    m = await inspect(p);
    check(
      `${name}: opens with its work in order`,
      m.hasGroup &&
        m.thoughts === 0 &&
        m.order.includes('sub-think-2') &&
        m.order.includes('sub-read-2'),
      JSON.stringify(m),
    );
    if (shots) {
      await p.locator('[data-subagent-fold]').scrollIntoViewIfNeeded();
      await p.screenshot({ path: `${shots}/3-${name.replace(' ', '-')}.png` });
    }
    await c.close();
  }
} catch (err) {
  failed += 1;
  console.log('FAIL crashed', err?.stack ?? err);
} finally {
  await browser.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
