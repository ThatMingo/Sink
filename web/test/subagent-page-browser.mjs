// A page for a subagent (docs/WORK/ASK-ANY-AGENT-PLAN.md, part 5; CHAT.md "Agent reply"): it opens from the subagent's
// row in Work and from its card in Agent Activity, follows it while it works, and leads back to the chat as it was.
//   SINK_FAKE_SUBAGENT_STEP_MS=2500 node --import tsx server/test/fake-server.ts /tmp/fk 3091   (fresh folder)
//   SINK_URL=http://127.0.0.1:3091 node web/test/subagent-page-browser.mjs      (after npm run build)
// Screenshots go to /tmp/subagent-page-*.png.
import { dropPanelOnMainEdge } from '../../shared/dist/index.js';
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
const task = 'Report every signal they connect';
const report = 'The lobby screen connects four signals and the draft UI connects two.';

try {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
  });
  ctx.setDefaultTimeout(10000);
  const { request } = ctx;
  await request.post(base + '/api/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
  const boot = async () => (await request.get(base + '/api/bootstrap')).json();
  const start = await boot();
  const projectId = start.projects.find((p) => p.name === 'demo-project').id;
  const ask = async (text) =>
    (
      await (
        await request.post(base + '/api/sessions', {
          data: { projectId, harnessId: 'claude', text, model: 'mac/demo' },
        })
      ).json()
    ).session.id;
  await ask('delegate this');
  const other = await ask('hello there');
  // Agent Activity beside the Chat.
  const saved = (await boot()).layout;
  const put = await request.put(base + '/api/layout', {
    data: {
      layout: {
        ...dropPanelOnMainEdge(saved, 'agent-activity', 'right'),
        activeProjectId: projectId,
        activeSessionId: other,
      },
      baseRevision: saved.revision,
      saveId: `subagent-${Date.now()}`,
    },
  });
  check('Agent Activity shown', put.ok(), String(put.status()));

  const page = await ctx.newPage();
  await page.goto(base);
  const sub = page.locator('[data-sink-subagent-page]');
  // Its card, from another chat, opens the page over its own chat.
  await page
    .getByRole('region', { name: 'Agent Activity' })
    .or(page.locator('[aria-label="Agent Activity"]'))
    .getByRole('button', { name: /general-purpose/ })
    .first()
    .click();
  await sub.waitFor();
  check('card opens the page', await sub.getByText(task).isVisible());
  check('says it works', await sub.getByText('This subagent is working').isVisible());
  check('no field to write in', (await sub.locator('textarea, [contenteditable]').count()) === 0);
  await sub.getByText('theme.tres').first().waitFor();
  check('its work comes in live', true);
  const model = page
    .locator('[data-subagent-model]')
    .filter({ hasText: 'mac/demo', visible: true });
  check('page and card say its model while it works', (await model.count()) === 2);
  const own = page
    .locator('[aria-label="Working"] button')
    .filter({ hasNotText: 'general-purpose' })
    .first();
  const ownText = await own.innerText();
  check("the chat's own card names its model", ownText.includes('mac/demo'), ownText);
  check('not the harness the icon shows', !ownText.includes('Claude Code'), ownText);
  await page.screenshot({ path: '/tmp/subagent-page-working.png' });
  await sub.getByText(report).waitFor();
  await sub.getByText(/^Finished/).waitFor();
  check('its last message stands once', (await sub.getByText(report).count()) === 1);
  check('no "launched" as its report', (await sub.getByText('Async agent').count()) === 0);
  await page.screenshot({ path: '/tmp/subagent-page-done.png' });

  // The Tile's x stays in reach, in one row with the way back.
  const tileX = page.getByRole('button', { name: 'Close Chat' });
  const xOnTop = await tileX.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  });
  const [xBox, backBox] = await Promise.all([
    tileX.boundingBox(),
    sub.getByRole('button', { name: 'Back to chat' }).boundingBox(),
  ]);
  const apart = xBox.y + xBox.height / 2 - backBox.y - backBox.height / 2;
  check('the x is in reach, in one row', xOnTop && Math.abs(apart) <= 1, `${xOnTop} ${apart}`);

  // Back to the chat, then again from its row in Work.
  await sub.getByRole('button', { name: 'Back to chat' }).click();
  check('back shows the chat', (await sub.count()) === 0);
  await page.getByText('The subagent finished reading both files.').first().waitFor();
  const openRow = page.getByRole('button', { name: 'Open', exact: true });
  if (!(await openRow.count())) {
    for (const fold of await page.getByRole('button', { name: /subagent|Thought/i }).all())
      if (!(await openRow.count())) await fold.click();
  }
  await openRow.first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: '/tmp/subagent-page-row.png' });
  const rowModel = page.locator('[data-step-id] [data-subagent-model]').first();
  const whole = await rowModel.evaluate((el) => el.scrollWidth <= el.clientWidth);
  check('row says the model, not cut off', (await rowModel.isVisible()) && whole);
  await openRow.first().click();
  await sub.waitFor();
  check('row opens the page', true);
  const work = sub.getByRole('button', { name: /^(Ran|Read|Thought)/ }).first();
  await work.click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: '/tmp/subagent-page-unfolded.png' });

  // Another chat closes it, and coming back shows the chat.
  const list = page.locator('[aria-label="Projects and sessions"] [role=button]');
  if (!(await list.filter({ hasText: 'hello there' }).count()))
    await list.filter({ hasText: 'demo-project' }).first().click();
  await list.filter({ hasText: 'hello there' }).first().click();
  await page.getByText('Fake answer to: hello there').first().waitFor();
  await list.filter({ hasText: 'delegate this' }).first().click();
  await page.getByText('The subagent finished reading both files.').first().waitFor();
  check('another chat closes it', (await sub.count()) === 0);

  // The phone.
  const phone = await browser.newContext({
    ...devices[process.env.PHONE ?? 'iPhone 15'],
    storageState: await ctx.storageState(),
  });
  phone.setDefaultTimeout(10000);
  const small = await phone.newPage();
  await small.goto(base);
  const row = small
    .locator('.sink-phone-tree-session')
    .filter({ hasText: 'delegate this' })
    .first();
  await small.waitForTimeout(1000);
  if (!(await row.isVisible()))
    await small.locator('.sink-phone-tree-button', { hasText: 'demo-project' }).first().tap();
  await row.tap();
  await small.getByText('The subagent finished reading both files.').first().waitFor();
  const smallOpen = small.getByRole('button', { name: 'Open', exact: true });
  for (const fold of await small.getByRole('button', { name: /subagent|Thought/i }).all())
    if (!(await smallOpen.count())) await fold.tap();
  await small.screenshot({ path: '/tmp/subagent-page-phone-row.png' });
  check(
    'phone: the narrow row keeps its room for the task',
    !(await small.locator('[data-step-id] [data-subagent-model]').first().isVisible()),
  );
  await smallOpen.first().tap();
  const smallSub = small.locator('[data-sink-subagent-page]');
  await smallSub.getByText(report).waitFor();
  check('phone: says its model', /mac\/demo/.test(await smallSub.locator('header').innerText()));
  await small.waitForTimeout(300);
  await small.screenshot({ path: '/tmp/subagent-page-phone.png' });
  const [arrow, title] = await Promise.all([
    smallSub.getByRole('button', { name: 'Back to the chat' }).boundingBox(),
    smallSub.locator('.sink-phone-session-title').boundingBox(),
  ]);
  check(
    'phone: the title stands beside the arrow',
    title.x > arrow.x && title.y < arrow.y + arrow.height,
  );
  // As in the chat: the words go on behind the header's glass.
  const glass = await smallSub.evaluate((el) => ({
    blur: getComputedStyle(el, '::before').backdropFilter,
    header: getComputedStyle(el.querySelector('header')).backgroundColor,
    under: el.querySelector('.sink-phone-scroll-under-title').getBoundingClientRect().top,
    top: el.getBoundingClientRect().top,
  }));
  check(
    'phone: the top is glass',
    glass.blur.startsWith('blur(') &&
      glass.header === 'rgba(0, 0, 0, 0)' &&
      glass.under <= glass.top,
    JSON.stringify(glass),
  );
  await smallSub.locator('.sink-phone-scroll-under-title').evaluate((el) => (el.scrollTop = 0));
  const [head, first] = await Promise.all([
    smallSub.locator('header').boundingBox(),
    smallSub.getByText('Task from the main agent').boundingBox(),
  ]);
  check('phone: the first line starts below it', first.y >= head.y + head.height);
  const wide = await smallSub.evaluate((el) =>
    [...el.querySelectorAll('*')].some(
      (n) => n.getBoundingClientRect().right > window.innerWidth + 1,
    ),
  );
  check('phone: nothing cut off', !wide);
  await smallSub.getByRole('button', { name: 'Back to the chat' }).tap();
  check('phone: back shows the chat', (await smallSub.count()) === 0);
} catch (err) {
  failures.push('run');
  console.log(`FAIL ${err.message}`);
} finally {
  await browser.close();
}
console.log(`Subagent page: ${checks} checks, ${failures.length} failed`);
if (failures.length) process.exitCode = 1;
