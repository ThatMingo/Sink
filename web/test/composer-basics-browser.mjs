// What a person does in the Composer all day, on the computer: Enter sends and Shift+Enter makes a new line, a waiting
// message is edited, steered or removed, Stop stops, Deny says no. When Sink was broken on purpose (2026-12-27), none of
// the browser tests noticed Shift+Enter sending the message, an edit of a waiting message that was lost, or a Steer that
// did nothing.
// Run against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/composer-basics-browser.mjs
import fs from 'node:fs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/composer-basics-shots';
fs.mkdirSync(shots, { recursive: true });
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};
const waitUntil = async (test, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await test()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
};

const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const json = async (request) => (await request).json();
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
  const boot = await json(page.request.get(`${base}/api/bootstrap`));
  const projectId = boot.projects.find((p) => p.name === 'demo-project').id;
  const { session } = await json(
    page.request.post(`${base}/api/sessions`, {
      data: { projectId, harnessId: 'codex', text: 'composer basics' },
    }),
  );
  const chat = () => json(page.request.get(`${base}/api/sessions/${session.id}`));
  const sent = async () => (await chat()).turns.map((t) => t.userMessage.text);
  const waiting = async () => (await chat()).session.queuedMessages.map((q) => q.text);
  const last = async () => (await chat()).turns.at(-1);
  const rows = page.locator('[aria-label="Projects and sessions"] [role=button]');
  await rows.filter({ hasText: 'demo-project' }).first().click();
  await rows.filter({ hasText: 'composer basics' }).first().click();
  await waitUntil(async () => (await last()).status === 'completed');
  const box = page.locator('textarea').first();
  await box.waitFor();
  /** Types a message and presses Enter once Sink is ready for it: until the one before has arrived, Enter waits. */
  const say = async (text, button = 'Send') => {
    await box.fill(text);
    await page.locator(`button[aria-label="${button}"]:not([disabled])`).waitFor();
    await box.press('Enter');
  };

  // Enter and Shift+Enter.
  await box.click();
  await page.keyboard.type('the first line');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('the second line');
  await page.waitForTimeout(500);
  check(
    'Shift+Enter makes a new line',
    (await box.inputValue()) === 'the first line\nthe second line',
    JSON.stringify(await box.inputValue()),
  );
  check('and sends nothing', (await sent()).length === 1, JSON.stringify(await sent()));
  await page.keyboard.press('Enter');
  check(
    'Enter sends both lines',
    await waitUntil(async () => (await sent()).at(-1) === 'the first line\nthe second line'),
    JSON.stringify(await sent()),
  );
  check('and the box is empty', await waitUntil(async () => (await box.inputValue()) === ''));
  await waitUntil(async () => (await last()).status === 'completed');

  // Messages that wait while the agent works.
  await say('work long');
  await waitUntil(async () => (await last()).status === 'running');
  for (const text of ['wait one', 'wait two', 'wait three']) {
    await say(text, 'Queue');
    check(`"${text}" waits`, await waitUntil(async () => (await waiting()).at(-1) === text));
  }
  await page.screenshot({ path: `${shots}/1-queue.png` });
  await page.getByRole('button', { name: 'wait one', exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(', and more');
  await page.keyboard.press('Enter');
  check(
    'an edit of a waiting message is kept, and only of that one',
    await waitUntil(
      async () => (await waiting()).join('|') === 'wait one, and more|wait two|wait three',
    ),
    (await waiting()).join('|'),
  );
  check(
    'and shows',
    await waitUntil(() =>
      page.getByRole('button', { name: 'wait one, and more', exact: true }).isVisible(),
    ),
  );
  // Several lines, in a message that waits: they stay, and Shift+Enter makes one more.
  const lines = 'wait four\n\n- a\n- b';
  await say(lines, 'Queue');
  await waitUntil(async () => (await waiting()).at(-1) === lines);
  await page.getByRole('button', { name: 'wait four' }).click();
  const field = page.getByRole('textbox', { name: 'Edit queued message' });
  check(
    'a waiting message of several lines opens with all of them',
    (await field.inputValue()) === lines,
    JSON.stringify(await field.inputValue()),
  );
  check(
    'and all of them show',
    await field.evaluate((el) => el.scrollHeight <= el.clientHeight + 1 && el.clientHeight > 70),
  );
  await page.keyboard.type('!');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('- c');
  await page.screenshot({ path: `${shots}/3-edit-several-lines.png` });
  await page.keyboard.press('Enter');
  check(
    'and a change keeps the line breaks',
    await waitUntil(async () => (await waiting()).at(-1) === `${lines}!\n- c`),
    JSON.stringify((await waiting()).at(-1)),
  );
  await page.getByRole('button', { name: 'wait four' }).click();
  await page.keyboard.type(' not this');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  check('Escape changes nothing', (await waiting()).at(-1) === `${lines}!\n- c`);
  await page.getByRole('button', { name: 'Remove from queue' }).last().click();
  await waitUntil(async () => (await waiting()).length === 3);
  await page.getByRole('button', { name: 'Remove from queue' }).nth(1).click();
  check(
    'Remove takes that one away',
    await waitUntil(async () => (await waiting()).join('|') === 'wait one, and more|wait three'),
    (await waiting()).join('|'),
  );
  await page.getByRole('button', { name: 'Steer agent with this message' }).first().click();
  check(
    'Steer gives the message to the running reply',
    await waitUntil(async () => {
      const turn = await last();
      const steered = turn.workItems.filter((i) => i.type === 'steer').map((i) => i.text);
      return turn.status === 'running' && steered.join('|') === 'wait one, and more';
    }),
    JSON.stringify((await last()).workItems),
  );
  check('and takes it from the queue', (await waiting()).join('|') === 'wait three');
  await page.screenshot({ path: `${shots}/2-steered.png` });

  // Stop.
  await page.getByRole('button', { name: 'Remove from queue' }).first().click();
  await waitUntil(async () => (await waiting()).length === 0);
  const stopped = (await last()).id;
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  check(
    'Stop stops the reply',
    await waitUntil(async () =>
      (await chat()).turns.some((t) => t.id === stopped && t.status === 'interrupted'),
    ),
    (await last()).status,
  );

  // Approve and Deny.
  for (const [button, wanted] of [
    ['Deny', 'deny'],
    ['Approve', 'allow'],
  ]) {
    await say(`please approve this, ${button}`);
    const [answer] = await Promise.all([
      page.waitForRequest((r) => /\/approvals\/.+\/resolve$/.test(r.url())),
      page.locator('.sink-approval-actions button', { hasText: button }).first().click(),
    ]);
    const said = answer.postDataJSON().optionId;
    check(`${button} says "${wanted}" to the agent`, said === wanted, said);
    check(
      'and the reply goes on',
      await waitUntil(async () => (await last()).status === 'completed'),
    );
  }
  check('no errors on the page', errors.length === 0, errors.join('\n'));
} catch (err) {
  failed += 1;
  console.log(`FAIL ${err}`);
  await page.screenshot({ path: `${shots}/failed.png` });
} finally {
  await browser.close();
}
console.log(`Composer basics: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
