// Chat edges (the owner's bug: the line nearest the Composer was cut at a hard line, e.g. "5." in a list).
// Checks, on desktop and an iPhone 15 size, Light and Dark:
// - the transcript reaches behind the Composer and fades out, fully gone by the Composer's top edge;
// - at the bottom, the last message ends above the fade, so nothing is faded;
// - desktop: the text goes up to the Chat's top edge, behind Find and the Tile's x, which stay on top, readable and
//   clickable, also in a narrow Chat, and the first message starts below them (owner, 2026-12-28);
// - desktop: text fades at the top only once scrolled; phone: no top fade (its title bar handles that edge).
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/chat-edge-fade-browser.mjs
// SINK_PROJECT: a Git folder for the fake Sink to open (default /tmp/fk/projects/demo).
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
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
// Short one-"word" paragraphs stream at once. (Avoid the word "long": the fake then runs until stopped.)
const text =
  'edgefade\n\n' + Array.from({ length: 80 }, (_, i) => `${i + 1}_edge_paragraph`).join('\n\n');
let sessionId = null;

const measure = (page) =>
  page.evaluate(() => {
    const row = document.querySelector('[data-turn-id]');
    let el = row?.parentElement;
    while (el && getComputedStyle(el).overflowY !== 'auto') el = el.parentElement;
    const composerTop = [...document.querySelectorAll('[aria-label="Chat"] textarea')]
      .map((t) => {
        let p = t;
        while (p && getComputedStyle(p).borderTopLeftRadius === '0px') p = p.parentElement;
        return p;
      })[0]
      ?.getBoundingClientRect().top;
    const r = el.getBoundingClientRect();
    const kids = el.querySelectorAll('[data-turn-id]');
    const last = kids[kids.length - 1]?.getBoundingClientRect().bottom;
    return {
      mask: getComputedStyle(el).maskImage || getComputedStyle(el).webkitMaskImage,
      top: r.top,
      bottom: r.bottom,
      composerTop,
      last,
      scrollTop: el.scrollTop,
    };
  });
/** Desktop: the Chat's top edge, and the two buttons that lie over the text. */
const topEdge = (page) =>
  page.evaluate(() => {
    const chat = document.querySelector('section[aria-label="Chat"]:not([data-tile-id])');
    const box = chat.querySelector('[data-sink-transcript]').parentElement;
    return {
      chatTop: chat.getBoundingClientRect().top,
      boxTop: box.getBoundingClientRect().top,
      firstTop: box.querySelector('[data-turn-id]').getBoundingClientRect().top,
      buttons: [...document.querySelectorAll('button')]
        .filter((b) => /^(Find in chat|Close Chat$)/.test(b.ariaLabel ?? ''))
        .map((b) => {
          const r = b.getBoundingClientRect();
          const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return {
            place: [r.top, r.width, r.height].join(' '),
            bottom: r.bottom,
            onTop: b.contains(hit),
            backing: getComputedStyle(b).backgroundColor !== 'rgba(0, 0, 0, 0)',
            blur: getComputedStyle(b).backdropFilter,
          };
        }),
    };
  });
const scrollTo = (page, where) =>
  page.evaluate((w) => {
    const row = document.querySelector('[data-turn-id]');
    let el = row?.parentElement;
    while (el && getComputedStyle(el).overflowY !== 'auto') el = el.parentElement;
    el.scrollTop =
      w === 'top' ? 0 : w === 'bottom' ? el.scrollHeight : (el.scrollHeight - el.clientHeight) / 2;
    el.dispatchEvent(new Event('scroll'));
  }, where);

