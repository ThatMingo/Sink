// Any agent asks any agent, part 1 (docs/WORK/ASK-ANY-AGENT-PLAN.md), as the owner sees it: one agent asks another
// through Sink's own tools, the helper chat stands in the list, its question comes to the owner, the answer goes back,
// and Stop on the boss stops the helper.
//   node --import tsx server/test/fake-server.ts /tmp/fk 3091   (fresh folder)
//   SINK_URL=http://127.0.0.1:3091 node web/test/helper-chats-browser.mjs
// Screenshots go to /tmp/helper-chats-*.png.
const playwright = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const { chromium, devices } = playwright;
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const failures = [];
let checks = 0;
const check = (name, ok, what = '') => {
  checks += 1;
  if (!ok) {
    failures.push(name);
    console.log(`FAIL ${name}: ${what}`);
  }
};
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);
const mark = `t${Date.now() % 100000}`;

try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.request.post(base + '/api/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
  const get = async (path) => (await ctx.request.get(base + path)).json();
  const projects = await get('/api/projects');
  const projectId = (projects.projects ?? projects).find((p) => p.name === 'demo-project')?.id;
  const ask = async (text) =>
    (
      await (
        await ctx.request.post(base + '/api/sessions', {
          data: { projectId, harnessId: 'claude', text },
        })
      ).json()
    ).session;
  const lastTurn = async (id) => (await get(`/api/sessions/${id}`)).turns?.at(-1);
  const until = async (what, look) => {
    for (let i = 0; i < 200; i++) {
      const found = await look();
      if (found) return found;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`Timed out waiting for ${what}`);
  };

  const page = await ctx.newPage();
  await page.goto(base);
  await page.waitForTimeout(1500);
  const list = page.locator('[aria-label="Projects and sessions"] [role=button]');
  const row = (text) => list.filter({ hasText: text }).first();

  // The boss asks; the helper's own question reaches the owner.
  const boss = await ask(`ask codex: approve ${mark}`);
  await row(`ask codex: approve ${mark}`).or(row('demo-project')).first().waitFor();
  if (!(await row(`ask codex: approve ${mark}`).isVisible())) await row('demo-project').click();
  const helperRow = list
    .filter({ hasText: new RegExp(`^(?!.*ask codex).*approve ${mark}`) })
    .first();
  // It stands folded under the chat that asked; the closed row says how it is.
  const fold = (text) =>
    page
      .locator('[aria-label="Projects and sessions"] [role=button]')
      .filter({ hasText: text })
      .locator('xpath=following-sibling::*[1][@data-sink-helpers]')
      .first();
  const bossText = `ask codex: approve ${mark}`;
  await fold(bossText).waitFor();
  check('folded at first', (await helperRow.count()) === 0);
  await fold(bossText)
    .getByRole('img', { name: /approval/i })
    .waitFor();
  const closedRow = await fold(bossText).innerText();
  check('closed row says how it is', /1 helper chat · 1 working/.test(closedRow), closedRow);
  await page.screenshot({ path: '/tmp/helper-chats-folded.png' });
  await fold(bossText).click();
  await helperRow.waitFor();
  await page.screenshot({ path: '/tmp/helper-chats-open.png' });
  await page.waitForTimeout(1200);
  await page.reload();
  await helperRow.waitFor();
  check('stays open after a reload', true);
  await helperRow.click();
  await fold(bossText).click();
  check('folds again', (await helperRow.count()) === 0);
  const approve = page.getByRole('button', { name: /^Approve\b/ }).first();
  await approve.waitFor();
  check('boss waits', (await lastTurn(boss.id)).status === 'running');
  await page.screenshot({ path: '/tmp/helper-chats-approval.png' });
  await approve.click();

  // Its answer goes back into the boss's reply.
  await until('the boss to end', async () => (await lastTurn(boss.id)).completedAt);
  await row(`ask codex: approve ${mark}`).click();
  await page.getByText('state: done').first().waitFor();
  check(
    'answer in the boss chat',
    (await lastTurn(boss.id)).answerText.includes(`Fake answer to: approve ${mark}`),
    (await lastTurn(boss.id)).answerText,
  );
  await page.screenshot({ path: '/tmp/helper-chats-answer.png' });

  // The name its agent gave a helper stands in the list, not the first words of its task.
  const naming = await ask(`ask codex as Level design: You are Worker 1 ${mark}`);
  await until('the naming boss to end', async () => (await lastTurn(naming.id)).completedAt);
  await fold(`ask codex as Level design: You are Worker 1 ${mark}`).click();
  const namedRow = list.filter({ hasText: /^(?!.*ask codex).*Level design/ }).first();
  await namedRow.waitFor();
  const namedText = await namedRow.innerText();
  check('named helper in the list', !namedText.includes('You are Worker'), namedText);
  await page.screenshot({ path: '/tmp/helper-chats-named.png' });
  await fold(`ask codex as Level design: You are Worker 1 ${mark}`).click();

  // Stop on the boss, pressed on screen, stops the helper.
  const second = await ask(`ask pi: long ${mark}`);
  await row(`ask pi: long ${mark}`).click();
  const helper = await until('the second helper', async () => {
    return (await get('/api/bootstrap')).sessions.find(
      (s) => s.helperOf?.sessionId === second.id && s.signs.working,
    );
  });
  await page
    .getByRole('button', { name: /^Stop\b/ })
    .first()
    .click();
  const stopped = await until('the helper to stop', async () => {
    const turn = await lastTurn(helper.id);
    return turn.completedAt && turn;
  });
  check('helper stopped', stopped.status === 'interrupted', stopped.status);
  await until('the boss to stop', async () => (await lastTurn(second.id)).completedAt);
  check('boss stopped', (await lastTurn(second.id)).status === 'interrupted');

  // The phone lists and opens a helper chat like any other.
  const phone = await browser.newContext({
    ...devices['iPhone 15'],
    storageState: await ctx.storageState(),
  });
  const small = await phone.newPage();
  await small.goto(base);
  await small.locator('.sink-phone-page').waitFor();
  const phoneRow = small
    .locator('.sink-phone-tree-session')
    .filter({ hasText: new RegExp(`^(?!.*ask codex).*approve ${mark}`) })
    .first();
  if (!(await phoneRow.isVisible().catch(() => false)))
    await small.locator('.sink-phone-tree-button', { hasText: 'demo-project' }).first().tap();
  const phoneFold = small
    .locator('.sink-phone-tree-session')
    .filter({ hasText: `ask codex: approve ${mark}` })
    .locator('xpath=following-sibling::*[1][contains(@class, "sink-phone-tree-helpers")]');
  await phoneFold.waitFor();
  check('phone folds helpers', (await phoneRow.count()) === 0);
  await small.screenshot({ path: '/tmp/helper-chats-phone-folded.png' });
  await phoneFold.tap();
  await phoneRow.waitFor();
  await small.screenshot({ path: '/tmp/helper-chats-phone-open.png' });
  await phoneRow.tap();
  await small.getByText('Fake answer to:').first().waitFor();
  check('phone shows the helper chat', true);
  await small.screenshot({ path: '/tmp/helper-chats-phone.png' });

  // Deleting the chat that asked: the question names its helpers, and takes them along only when told to.
  const helpersOf = async (id) =>
    (await get('/api/bootstrap')).sessions.filter((s) => s.helperOf?.sessionId === id).length;
  const openDelete = async (text) => {
    await row(text).click({ button: 'right' });
    await page.getByText('Delete', { exact: true }).click();
    await page.getByRole('dialog').waitFor();
  };
  const confirm = () =>
    page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  const gone = async (id) =>
    until('the chat to go', async () =>
      (await get('/api/bootstrap')).sessions.every((s) => s.id !== id),
    );
  await openDelete(`ask codex: approve ${mark}`);
  await page.getByRole('switch', { name: 'Also delete its 1 helper chat' }).click();
  await page.screenshot({ path: '/tmp/helper-chats-delete.png' });
  await confirm();
  await gone(boss.id);
  check('helpers deleted too', (await helpersOf(boss.id)) === 0);
  await openDelete(`ask pi: long ${mark}`);
  await confirm();
  await gone(second.id);
  // It stays as a normal chat: nothing marks it as a helper any more (PROJECTS-SESSIONS.md).
  const kept = (await get('/api/bootstrap')).sessions.find((s) => s.id === helper.id);
  check('helpers stay unless told', kept !== undefined);
  check('a kept helper is a normal chat', kept?.helperOf === null, JSON.stringify(kept?.helperOf));
  await list
    .filter({ hasText: new RegExp(`^(?!.*ask pi).*long ${mark}`) })
    .first()
    .waitFor();
  check('and stand in the list as normal chats', true);
} catch (err) {
  failures.push('run');
  console.log(`FAIL ${err.message}`);
} finally {
  await browser.close();
}
console.log(`Helper chats: ${checks} checks, ${failures.length} failed`);
if (failures.length) process.exitCode = 1;
