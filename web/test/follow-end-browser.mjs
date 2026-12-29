// The chat keeps following by itself (owner's bug, 2026-12-27: in Safari "Jump to latest" came up at nearly every
// message without a touch). Safari tells about Sink's own scroll a moment later, when the reply has grown again, and
// its view is pushed up when content gets shorter and longer again before the next picture. Chromium does neither, so
// this test does it by hand, in every box that follows its end: Chat, phone Chat, a subagent's page, Steps, Run.
// It also checks what must still stop it: the person's own move, Find, and unfolding something at the end.
// Run against a fresh fake Sink: SINK_FAKE_SUBAGENT_STEP_MS=4000 node --import tsx server/test/fake-server.ts /tmp/fk 3091
// then SINK_URL=http://127.0.0.1:3091 node web/test/follow-end-browser.mjs (after npm run build)
import { dropPanelOnMainEdge } from '../../shared/dist/index.js';
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
/* global boxOf, gap, pictures, addRow -- put in the page by `helpers` */
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${ok ? '' : JSON.stringify(info)}`);
};
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);

/** Runs in the page: the innermost scrolling box around `inside`. */
const helpers = () => {
  window.boxOf = (inside) => {
    let el = [...document.querySelectorAll(inside)].at(-1)?.parentElement;
    while (el && !/auto|scroll/.test(getComputedStyle(el).overflowY)) el = el.parentElement;
    return el;
  };
  window.gap = (box) => Math.round(box.scrollHeight - box.scrollTop - box.clientHeight);
  window.pictures = async (n = 3) => {
    for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r));
  };
  // The element that holds the box's rows, and a row put at its end.
  window.addRow = (box, height) => {
    const row = document.createElement('div');
    row.dataset.testRow = '';
    row.style.cssText = `height:${height}px;flex-shrink:0`;
    box.lastElementChild.append(row);
    return row;
  };
};
/** Does what Safari does in the box around `inside`, and says how far from its end the view then is. */
const likeSafari = (page, inside) =>
  page.evaluate(async (sel) => {
    const box = boxOf(sel);
    if (!box) return { missing: sel };
    const tall = addRow(box, 900);
    await pictures();
    const out = { start: gap(box) };
    // Sink's own scroll is told when the reply has grown by another row.
    addRow(box, 90);
    box.dispatchEvent(new Event('scroll'));
    await pictures();
    out.late = gap(box);
    // Shorter and longer again before the next picture, then the word about the scroll.
    tall.style.height = '700px';
    void box.scrollHeight;
    box.scrollTop = box.scrollHeight;
    tall.style.height = '900px';
    await Promise.resolve();
    box.dispatchEvent(new Event('scroll'));
    await pictures();
    out.pushed = gap(box);
    // Taller without a word from Sink's own data: a picture that loads, a font, larger text.
    addRow(box, 200);
    await pictures();
    out.grown = gap(box);
    // The person's own move (the scrollbar, the browser's Find), with nothing changed.
    // In two moves, as a hand does: one can fall together with a change of the reply that is being written.
    for (let i = 0; i < 2; i++) {
      await pictures();
      box.scrollTop -= 100;
    }
    await pictures();
    const place = box.scrollTop;
    addRow(box, 60);
    await pictures();
    out.left = box.scrollTop === place && gap(box) > 150;
    // Back at the very end by hand: it follows again.
    box.scrollTop = box.scrollHeight;
    await pictures();
    addRow(box, 60);
    await pictures();
    out.back = gap(box);
    for (const row of document.querySelectorAll('[data-test-row]')) row.remove();
    await pictures();
    return out;
  }, inside);
const checkBox = async (name, page, inside) => {
  const r = await likeSafari(page, inside);
  check(`${name}: starts at its end`, r.start === 0, r);
  check(`${name}: a late word about its own scroll doesn't stop it`, r.late === 0, r);
  check(`${name}: content that shrinks and grows doesn't stop it`, r.pushed === 0, r);
  check(`${name}: any growth is followed`, r.grown === 0, r);
  check(`${name}: the person's own move stops it`, r.left, r);
  check(`${name}: at the very end it follows again`, r.back === 0, r);
};
const login = (ctx) =>
  ctx.request.post(base + '/api/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
const jump = (page) => page.getByRole('button', { name: /Jump to latest/ });

try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 800 } });
  ctx.setDefaultTimeout(10000);
  await ctx.addInitScript(helpers);
  await login(ctx);
  const { request } = ctx;
  const boot = async () => (await request.get(base + '/api/bootstrap')).json();
  const projectId = (await boot()).projects.find((p) => p.name === 'demo-project').id;
  const post = async (path, data) => (await request.post(base + path, { data })).json();
  const finished = async (id, turns) => {
    for (let i = 0; i < 100; i++) {
      const s = await (await request.get(`${base}/api/sessions/${id}`)).json();
      if (s.turns.length >= turns && s.turns.at(-1).completedAt) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('the reply never ended');
  };
  const newChat = async (text) =>
    (await post('/api/sessions', { projectId, harnessId: 'claude', text })).session.id;
  const show = async (sessionId, panel) => {
    let layout = (await boot()).layout;
    const { revision } = layout;
    if (panel) layout = dropPanelOnMainEdge(layout, panel, 'right');
    const put = await request.put(base + '/api/layout', {
      data: {
        layout: { ...layout, activeProjectId: projectId, activeSessionId: sessionId },
        baseRevision: revision,
        saveId: `follow-${Date.now()}`,
      },
    });
    if (!put.ok()) throw new Error(`layout: ${await put.text()}`);
  };

  // ── Chat, on the computer ──
  const chat = await newChat('first words');
  await finished(chat, 1);
  await show(chat);
  const page = await ctx.newPage();
  await page.goto(base);
  await page.locator('[data-turn-id]').first().waitFor();
  const say = async (text, turns) => {
    await page.locator('textarea').first().fill(text);
    await page.keyboard.press('Enter');
    await finished(chat, turns);
    await page.waitForTimeout(300);
  };
  await say('plan files one', 2);
  await say('plan files two', 3);
  await say('plan files three', 4);
  await checkBox('Chat', page, '[data-turn-id]');
  check('Chat: no Jump to latest at the end', !(await jump(page).isVisible()));

  // Unfolding something while the end is in view keeps it in view.
  const button = page.locator('[data-turn-id] [aria-expanded="false"]').last();
  const look = () =>
    button.evaluate((el) => {
      el.dataset.testPressed = '';
      return {
        top: Math.round(el.getBoundingClientRect().top),
        height: boxOf('[data-turn-id]').scrollHeight,
      };
    });
  const before = await look();
  await page.locator('[data-test-pressed]').click();
  await page.waitForTimeout(200);
  const pressed = page.locator('[data-test-pressed]');
  const topNow = () => pressed.evaluate((el) => Math.round(el.getBoundingClientRect().top));
  const unfold = { before: before.top, at: await topNow() };
  unfold.grew = await page.evaluate((h) => boxOf('[data-turn-id]').scrollHeight - h, before.height);
  await page.evaluate(async () => {
    addRow(boxOf('[data-turn-id]'), 90);
    await pictures();
  });
  unfold.later = await topNow();
  await page.evaluate(() => document.querySelector('[data-test-row]').remove());
  check('Chat: opening something at the end does make it longer', unfold.grew > 20, unfold);
  check(
    'Chat: what was opened stays where it is, also while the reply grows',
    unfold.at === unfold.before && unfold.later === unfold.before,
    unfold,
  );
  await jump(page).click();
  await page.waitForFunction(() => gap(boxOf('[data-turn-id]')) <= 2);
  await page.waitForTimeout(1000);
  check('Chat: Jump to latest goes to the end and hides', !(await jump(page).isVisible()));

  // A sideways wheel with a little up in it isn't leaving the end. A small wheel up is.
  const wheel = async (x, y) => {
    await page.mouse.wheel(x, y);
    await page.waitForTimeout(150);
    return page.evaluate(async () => {
      const box = boxOf('[data-turn-id]');
      addRow(box, 90);
      await pictures();
      const left = gap(box);
      document.querySelector('[data-test-row]').remove();
      await pictures();
      return left;
    });
  };
  await page.mouse.move(700, 300);
  const sideways = await wheel(40, -1);
  check('Chat: a sideways wheel keeps following', sideways === 0, sideways);
  const wheelUp = await wheel(0, -20);
  check('Chat: a small wheel up stops it', wheelUp >= 90, wheelUp);

  // A new message follows again from wherever the person was.
  await page.evaluate(() => (boxOf('[data-turn-id]').scrollTop = 0));
  await say('test', 5);
  check(
    'Chat: a new message follows again',
    (await page.evaluate(() => gap(boxOf('[data-turn-id]')))) <= 2,
  );

  // Find takes the person to its match, and the reply doesn't pull them back.
  await page.keyboard.press('Control+Shift+F');
  await page.getByPlaceholder(/Find/).first().fill('first words');
  await page.waitForTimeout(900);
  const found = await page.evaluate(async () => {
    const box = boxOf('[data-turn-id]');
    const top = box.scrollTop;
    addRow(box, 90);
    await pictures();
    const kept = box.scrollTop === top && gap(box) > 100;
    document.querySelector('[data-test-row]').remove();
    return { kept, top, gap: gap(box) };
  });
  check('Chat: Find leaves the end and stays at its match', found.kept, found);
  await page.close();

  // ── Steps and Run beside the chat ──
  await show(chat, 'steps');
  await request.patch(base + '/api/settings', { data: { modules: { enabled: { run: true } } } });
  await show(chat, 'run');
  await post('/api/run/start', {
    projectId,
    sessionId: null,
    label: 'lines',
    command: 'for i in $(seq 200); do echo line $i; done; sleep 30',
  });
  const wide = await ctx.newPage();
  await wide.setViewportSize({ width: 1900, height: 800 });
  await wide.goto(base);
  await wide.locator('[data-steps-turn-id]').first().waitFor();
  await checkBox('Steps', wide, '[data-steps-turn-id]');
  await wide.getByText('line 200', { exact: true }).waitFor();
  await wide.evaluate(() => {
    const line = [...document.querySelectorAll('div')].find((d) => d.textContent === 'line 200');
    line.dataset.testLine = '';
  });
  await checkBox('Run', wide, '[data-test-line]');
  await wide.close();

  // ── A subagent's page ──
  const helper = await newChat('delegate this');
  await show(helper);
  const sub = await ctx.newPage();
  await sub.goto(base);
  await sub.getByRole('button', { name: 'Open', exact: true }).first().click();
  await sub.locator('[data-sink-subagent-page]').getByText('This subagent is working').waitFor();
  await checkBox(
    "A subagent's page",
    sub,
    '[data-sink-subagent-page] .sink-markdown, [data-sink-subagent-page] [data-step-id]',
  );
  await sub.close();
  await ctx.close();

  // ── Chat, on the phone ──
  const phoneCtx = await browser.newContext({ ...devices['iPhone 15'] });
  phoneCtx.setDefaultTimeout(10000);
  await phoneCtx.addInitScript(helpers);
  await login(phoneCtx);
  const phone = await phoneCtx.newPage();
  await phone.goto(base);
  const row = phone.locator('.sink-phone-tree-session').getByText('first words', { exact: true });
  await phone.waitForTimeout(1200);
  if (!(await row.count()))
    await phone.getByRole('button', { name: 'demo-project', exact: true }).first().click();
  await row.first().click();
  await phone.locator('[data-turn-id]').first().waitFor();
  await phone.waitForTimeout(700);
  await checkBox('Phone', phone, '[data-turn-id]');
} catch (error) {
  if (process.env.SHOT)
    for (const p of browser.contexts().flatMap((c) => c.pages()))
      await p.screenshot({ path: process.env.SHOT });
  check('the test ran to its end', false, String(error));
} finally {
  await browser.close();
}
console.log(`Following the end: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
