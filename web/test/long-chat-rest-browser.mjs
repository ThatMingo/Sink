// Turns of a long chat that are out of view are left out by the browser (speed check, 2026-12-27, finding 2;
// web/src/lib/rest-turns.ts). Nobody may notice: the chat keeps its exact height, nothing jumps while scrolling up,
// and Find, coming back to a chat, a narrower window and the Undo window work as before.
// Run against a fresh fake Sink: node --import tsx server/test/fake-server.ts /tmp/fk 3091
// then SINK_URL=http://127.0.0.1:3091 node web/test/long-chat-rest-browser.mjs (after npm run build)
/* global chatBox, turnBoxes, pictures -- put in the page by `helpers` */
import { readFile } from 'node:fs/promises';
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const TURNS = 60;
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
const helpers = () => {
  window.turnBoxes = () => [...document.querySelectorAll('[data-turn-box]')];
  window.chatBox = () => {
    let el = turnBoxes().at(-1)?.parentElement;
    while (el && !/auto|scroll/.test(getComputedStyle(el).overflowY)) el = el.parentElement;
    return el;
  };
  window.pictures = async (n = 3) => {
    for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r));
  };
};
const words = 'Some words of an old reply that fill a line or two. ';
const answer = (i) =>
  `Answer number ${i}\n\n${words.repeat(1 + (i % 9) * 4)}\n\n- one\n- two\n\n` +
  (i % 3 ? '' : `\`\`\`ts\n${`const a = ${i};\n`.repeat(3 + (i % 20))}\`\`\`\n`) +
  (i === 5 ? '\nThe needle is here.\n' : '');

const open = async (options, phone) => {
  const ctx = await browser.newContext(options);
  ctx.setDefaultTimeout(10000);
  await ctx.addInitScript(helpers);
  await ctx.request.post(base + '/api/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
  const projects = await (await ctx.request.get(base + '/api/projects')).json();
  const projectId = projects.projects.find((p) => p.name === 'demo-project').id;
  const start = async (text) =>
    (
      await (
        await ctx.request.post(base + '/api/sessions', {
          data: { projectId, harnessId: 'claude', text },
        })
      ).json()
    ).session.id;
  const id = await start(phone ? 'files phone' : 'files many');
  await start(phone ? 'other phone' : 'other chat');
  await new Promise((r) => setTimeout(r, 3500));
  const page = await ctx.newPage();
  // The same turn many times over, each with an answer of its own length.
  await page.route(`**/api/sessions/${id}*`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const json = await response.json();
    if (!json.turns?.length) return route.fulfill({ response });
    const last = json.turns.at(-1);
    json.turns = Array.from({ length: TURNS }, (_, i) => ({
      ...last,
      id: i === TURNS - 1 ? last.id : `old-${i}`,
      answerText: answer(i),
    }));
    await route.fulfill({ response, json });
  });
  await page.goto(base);
  await page.waitForTimeout(1200);
  const show = async (name) => {
    const row = phone
      ? page.locator('.sink-phone-tree-session').getByText(name, { exact: true })
      : page.locator('[aria-label="Projects and sessions"]').getByText(name, { exact: true });
    if (!(await row.count()))
      await page
        .locator(phone ? 'body' : '[aria-label="Projects and sessions"]')
        .getByText('demo-project', { exact: true })
        .first()
        .click();
    await row.first().click();
  };
  await show(phone ? 'files phone' : 'files many');
  await page.waitForFunction((n) => turnBoxes().length === n, TURNS);
  await page.waitForFunction((n) => document.querySelectorAll('[data-rests]').length === n, TURNS);
  await page.evaluate(() => pictures());
  return { ctx, page, show };
};

/** The heights with every turn drawn, against the ones while they rest. */
const heights = (page) =>
  page.evaluate(async () => {
    const all = () => [chatBox().scrollHeight, ...turnBoxes().map((b) => b.offsetHeight)];
    const resting = all();
    const off = document.createElement('style');
    off.textContent = '.sink-turn-box { content-visibility: visible !important; }';
    document.head.append(off);
    const drawn = all();
    off.remove();
    await pictures();
    return { same: String(resting) === String(drawn), resting: resting[0], drawn: drawn[0] };
  });
/** Scrolls up through the whole chat; what is in view moves with it and by nothing else. */
const jumps = (page) =>
  page.evaluate(async () => {
    const box = chatBox();
    box.scrollTop = box.scrollHeight;
    await pictures();
    let worst = 0;
    let steps = 0;
    while (box.scrollTop > 0) {
      const middle = box.getBoundingClientRect().top + box.clientHeight / 2;
      const seen = turnBoxes().find((b) => b.getBoundingClientRect().bottom > middle);
      const before = seen.getBoundingClientRect().top + box.scrollTop;
      const from = box.scrollTop;
      box.scrollTop -= 500;
      const moved = from - Math.max(0, from - 500);
      await pictures(2);
      const place = seen.getBoundingClientRect().top;
      worst = Math.max(worst, Math.abs(place - (before - from + moved)));
      steps += 1;
    }
    return { worst: Math.round(worst), steps };
  });

