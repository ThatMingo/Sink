// Reply (CHAT.md; owner, 2026-12-26): the button under a message quotes it in the message box, a long one by its
// start; the button beside marked words quotes exactly those. What was typed before stays. Computer and phone.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/reply-browser.mjs
// SHOTS: a folder for screenshots.
import path from 'node:path';
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
let checks = 0;
let failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};
const FIRST = 'Please look at https://example.com/a now\nand then **tell** me';
const LONG = Array.from({ length: 30 }, (_, i) => `Point ${i + 1} of my wishes`).join('\n');

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const desktop = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: process.env.SHOTS ? 2 : 1,
});
const call = async (url, data, method = 'POST') => {
  const res = await desktop.request.fetch(`${base}/api${url}`, { method, data });
  if (!res.ok()) throw new Error(`${url}: ${await res.text()}`);
  return res.json();
};
let projectId = null;
try {
  await call('/auth/login', { username: 'admin', password: 'test-pass-secret-123' });
  const { project } = await call('/projects', { mode: 'new', name: `Reply ${Date.now()}` });
  projectId = project.id;
  const settled = async (id, turns) => {
    for (let i = 0; i < 200; i++) {
      const s = await call(`/sessions/${id}`, undefined, 'GET');
      if (s.turns?.length === turns && s.turns.at(-1).completedAt) return s.turns;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('the chat never got there');
  };
  const { session } = await call('/sessions', { projectId, harnessId: 'claude', text: FIRST });
  await settled(session.id, 1);
  await call(`/sessions/${session.id}/turns`, { text: LONG });
  const [firstTurn] = await settled(session.id, 2);

  const look = async (page, where, touch) => {
    page.setDefaultTimeout(8000);
    const press = (locator) => (touch ? locator.tap() : locator.click());
    const box = page.locator('[data-sink-composer-input]');
    const reply = page.getByRole('button', { name: 'Reply', exact: true });
    const marked = page.locator('[data-reply-marked]');
    const snap = async (name) => {
      if (process.env.SHOTS)
        await page.screenshot({ path: path.join(process.env.SHOTS, `reply-${where}-${name}.png`) });
    };
    const holds = async (name, wanted) => {
      await page.waitForTimeout(150);
      const got = await box.inputValue();
      check(`${where}: ${name}`, got === wanted, JSON.stringify(got));
    };
    await reply.first().waitFor();
    await page.waitForTimeout(600);
    // Two messages and two replies.
    check(`${where}: Reply under each message`, (await reply.count()) === 4, await reply.count());

    await box.fill('');
    await press(reply.first());
    const quote = '> Please look at https://example.com/a now\n> and then **tell** me\n\n';
    await holds('quotes a short message whole', quote);
    const typing = await box.evaluate((el) => ({
      focused: document.activeElement === el,
      atEnd: el.selectionStart === el.value.length,
    }));
    check(
      `${where}: the cursor waits under the quote`,
      typing.focused && typing.atEnd,
      JSON.stringify(typing),
    );
    await page.keyboard.type('My answer');
    await snap('whole');
    await press(reply.nth(2));
    const six = LONG.split('\n').slice(0, 6);
    await holds(
      'a long message is quoted by its start, and what was typed stays',
      `${quote}My answer\n\n${six.map((l) => `> ${l}`).join('\n')} …\n\n`,
    );

    // Words marked by hand, across the link.
    await box.fill('Typed before');
    const words = page.locator('.sink-md p', { hasText: 'Please look at' }).first();
    await words.scrollIntoViewIfNeeded();
    const mark = () =>
      words.evaluate((el) => {
        const link = el.querySelector('a');
        const range = document.createRange();
        range.setStart(link.previousSibling, 'Please '.length);
        range.setEnd(link.nextSibling, ' now'.length);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
      });
    await mark();
    await marked.waitFor();
    const spot = await marked.boundingBox();
    const at = await words.boundingBox();
    if (!touch) {
      check(
        `${where}: the button is beside the words, not on them`,
        spot.y + spot.height <= at.y + 2 || spot.y >= at.y + 18,
        JSON.stringify({ spot, at }),
      );
      const centre = spot.x + spot.width / 2;
      check(
        `${where}: the button is over or under the words, not far off`,
        centre > at.x && centre < at.x + at.width,
        JSON.stringify({ spot, at }),
      );
    }
    const [replyBox, copyBox] = await Promise.all([
      reply.first().boundingBox(),
      page.getByRole('button', { name: 'Copy message' }).first().boundingBox(),
    ]);
    check(`${where}: Reply and Copy on one line`, Math.abs(replyBox.y - copyBox.y) < 1);
    if (touch) check(`${where}: big enough for a finger`, spot.height >= 44, spot.height);
    await snap('marked');
    await press(marked);
    await holds(
      'marked words are quoted exactly',
      'Typed before\n\n> look at https://example.com/a now\n\n',
    );
    check(`${where}: then the button goes`, (await marked.count()) === 0);

    await mark();
    await marked.waitFor();
    await page.evaluate(() => getSelection().removeAllRanges());
    await page.waitForTimeout(400);
    check(`${where}: no marked words, no button`, (await marked.count()) === 0);
    await box.fill('Not in the chat');
    await box.selectText();
    await page.waitForTimeout(400);
    check(`${where}: words marked in the message box are not for it`, (await marked.count()) === 0);
    await box.fill('');
  };

  const page = await desktop.newPage();
  const { layout } = await call('/bootstrap', undefined, 'GET');
  await call(
    '/layout',
    {
      layout: { ...layout, activeProjectId: projectId, activeSessionId: session.id },
      baseRevision: layout.revision,
      saveId: `rp${Date.now()}`,
    },
    'PUT',
  );
  await page.goto(base);
  await look(page, 'desktop', false);

  // Marking with the mouse: the button comes when the mouse is let go.
  const line = page.locator(`[data-turn-id="${firstTurn.id}"] [data-agent-message] p`).last();
  await line.scrollIntoViewIfNeeded();
  const b = await line.boundingBox();
  await page.mouse.move(b.x + 2, b.y + 8);
  await page.mouse.down();
  await page.mouse.move(b.x + 120, b.y + 8, { steps: 6 });
  await page.waitForTimeout(300);
  check('mouse: nothing while marking', (await page.locator('[data-reply-marked]').count()) === 0);
  await page.mouse.up();
  await page.locator('[data-reply-marked]').click();
  await page.waitForTimeout(150);
  const said = await page.locator('[data-sink-composer-input]').inputValue();
  check('mouse: quotes the marked words', /^> Fake answer\S* ?\S*.*\n\n$/.test(said), said);

  // Sent, the quote shows as a quote and the answer under it doesn't.
  await page.keyboard.type('And this is my answer');
  await page.keyboard.press('Enter');
  const sent = page.locator('.sink-md', { hasText: 'And this is my answer' }).first();
  await sent.waitFor();
  check('sent: the quote is one', (await sent.locator('blockquote').count()) === 1);
  check(
    'sent: the answer stands outside it',
    !(await sent.locator('blockquote').innerText()).includes('my answer'),
  );
  await settled(session.id, 3);

  const phone = await browser.newContext({
    ...devices['iPhone 15'],
    storageState: await desktop.storageState(),
  });
  // The phone starts on the same two messages.
  const { session: other } = await call('/sessions', {
    projectId,
    harnessId: 'claude',
    text: FIRST,
  });
  await settled(other.id, 1);
  await call(`/sessions/${other.id}/turns`, { text: LONG });
  await settled(other.id, 2);
  const phonePage = await phone.newPage();
  await phonePage.goto(`${base}/?phone-session=${other.id}`);
  await look(phonePage, 'phone', true);

  // iOS draws its own menu beside marked words, over the page (owner's screenshot, 2026-12-28: over the button too).
  // Chromium has no such menu, so its place is worked out: up to 70 over or under the words, the whole width.
  const button = phonePage.locator('[data-reply-marked]');
  const markPoint = (n) =>
    phonePage.evaluate((label) => {
      const walk = document.createTreeWalker(
        document.querySelector('.sink-phone-transcript'),
        NodeFilter.SHOW_TEXT,
      );
      while (walk.nextNode())
        if (walk.currentNode.textContent.trim() === label) {
          getSelection().selectAllChildren(document.body);
          const range = document.createRange();
          range.selectNodeContents(walk.currentNode);
          getSelection().removeAllRanges();
          getSelection().addRange(range);
          return;
        }
      throw new Error(`no ${label}`);
    }, `Point ${n} of my wishes`);
  const scrollTo = async (n, y) => {
    await phonePage.evaluate(
      ({ label, y: wanted }) => {
        const box = document.querySelector('.sink-phone-transcript');
        const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        while (walk.nextNode())
          if (walk.currentNode.textContent.trim() === label) {
            const range = document.createRange();
            range.selectNodeContents(walk.currentNode);
            box.scrollTop += range.getBoundingClientRect().top - wanted;
            return;
          }
      },
      { label: `Point ${n} of my wishes`, y },
    );
    await phonePage.waitForTimeout(300);
  };
  const places = async (name) => {
    await phonePage.waitForTimeout(400);
    const seen = await phonePage.evaluate(() => {
      const box = (el) => {
        const { top, bottom, left, right } = el.getBoundingClientRect();
        return { top, bottom, left, right };
      };
      const jump = document.querySelector('.sink-phone-jump-latest');
      return {
        button: box(document.querySelector('[data-reply-marked]')),
        words: box(getSelection().getRangeAt(0)),
        title: box(document.querySelector('.sink-phone-title-bar')),
        messageBox: box(
          document.querySelector('.sink-phone-dock-frame') ??
            document.querySelector('.sink-phone-message-box'),
        ),
        jump: jump && box(jump),
        width: innerWidth,
      };
    });
    const info = JSON.stringify(seen);
    const { button: b, words, jump } = seen;
    check(
      `phone, ${name}: clear of iOS's menu`,
      b.bottom <= words.top - 70 || b.top >= words.bottom + 70,
      info,
    );
    check(
      `phone, ${name}: inside the chat`,
      b.top >= seen.title.bottom && b.bottom <= seen.messageBox.top && b.right <= seen.width,
      info,
    );
    if (jump)
      check(
        `phone, ${name}: beside Jump to latest`,
        b.left >= jump.right || b.bottom <= jump.top,
        info,
      );
    if (process.env.SHOTS)
      await phonePage.screenshot({
        path: path.join(process.env.SHOTS, `reply-phone-${name.replaceAll(' ', '-')}.png`),
      });
    return seen;
  };
  await scrollTo(12, 250);
  await markPoint(12);
  await button.waitFor();
  const high = await places('words high up');
  check('phone: right above the message box', high.messageBox.top - high.button.bottom <= 13);
  await scrollTo(12, high.messageBox.top - 40);
  const low = await places('words low down');
  check('phone: then under the title bar', low.button.top - low.title.bottom <= 9);
  await button.tap();
  await phonePage.waitForTimeout(200);
  check(
    'phone: from there it quotes the words too',
    (await phonePage.locator('[data-sink-composer-input]').inputValue()) ===
      '> Point 12 of my wishes\n\n',
  );
  // The keyboard leaves about half the screen.
  const { width } = phonePage.viewportSize();
  await phonePage.setViewportSize({ width, height: 420 });
  await scrollTo(12, 75);
  await markPoint(12);
  await button.waitFor();
  await places('keyboard open, words high up');
  await scrollTo(12, 215);
  await places('keyboard open, words low down');

  // A waiting question stands on the message box; the button stays above it.
  await phonePage.setViewportSize({ width, height: 660 });
  await call(`/sessions/${other.id}/turns`, { text: 'approve' });
  await phonePage.locator('.sink-phone-dock-frame').waitFor();
  await scrollTo(12, 90);
  await markPoint(12);
  await button.waitFor();
  await places('question waiting');
  const onTop = await button.evaluate((el) => {
    const { left, top, width: w, height } = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(left + w / 2, top + height / 2));
  });
  check('phone, question waiting: nothing lies on the button', onTop);
} catch (err) {
  check('the test ran to its end', false, err instanceof Error ? err.message : String(err));
} finally {
  if (projectId) await desktop.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  await browser.close();
}
console.log(`Reply: ${checks} checks, ${failed} failed`);
if (failed) process.exitCode = 1;
