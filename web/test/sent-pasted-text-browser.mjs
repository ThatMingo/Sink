// Pasted text in a sent message shows its words in the bubble, exactly as pasted, on the desktop and the phone, also in
// a message steered into a turn, with Work open and folded (CHAT.md "Composer", issue 154; owner, 2026-12-25). A very
// long one shows its start, and Show more opens the rest without moving the chat. Also what the message box turns into
// a card.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/sent-pasted-text-browser.mjs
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
const words = (what, count) =>
  Array.from(
    { length: count },
    (_, i) => `${what} line ${i + 1}:  <b>as typed</b> **stars** __init__`,
  )
    .join('\n')
    .replace('line 2:', 'line 2:\n# not a heading\n');
const SHORT = words('Short', 40);
const LONG = words('Sent', 200);
const STEERED = words('Steered', 200);
const HUGE = words('Huge', 12_000);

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
const seen = (locator) =>
  locator.waitFor({ timeout: 4000 }).then(
    () => true,
    () => false,
  );
let projectId = null;
try {
  await call('/auth/login', { username: 'admin', password: 'test-pass-secret-123' });
  const { project } = await call('/projects', { mode: 'new', name: `Pasted ${Date.now()}` });
  projectId = project.id;
  const upload = async (textContent) =>
    (await call('/attachments', { name: 'Pasted text', textContent })).attachment;
  const short = await upload(SHORT);
  const long = await upload(LONG);
  const steered = await upload(STEERED);
  // Over 512 KB the message doesn't hold the words: they are read from the server.
  const huge = await upload(HUGE);
  check('a huge paste comes without its words', huge.textContent === undefined);
  const { session } = await call('/sessions', {
    projectId,
    harnessId: 'claude',
    text: 'Work long on this',
    attachments: [short, long, huge],
  });
  await new Promise((r) => setTimeout(r, 1200));
  await call(`/sessions/${session.id}/steer`, { text: 'And mind this', attachments: [steered] });

  const look = async (page, shot) => {
    page.setDefaultTimeout(8000);
    const paste = (att) => page.locator(`[data-pasted-text="${att.id}"]`);
    const shown = (att) =>
      paste(att)
        .locator('> div')
        .first()
        .evaluate((el) => el.textContent);
    const top = (locator) => locator.evaluate((el) => el.getBoundingClientRect().top);
    const snap = async (name) => {
      if (process.env.SHOTS)
        await page.screenshot({ path: path.join(process.env.SHOTS, `paste-${shot}-${name}.png`) });
    };
    await page.locator('[data-steer-message]').first().waitFor();
    check(`${shot}: a prompt shows in full, as pasted`, (await shown(short)) === SHORT);
    check(`${shot}: nothing to open on it`, (await paste(short).getByRole('button').count()) === 0);
    check(
      `${shot}: never read as Markdown`,
      (await paste(short).locator('b, strong, h1').count()) === 0,
    );
    check(
      `${shot}: the typed words come first`,
      await page
        .getByText('Work long on this', { exact: true })
        .last()
        .evaluate(
          (el, id) =>
            Boolean(
              el.compareDocumentPosition(document.querySelector(`[data-pasted-text="${id}"]`)) & 4,
            ),
          short.id,
        ),
    );
    await paste(short).scrollIntoViewIfNeeded();
    await snap('short');

    for (const [name, att, text] of [
      ['sent', long, LONG],
      ['steered', steered, STEERED],
    ]) {
      check(
        `${shot}, ${name}: shows its first lines`,
        (await shown(att)) === text.split('\n').slice(0, 20).join('\n'),
      );
      const button = paste(att).getByRole('button');
      check(
        `${shot}, ${name}: says how long it is`,
        (await button.innerText()) === 'Show more · 202 lines',
        await button.innerText(),
      );
      await button.scrollIntoViewIfNeeded();
      await snap(`${name}-start`);
      // Pointer down and up on the button itself, so the test's own scrolling doesn't count as the chat moving.
      const before = await top(paste(att));
      await button.evaluate((el) => el.click());
      check(`${shot}, ${name}: shows all of it`, (await shown(att)) === text);
      await page.waitForTimeout(400);
      const moved = (await top(paste(att))) - before;
      check(`${shot}, ${name}: Show more moves nothing`, Math.abs(moved) <= 1, `${moved}`);
      await snap(`${name}-all`);
      await button.scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      const at = await top(button);
      await button.evaluate((el) => el.click());
      await page.waitForTimeout(400);
      const jumped = (await top(button)) - at;
      check(
        `${shot}, ${name}: Show less keeps the button in place`,
        Math.abs(jumped) <= 1,
        `${jumped}`,
      );
      check(
        `${shot}, ${name}: and shows the first lines again`,
        (await shown(att)) === text.split('\n').slice(0, 20).join('\n'),
      );
    }

    const button = paste(huge).getByRole('button');
    check(
      `${shot}, huge: shows its name and size`,
      /Pasted text\s*Show more · [\d.]+ KB/.test(await paste(huge).innerText()),
      await paste(huge).innerText(),
    );
    await page.route('**/api/attachments/**', (route) => route.abort(), { times: 1 });
    await button.click();
    check(
      `${shot}, huge: says when it can't be read`,
      await seen(paste(huge).getByText('Couldn’t open this pasted text.')),
    );
    await button.click();
    await paste(huge).getByRole('button', { name: 'Show less' }).waitFor();
    check(`${shot}, huge: a second try shows all of it`, (await shown(huge)) === HUGE);
    await button.click();
  };

  const page = await desktop.newPage();
  await page.goto(base);
  await page.locator('[data-sink-main-area]').waitFor();
  const openOnDesktop = async (activeSessionId) => {
    const { layout } = await call('/bootstrap', undefined, 'GET');
    await page.goto('about:blank');
    await call(
      '/layout',
      {
        layout: { ...layout, activeProjectId: projectId, activeSessionId },
        baseRevision: layout.revision,
        saveId: `sp${Date.now()}`,
      },
      'PUT',
    );
    await page.goto(base);
  };
  await openOnDesktop(session.id);
  await look(page, 'desktop');

  // The message box: what stays text and what becomes a card.
  const field = page.locator('textarea').last();
  const pasteInto = (text) =>
    field.evaluate((el, value) => {
      const data = new DataTransfer();
      data.setData('text/plain', value);
      return el.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
    }, text);
  await field.click();
  check('25 lines stay text in the message box', await pasteInto(Array(25).fill('a').join('\n')));
  check('2,000 characters stay text in the message box', await pasteInto('a'.repeat(2000)));
  check('26 lines become a card', !(await pasteInto(Array(26).fill('a').join('\n'))));
  check('the card says how long it is', await seen(page.getByText('26 lines', { exact: true })));

  const phone = await browser.newContext({
    ...devices['iPhone 15'],
    storageState: await desktop.storageState(),
  });
  const phonePage = await phone.newPage();
  await phonePage.goto(`${base}/?phone-session=${session.id}`);
  await look(phonePage, 'phone');

  // Work folds when the turn ends; the steered message stays, with its pasted text.
  await call(`/sessions/${session.id}/interrupt`, {});
  await page.waitForTimeout(1500);
  await page.reload();
  await look(page, 'desktop folded');

  // While the chat follows a reply, Show more stops following: the next words don't pull the text away.
  for (const [name, on] of [
    ['desktop', page],
    ['phone', phonePage],
  ]) {
    const { session: working } = await call('/sessions', {
      projectId,
      harnessId: 'claude',
      text: 'Work long again',
      attachments: [long],
    });
    if (on === phonePage) await on.goto(`${base}/?phone-session=${working.id}`);
    else await openOnDesktop(working.id);
    const box = on.locator(`[data-pasted-text="${long.id}"]`);
    await box.waitFor();
    await on.waitForTimeout(1500);
    const top = () => box.evaluate((el) => el.getBoundingClientRect().top);
    const before = await top();
    await box.getByRole('button', { name: /Show more/ }).click();
    await call(`/sessions/${working.id}/steer`, { text: 'One more thing', attachments: [] });
    await on.getByText('One more thing').first().waitFor();
    await on.waitForTimeout(500);
    const moved = (await top()) - before;
    check(`${name}: Show more while a reply comes in moves nothing`, Math.abs(moved) <= 1, moved);
    await on.getByRole('button', { name: 'Jump to latest' }).click();
    await on.waitForTimeout(1200);
    check(`${name}: Jump to latest goes back to the end`, (await top()) < before - 500);
    await call(`/sessions/${working.id}/interrupt`, {});
  }
} catch (err) {
  check('the test ran to its end', false, err instanceof Error ? err.message : String(err));
} finally {
  if (projectId) await desktop.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  await browser.close();
}
console.log(`Sent pasted text: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
