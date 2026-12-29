// A reply in the order it happened (CHAT.md, issue #155): what the agent writes and what the user steers in stay visible
// where they were sent, and only thinking and steps fold between them. Live, after the turn and after a reload; desktop
// and phone; no jumping while the chat follows.
// Run against a fresh fake Sink: SINK_FAKE_NARRATE_MS=400 node --import tsx server/test/fake-server.ts /tmp/fk 3091
// then SINK_URL=http://127.0.0.1:3091 node web/test/reply-order-browser.mjs. SHOTS: a folder for screenshots.
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) failed += 1;
  if (!ok || process.env.VERBOSE) console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`);
};
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);

const MESSAGES = [
  'I will fix the menu',
  'Found it',
  'The menu is changed',
  'Please check it on a tablet too',
  'All tests pass',
  'The menu no longer covers',
];
const HIDDEN = ['Let me check the styles first', 'Subagent report', 'Header.tsx', 'npm test'];

/** What the last reply shows, top to bottom: messages by their words, Work by its line. */
const rows = (page) =>
  page.evaluate(() => {
    const turn = [...document.querySelectorAll('[data-turn-id]')].at(-1);
    return [
      ...turn.querySelectorAll('[data-agent-message], [data-steer-message], [data-work]'),
    ].map((el) => ({
      kind: el.hasAttribute('data-work') ? 'work' : 'message',
      text: el.innerText.replace(/\s+/g, ' ').trim(),
      live: Boolean(el.querySelector('.shim')),
    }));
  });
const fromBottom = (page) =>
  page.evaluate(() => {
    const box = [...document.querySelectorAll('div')]
      .filter((d) => getComputedStyle(d).overflowY === 'auto' && d.querySelector('[data-turn-id]'))
      .at(-1);
    return Math.round(box.scrollHeight - box.scrollTop - box.clientHeight);
  });

async function open(page, phone, title) {
  if (phone) {
    const row = page.locator('.sink-phone-tree-session').getByText(title, { exact: true });
    if (!(await row.count()))
      await page.getByRole('button', { name: 'demo-project', exact: true }).first().click();
    await row.first().click();
    return;
  }
  const side = page.locator('[aria-label="Projects and sessions"] [role=button]');
  const row = side.filter({ hasText: title }).first();
  if (!(await row.isVisible())) await side.filter({ hasText: 'demo-project' }).first().click();
  await row.click();
}

async function run(phone) {
  const tag = phone ? 'phone' : 'desktop';
  const ctx = await browser.newContext(
    phone ? devices['iPhone 15'] : { viewport: { width: 1200, height: 640 } },
  );
  const errors = [];
  await ctx.request.post(base + '/api/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
  const projects = await (await ctx.request.get(base + '/api/projects')).json();
  const projectId = (projects.projects ?? projects).find((p) => p.name === 'demo-project').id;
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(base);
  await page.waitForTimeout(1200);
  const title = `The menu covers the logo ${tag}`;
  const made = await ctx.request.post(base + '/api/sessions', {
    data: { projectId, harnessId: 'claude', text: title },
  });
  const id = (await made.json()).session.id;
  await open(page, phone, title);
  const turn = async () =>
    (await (await ctx.request.get(`${base}/api/sessions/${id}`)).json()).turns.at(-1);
  const until = async (what, test) => {
    for (let i = 0; i < 400; i++) {
      const t = await turn();
      if (test(t)) return t;
      await page.waitForTimeout(60);
    }
    throw new Error(`${tag}: timed out waiting for ${what}`);
  };
  const ran = (t, target) => t.workItems.some((w) => w.type === 'step' && w.step.target === target);

  // The first message keeps its place on the screen (the same element) when the agent goes on after it.
  await page.getByText('I will fix the menu').waitFor();
  await page.evaluate(() => {
    document.querySelector('[data-agent-message]').dataset.seen = 'yes';
  });
  // Follow every frame from here to the end: the chat stays at its newest line. New text can be drawn one frame before
  // the chat scrolls to it (it always was), so what counts is how many frames in a row it stays behind.
  await page.evaluate(() => {
    window.behind = { now: 0, most: 0 };
    const look = () => {
      let el = [...document.querySelectorAll('[data-turn-id]')].at(-1);
      while (el && getComputedStyle(el).overflowY !== 'auto') el = el.parentElement;
      const px = el ? el.scrollHeight - el.scrollTop - el.clientHeight : 0;
      window.behind.now = px > 4 ? window.behind.now + 1 : 0;
      window.behind.most = Math.max(window.behind.most, window.behind.now);
      window.lookId = requestAnimationFrame(look);
    };
    look();
  });

  await until('the tests to run', (t) => ran(t, 'npm test'));
  await ctx.request.post(`${base}/api/sessions/${id}/steer`, {
    data: { text: 'Please check it on a tablet too.' },
  });
  await page.locator('[data-steer-message]').waitFor();
  const steered = await rows(page);
  check(
    `${tag}: the command that runs on above the steered message still says so`,
    steered.findIndex((r) => r.live) < steered.findIndex((r) => r.text.startsWith('Please check')),
    JSON.stringify(steered),
  );
  check(`${tag}: one line says what the agent does`, steered.filter((r) => r.live).length === 1);

  await until('the build to run', (t) => ran(t, 'npm run build'));
  await page.waitForTimeout(250);
  const live = await rows(page);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${tag}-live.png` });
  check(
    `${tag}: only the newest Work works and is open`,
    live.filter((r) => r.live).length === 1 &&
      live.at(-1).live &&
      live.at(-1).text.includes('npm run build') &&
      !live.some((r) => r.text.includes('Header.tsx')),
    JSON.stringify(live),
  );
  check(
    `${tag}: the first message was not drawn again`,
    (await page.evaluate(() => document.querySelector('[data-agent-message]').dataset.seen)) ===
      'yes',
  );

  await until('the answer', (t) => t.answerText.length > 20);
  await page.waitForTimeout(150);
  const writing = await rows(page);
  check(
    `${tag}: while it writes, a line under the text says that the agent works`,
    writing.at(-1).live && writing.at(-1).kind === 'work' && writing.at(-2).kind === 'message',
    JSON.stringify(writing.slice(-2)),
  );

  await until('the end', (t) => t.status === 'completed');
  await page.waitForTimeout(500);
  const behind = await page.evaluate(() => {
    cancelAnimationFrame(window.lookId);
    return window.behind.most;
  });
  check(`${tag}: followed the newest line the whole time`, behind <= 1, `${behind} frames behind`);
  check(`${tag}: at the bottom at the end`, (await fromBottom(page)) <= 2);

  const verify = async (when) => {
    const shown = await rows(page);
    const said = shown.filter((r) => r.kind === 'message').map((r) => r.text);
    check(
      `${tag} ${when}: every message, in order, once`,
      said.length === MESSAGES.length && MESSAGES.every((m, i) => said[i].startsWith(m)),
      JSON.stringify(said),
    );
    check(
      `${tag} ${when}: fold, message, fold`,
      shown.map((r) => r.kind[0]).join('') === 'mwmwmwmmwm',
      shown.map((r) => r.kind[0]).join(''),
    );
    check(`${tag} ${when}: nothing works any more`, !shown.some((r) => r.live));
    const all = shown.map((r) => r.text).join(' ');
    check(
      `${tag} ${when}: thinking, steps and the subagent's text are folded`,
      !HIDDEN.some((h) => all.includes(h)),
    );
    return shown;
  };
  const before = await verify('after the turn');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${tag}-done.png` });

  await page.reload();
  await page.waitForTimeout(1200);
  if (!(await page.locator('[data-turn-id]').count())) await open(page, phone, title);
  await page.locator('[data-agent-message]').first().waitFor();
  const after = await verify('after a reload');
  check(`${tag}: a reload changes nothing`, JSON.stringify(before) === JSON.stringify(after));

  // A fold opens and closes on its own.
  const work = page.locator('[data-work]').first();
  await work.locator('button').first().click();
  check(`${tag}: a click opens one fold`, (await work.innerText()).includes('Header.tsx'));
  const opened = (await rows(page)).map((r) => r.text).join(' ');
  check(`${tag}: and only that one`, !opened.includes('npm test'));
  await work.locator('button').first().click();
  check(`${tag}: and closes it again`, !(await work.innerText()).includes('Header.tsx'));
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check(`${tag}: nothing sticks out sideways`, wide <= 0, `${wide}px`);
  check(`${tag}: no errors on the page`, errors.length === 0, errors.join('; '));
  await ctx.close();
}

try {
  await Promise.all([run(false), run(true)]);
} finally {
  await browser.close();
}
console.log(`${checks - failed}/${checks} checks passed`);
process.exit(failed ? 1 : 0);
