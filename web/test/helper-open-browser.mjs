// Any agent asks any agent, part 4b (docs/WORK/ASK-ANY-AGENT-PLAN.md): the asking step in Work opens the helper's chat,
// while it works and after, on the desktop and the phone; and Settings → Harnesses says who may ask, who may be asked,
// a helper's model and how many at once.
//   node --import tsx server/test/fake-server.ts /tmp/fk 3091   (fresh folder)
//   SINK_URL=http://127.0.0.1:3091 node web/test/helper-open-browser.mjs
// Screenshots go to /tmp/helper-open-*.png.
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
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
  });
  ctx.setDefaultTimeout(8000);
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
    for (let i = 0; i < 300; i++) {
      const found = await look();
      if (found) return found;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`Timed out waiting for ${what}`);
  };
  const saved = async () => (await get('/api/settings')).harnesses.asking;

  const page = await ctx.newPage();
  await page.goto(base);
  await page.waitForTimeout(1500);
  const list = page.locator('[aria-label="Projects and sessions"] [role=button]');
  const row = (text) => list.filter({ hasText: text }).first();
  const boss = await ask(`ask codex: approve ${mark}`);
  await row(`ask codex: approve ${mark}`).or(row('demo-project')).first().waitFor();
  if (!(await row(`ask codex: approve ${mark}`).isVisible())) await row('demo-project').click();
  await row(`ask codex: approve ${mark}`).click();

  // While the helper works, the running step leads to its chat, where its question waits.
  const open = page.getByRole('button', { name: 'Open chat' });
  await open.first().waitFor();
  await page.screenshot({ path: '/tmp/helper-open-working.png' });
  check('the boss chat is on screen', !(await page.getByText('Approve', { exact: true }).count()));
  await open.first().click();
  const approve = page.getByRole('button', { name: /^Approve\b/ }).first();
  await approve.waitFor();
  check('opens the working helper', true);
  await approve.click();
  await until('the boss to end', async () => (await lastTurn(boss.id)).completedAt);

  // Afterwards the finished step still does.
  await row(`ask codex: approve ${mark}`).click();
  await page.getByText('state: done').first().waitFor();
  if (!(await open.first().isVisible()))
    await page
      .getByRole('button', { name: /^Ran \d+ tools?/ })
      .first()
      .click();
  await open.first().waitFor();
  await page.screenshot({ path: '/tmp/helper-open-done.png' });
  await open.last().click();
  await page.getByText(`Fake answer to: approve ${mark}`).first().waitFor();
  check('opens the finished helper', (await page.getByText('state: done').count()) === 0);

  // And back to the chat that asked, which has no such way itself.
  const back = page.getByRole('button', { name: 'Back to chat' });
  await page.screenshot({ path: '/tmp/helper-open-back.png' });
  check(
    'says who asked',
    await page.getByText(`Asked by “ask codex: approve ${mark}”`).isVisible(),
  );
  // In one row with Find and the Tile's x, also in a narrow window with a long name, and Find opens under it.
  const inRow = async (what) => {
    const find = page.getByRole('button', { name: /^Find in chat/ });
    const [b, t, f, x] = await Promise.all(
      [
        back,
        page.locator('[data-sink-back-to-chat] span[title]'),
        find,
        page.getByRole('button', { name: 'Close Chat' }),
      ].map((l) => l.boundingBox()),
    );
    const middle = (r) => r.y + r.height / 2;
    check(
      `one row, ${what}`,
      [b, t, f].every((r) => Math.abs(middle(r) - middle(x)) <= 1) &&
        t.width > 40 &&
        b.x + b.width <= t.x &&
        t.x + t.width <= f.x &&
        f.x + f.width <= x.x,
      JSON.stringify({ b, t, f, x }),
    );
  };
  await inRow('wide');
  await page.setViewportSize({ width: 640, height: 900 });
  await page.waitForTimeout(400);
  await inRow('narrow');
  await page.screenshot({ path: '/tmp/helper-open-back-narrow.png' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: /^Find in chat/ }).click();
  const field = await page.getByPlaceholder('Find in chat…').boundingBox();
  const row0 = await page.locator('[data-sink-back-to-chat]').boundingBox();
  check(
    'Find opens under the row',
    field.y >= row0.y + row0.height,
    JSON.stringify({ field, row0 }),
  );
  await page.getByRole('button', { name: 'Close find' }).click();
  await back.click();
  await page.getByText('state: done').first().waitFor();
  check('back in the chat that asked', (await back.count()) === 0);

  // Settings → Harnesses.
  const openSettings = async (on) => {
    await on.getByRole('button', { name: 'Settings', exact: true }).first().click();
    await on.getByRole('dialog').waitFor();
    await on
      .getByRole('dialog')
      .getByRole('button', { name: 'Harnesses', exact: true })
      .first()
      .click();
  };
  await openSettings(page);
  const dialog = page.getByRole('dialog').first();
  await dialog.getByText('Helpers at once for one chat').waitFor();
  await page.screenshot({ path: '/tmp/helper-open-settings.png' });
  await page.locator('#setting-helpers-per-chat button').first().click();
  await page
    .getByRole('menuitem', { name: '2', exact: true })
    .or(page.getByRole('option', { name: '2', exact: true }))
    .or(page.locator('#setting-helpers-per-chat').getByText('2', { exact: true }))
    .first()
    .click();
  await until('the number to be saved', async () => (await saved()).perChat === 2);
  check('number saved', true);
  await dialog.getByRole('button', { name: 'Expand Claude Code' }).click();
  await dialog.getByRole('button', { name: 'Expand Codex' }).click();
  await dialog.getByRole('switch', { name: 'Claude Code can ask other agents' }).click();
  await until('the switch to be saved', async () => (await saved()).mayNotAsk.includes('claude'));
  const codex = page.locator('[data-sink-asking="codex"]');
  await codex.scrollIntoViewIfNeeded();
  await codex.getByText('Same as a new chat').first().click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: '/tmp/helper-open-model.png' });
  const model = (await get('/api/bootstrap')).capabilities.codex.models.at(-1);
  await codex
    .getByText(model.label || model.id, { exact: true })
    .last()
    .click();
  await until('the model to be saved', async () => (await saved()).models.codex === model.id);
  const modeLine = codex.getByText('Default permission mode when asked');
  await modeLine.locator('..').getByRole('button').click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: '/tmp/helper-open-mode.png' });
  await codex.getByText('Never', { exact: true }).last().click();
  await until(
    'the permission mode to be saved',
    async () => (await saved()).permissionModes.codex?.codexAskPolicy === 'never',
  );
  check(
    'Codex has a line for its sandbox',
    await codex.getByText('Default sandbox when asked').isVisible(),
  );
  await page.screenshot({ path: '/tmp/helper-open-card.png' });
  const codexMode = (name) => async () => {
    await modeLine.locator('..').getByRole('button').click();
    await codex.getByText(name, { exact: true }).last().click();
  };
  await codexMode('Same as the main chat')();
  await until('the main chat to be saved', async () =>
    (await saved()).likeMainChat.includes('codex'),
  );
  await codex.getByText('Default sandbox when asked').waitFor({ state: 'detached' });
  check(
    'one choice for the sandbox too, and the chosen mode is kept',
    (await saved()).permissionModes.codex?.codexAskPolicy === 'never',
  );
  await page.screenshot({ path: '/tmp/helper-open-main-chat.png' });
  const bossOf = async (piPermissions) => {
    const made = await ctx.request.post(base + '/api/sessions', {
      data: {
        projectId,
        harnessId: 'pi',
        text: `ask codex: hey ${mark}`,
        permissionModes: { piPermissions },
      },
    });
    const { id } = (await made.json()).session;
    await until('the chat to end', async () => (await lastTurn(id)).completedAt);
    return (await get('/api/bootstrap')).sessions.find((s) => s.helperOf?.sessionId === id)
      ?.permissionModes;
  };
  const free = await bossOf('allow');
  check(
    'a free main chat has a free helper',
    free?.codexAskPolicy === 'never',
    JSON.stringify(free),
  );
  const strict = await bossOf('rules');
  check(
    'one that asks has one that asks',
    strict?.codexAskPolicy === 'untrusted',
    JSON.stringify(strict),
  );
  await codexMode('Never')();
  await until('the own mode again', async () => (await saved()).likeMainChat.length === 0);
  await page.keyboard.press('Escape');

  // It holds: Claude Code is refused now, Pi isn't, and its helper runs on the chosen model.
  const refused = await ask(`ask codex: hello ${mark}`);
  await until('the refused chat to end', async () => (await lastTurn(refused.id)).completedAt);
  check(
    'a harness turned off is refused, and asks nobody',
    (await lastTurn(refused.id)).answerText.includes('turned off asking other agents') &&
      !(await get('/api/bootstrap')).sessions.some((s) => s.helperOf?.sessionId === refused.id),
    (await lastTurn(refused.id)).answerText,
  );
  const pi = (
    await (
      await ctx.request.post(base + '/api/sessions', {
        data: { projectId, harnessId: 'pi', text: `ask codex: hi ${mark}` },
      })
    ).json()
  ).session;
  await until('the Pi chat to end', async () => (await lastTurn(pi.id)).completedAt);
  const helper = (await get('/api/bootstrap')).sessions.find(
    (s) => s.helperOf?.sessionId === pi.id,
  );
  check('helper on the chosen model', helper?.model === model.id, helper?.model);
  check(
    'helper in the chosen permission mode',
    helper?.permissionModes?.codexAskPolicy === 'never',
    JSON.stringify(helper?.permissionModes),
  );

  // The phone.
  const phone = await browser.newContext({
    ...devices[process.env.PHONE ?? 'iPhone 15'],
    storageState: await ctx.storageState(),
  });
  phone.setDefaultTimeout(8000);
  const small = await phone.newPage();
  await small.goto(base);
  await small.locator('.sink-phone-page').waitFor();
  const phoneBoss = small
    .locator('.sink-phone-tree-session')
    .filter({ hasText: `ask codex: approve ${mark}` })
    .first();
  await small.waitForTimeout(1000);
  if (!(await phoneBoss.isVisible()))
    await small.locator('.sink-phone-tree-button', { hasText: 'demo-project' }).first().tap();
  await phoneBoss.tap();
  await small.getByText('state: done').first().waitFor();
  const phoneOpen = small.getByRole('button', { name: 'Open chat' });
  if (!(await phoneOpen.first().isVisible()))
    await small
      .getByRole('button', { name: /^Ran \d+ tools?/ })
      .first()
      .tap();
  await phoneOpen.first().waitFor();
  await small.waitForTimeout(500);
  await small.screenshot({ path: '/tmp/helper-open-phone.png' });
  const box = await phoneOpen.first().boundingBox();
  const width = small.viewportSize().width;
  check('phone button fits', box.x + box.width <= width, JSON.stringify(box));
  await phoneOpen.first().tap();
  await small.getByText(`Fake answer to: approve ${mark}`).first().waitFor();
  check('phone opens the helper', (await small.getByText('state: done').count()) === 0);
  await small.screenshot({ path: '/tmp/helper-open-phone-back.png' });
  check(
    'phone: says who asked',
    await small.getByText(`Asked by “ask codex: approve ${mark}”`).isVisible(),
  );
  await small.getByRole('button', { name: 'Back to the chat that asked' }).tap();
  await small.getByText('state: done').first().waitFor();
  check('phone: back in the chat that asked', true);
  await small.getByRole('button', { name: 'Back', exact: true }).tap();
  await phoneBoss.waitFor();
  check('phone: from there to the list', true);

  // Restore defaults brings back what is allowed at first.
  await ctx.request.patch(base + '/api/settings', {
    data: {
      harnesses: {
        asking: {
          mayNotAsk: [],
          mayNotBeAsked: [],
          models: {},
          permissionModes: {},
          likeMainChat: [],
          perChat: 4,
          perProject: 8,
        },
      },
    },
  });
} catch (err) {
  failures.push('run');
  console.log(`FAIL ${err.message}`);
} finally {
  await browser.close();
}
console.log(`Helper chats, open and settings: ${checks} checks, ${failures.length} failed`);
if (failures.length) process.exitCode = 1;