try {
  for (const phone of [false, true]) {
    for (const scheme of ['light', 'dark']) {
      const tag = `${phone ? 'phone' : 'desktop'} ${scheme}`;
      const ctx = await browser.newContext(
        phone
          ? { ...devices['iPhone 15'], colorScheme: scheme }
          : { viewport: { width: 1440, height: 900 }, colorScheme: scheme },
      );
      const page = await ctx.newPage();
      await ctx.request.post(base + '/api/auth/login', {
        data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
      });
      if (!sessionId) {
        const projectId = (
          await (
            await ctx.request.post(base + '/api/projects', {
              data: { path: process.env.SINK_PROJECT ?? '/tmp/fk/projects/demo' },
            })
          ).json()
        ).project?.id;
        sessionId = (
          await (
            await ctx.request.post(base + '/api/sessions', {
              data: { projectId, harnessId: 'claude', text },
            })
          ).json()
        ).session?.id;
        for (let i = 0; i < 60; i += 1) {
          const s = await (await ctx.request.get(`${base}/api/sessions/${sessionId}`)).json();
          if (s.turns?.at(-1)?.completedAt) break;
          await page.waitForTimeout(250);
        }
      }
      await page.goto(base);
      await page.waitForTimeout(2000);
      if (phone) {
        const row = page.locator('.sink-phone-tree-session').getByText('edgefade', { exact: true });
        if (!(await row.isVisible()))
          await page.getByRole('button', { name: 'demo', exact: true }).click();
        await row.first().click();
      } else {
        const row = page
          .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: 'edgefade' })
          .first();
        if (!(await row.isVisible()))
          await page
            .locator('[aria-label="Projects and sessions"] [role=button]', {
              hasText: /^D?\s*demo$/,
            })
            .first()
            .click();
        await row.click();
      }
      await page.waitForTimeout(1500);

      await scrollTo(page, 'bottom');
      await page.waitForTimeout(300);
      let m = await measure(page);
      check(
        `${tag}: transcript reaches 40px behind the Composer`,
        Math.abs(m.bottom - m.composerTop - 40) <= 1,
        JSON.stringify(m),
      );
      check(
        `${tag}: bottom fade is gone by the Composer's top edge`,
        /transparent calc\(100% - 40px\)|rgba\(0, 0, 0, 0\) calc\(100% - 40px\)/.test(m.mask),
        m.mask,
      );
      check(
        `${tag}: at the bottom the last message ends above the fade`,
        m.last <= m.composerTop - 28 + 1,
        JSON.stringify(m),
      );

      await scrollTo(page, 'top');
      await page.waitForTimeout(300);
      m = await measure(page);
      check(
        `${tag}: no top fade at the very top`,
        !/(transparent|rgba\(0, 0, 0, 0\)) 0(px)?, /.test(m.mask),
        m.mask,
      );

      await scrollTo(page, 'middle');
      await page.waitForTimeout(300);
      m = await measure(page);
      const topFade = /(transparent|rgba\(0, 0, 0, 0\)) 0(px)?, (#000|rgb\(0, 0, 0\)) 20px/.test(
        m.mask,
      );
      check(
        `${tag}: ${phone ? 'no top fade on the phone' : 'top fade once scrolled'}`,
        phone ? !topFade : topFade,
        m.mask,
      );
      if (process.env.SHOTS_DIR)
        await page.screenshot({
          path: `${process.env.SHOTS_DIR}/edge-${phone ? 'phone' : 'desktop'}-${scheme}.png`,
        });
      if (!phone) {
        // Wide, then so narrow that the text really passes behind the buttons.
        for (const width of [1440, 760]) {
          await page.setViewportSize({ width, height: 900 });
          await page.waitForTimeout(400);
          const at = `${tag} ${width}`;
          await scrollTo(page, 'top');
          await page.waitForTimeout(200);
          let t = await topEdge(page);
          check(`${at}: Find and the x are there`, t.buttons.length === 2, JSON.stringify(t));
          check(
            `${at}: Find and the x are the same size, at one height`,
            t.buttons[0]?.place === t.buttons[1]?.place,
            JSON.stringify(t),
          );
          check(
            `${at}: the text goes up to the Chat's top edge`,
            Math.abs(t.boxTop - t.chatTop) <= 1,
            JSON.stringify(t),
          );
          check(
            `${at}: the first message starts below Find and the x`,
            t.buttons.every((b) => b.bottom <= t.firstTop),
            JSON.stringify(t),
          );
          await scrollTo(page, 'middle');
          await page.waitForTimeout(200);
          t = await topEdge(page);
          check(
            `${at}: Find and the x stay on top, on a backing of their own`,
            t.buttons.every((b) => b.onTop && b.backing),
            JSON.stringify(t),
          );
          check(
            `${at}: no blur behind them (it can make Chrome on a Mac flash)`,
            t.buttons.length === 2 && t.buttons.every((b) => b.blur === 'none'),
            JSON.stringify(t),
          );
          if (process.env.SHOTS_DIR)
            await page.screenshot({ path: `${process.env.SHOTS_DIR}/top-${scheme}-${width}.png` });
        }
        const chat = page.locator('section[aria-label="Chat"]:not([data-tile-id])');
        await chat.getByRole('button', { name: /^Find in chat/ }).click();
        check(
          `${tag}: Find opens over the text`,
          await chat.getByPlaceholder('Find in chat…').isVisible(),
        );
        await chat.getByRole('button', { name: 'Close find' }).click();
        await page.getByRole('button', { name: 'Close Chat', exact: true }).click();
        await chat.waitFor({ state: 'detached' });
        check(`${tag}: the x hides the Chat`, (await chat.count()) === 0);
        await page.request.post(base + '/api/layout/reset', { data: {} });
      }
      await ctx.close();
    }
  }
} finally {
  await browser.close();
}
console.log(`Chat edge fade: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