try {
  const { ctx, page, show } = await open({ viewport: { width: 1280, height: 800 } });
  const resting = await page.evaluate(
    () => turnBoxes().filter((b) => getComputedStyle(b).contentVisibility === 'auto').length,
  );
  check('all old turns may rest, the newest never', resting === TURNS - 1, resting);
  let r = await heights(page);
  check('the chat is exactly as high as with every turn drawn', r.same, r);
  let j = await jumps(page);
  check('nothing jumps while scrolling up', j.worst <= 1 && j.steps > 20, j);

  // Buttons that stick out to the side aren't cut.
  const cut = await page.evaluate(() => {
    const box = turnBoxes()[20];
    const edge = box.getBoundingClientRect();
    return [...box.querySelectorAll('button')].filter((b) => {
      const at = b.getBoundingClientRect();
      return at.width && (at.left < edge.left || at.right > edge.right);
    }).length;
  });
  check('no button is cut at the side', cut === 0, cut);

  // Coming back to the spot where the chat was left.
  const spot = () =>
    page.evaluate(() => {
      const top = chatBox().getBoundingClientRect().top;
      const row = turnBoxes().find((b) => b.getBoundingClientRect().bottom > top);
      return `${row.dataset.turnBox} ${Math.round(row.getBoundingClientRect().top - top)}`;
    });
  await page.evaluate(async () => {
    chatBox().scrollTop = chatBox().scrollHeight / 3;
    await pictures();
  });
  const left = await spot();
  await show('other chat');
  await page.waitForFunction(() => turnBoxes().length === 1);
  await show('files many');
  await page.waitForFunction((n) => turnBoxes().length === n, TURNS);
  await page.waitForTimeout(800);
  check('a chat comes back where it was left', (await spot()) === left, [left, await spot()]);

  // Find, in a turn that rests.
  await page.evaluate(() => (chatBox().scrollTop = chatBox().scrollHeight));
  await page.waitForTimeout(300);
  await page.keyboard.press('Control+Shift+F');
  await page.getByPlaceholder(/Find/).first().fill('needle');
  await page.waitForTimeout(2500);
  const mark = await page.evaluate(() => {
    const at = document.querySelector('mark[data-current]')?.getBoundingClientRect();
    const box = chatBox().getBoundingClientRect();
    return at ? Math.round(at.top + at.height / 2 - (box.top + box.height / 2)) : 'none';
  });
  check('Find shows its match in the middle', Math.abs(mark) <= 2, mark);
  await page.keyboard.press('Escape');

  // From far up to the end.
  await page.getByRole('button', { name: /Jump to latest/ }).click();
  const gap = () =>
    page.evaluate(() => {
      const b = chatBox();
      return Math.round(b.scrollHeight - b.scrollTop - b.clientHeight);
    });
  // It glides there, from this far in a little over 1.5 seconds. Then it has to stay.
  await page
    .waitForFunction(
      () => {
        const b = chatBox();
        return b.scrollHeight - b.scrollTop - b.clientHeight <= 2;
      },
      null,
      { timeout: 5000 },
    )
    .catch(() => {});
  await page.waitForTimeout(500);
  check('Jump to latest reaches the end', (await gap()) <= 2, await gap());

  // A narrower window gives every turn another height.
  await page.setViewportSize({ width: 900, height: 700 });
  await page.waitForTimeout(900);
  r = await heights(page);
  check('the heights are right again in a narrower window', r.same, r);
  check('still at the end', (await gap()) <= 2, await gap());
  j = await jumps(page);
  check('nothing jumps there either', j.worst <= 1, j);

  // Larger text, set in Settings.
  await ctx.request.patch(base + '/api/settings', { data: { chat: { textSize: 19 } } });
  await page.waitForTimeout(1200);
  r = await heights(page);
  check('the heights are right with larger text', r.same, r);
  await ctx.request.patch(base + '/api/settings', { data: { chat: { textSize: 14 } } });

  // The device goes light, where a loaded theme brings a wider font: no setting changes, every height does.
  const light = JSON.parse(
    await readFile(new URL('../../docs/help/theme-light.json', import.meta.url), 'utf8'),
  );
  const text = JSON.stringify({ ...light, name: 'Wide', textFont: 'DejaVu Serif' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await ctx.request.post(base + '/api/themes', { data: { text }, headers: { origin: base } });
  await ctx.request.patch(base + '/api/settings', {
    data: { appearance: { theme: 'system', lightTheme: 'Wide' } },
  });
  await page.waitForTimeout(1200);
  const before = (await heights(page)).drawn;
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForTimeout(1200);
  r = await heights(page);
  check('the font of the loaded theme shows (needs DejaVu Serif)', r.drawn !== before, r);
  check('the heights are right with the font of a loaded theme', r.same, r);
  j = await jumps(page);
  check('nothing jumps with it', j.worst <= 1, j);

  // The Undo window covers the whole of Sink, not only its turn.
  const undo = page.getByRole('button', { name: 'Undo turn' }).last();
  if (await undo.count()) {
    await undo.click();
    const dim = await page.locator('.sink-overlay').last().boundingBox();
    check('the Undo window covers all of Sink', dim?.x === 0 && dim.width === 900, dim);
  } else check('the Undo window covers all of Sink', false, 'no button');
  await ctx.close();

  const phone = await open({ ...devices['iPhone 15'] }, true);
  r = await heights(phone.page);
  check('phone: exactly as high as with every turn drawn', r.same, r);
  j = await jumps(phone.page);
  check('phone: nothing jumps while scrolling up', j.worst <= 1 && j.steps > 20, j);
} catch (error) {
  check('the test ran to its end', false, String(error));
  if (process.env.SHOT)
    for (const p of browser.contexts().flatMap((c) => c.pages()))
      await p.screenshot({ path: process.env.SHOT });
} finally {
  await browser.close();
}
console.log(`Long chat at rest: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
