// A helper that is done after the agent that asked stopped working (docs/WORK/ASK-ANY-AGENT-PLAN.md, part 6), as the owner
// sees it: that chat goes on by itself, once, and the message says that it is a helper's answer, not the owner's words.
//   node --import tsx server/test/fake-server.ts /tmp/fk 3091   (fresh folder)
//   SINK_URL=http://127.0.0.1:3091 node web/test/helper-wake-browser.mjs
// Screenshots go to /tmp/helper-wake-*.png.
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
const mark = `w${Date.now() % 100000}`;

try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.request.post(base + '/api/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
  const get = async (path) => (await ctx.request.get(base + path)).json();
  const projects = await get('/api/projects');
  const projectId = (projects.projects ?? projects).find((p) => p.name === 'demo-project')?.id;
  const text = `hand codex: count ${mark}`;
  const { session } = await (
    await ctx.request.post(base + '/api/sessions', {
      data: { projectId, harnessId: 'claude', text },
    })
  ).json();
  const turns = async () => (await get(`/api/sessions/${session.id}`)).turns ?? [];
  const until = async (what, look) => {
    for (let i = 0; i < 200; i++) {
      if (await look()) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`Timed out waiting for ${what}`);
  };

  const page = await ctx.newPage();
  await page.goto(base);
  const list = page.locator('[aria-label="Projects and sessions"] [role=button]');
  const row = list.filter({ hasText: text }).first();
  await row
    .or(list.filter({ hasText: 'demo-project' }).first())
    .first()
    .waitFor();
  if (!(await row.isVisible())) await list.filter({ hasText: 'demo-project' }).first().click();
  await row.click();
  const input = page.locator('textarea').first();
  await input.fill('half a thought');

  // The helper is done a moment later; nobody writes to the asker.
  await until('the asker to wake', async () => (await turns()).length === 2);
  await page.getByText('Answer from a helper').first().waitFor();
  await page.getByText(`Fake answer to: count ${mark}`).first().waitFor();
  check('says whose words they are', true);
  check('keeps what the owner types', (await input.inputValue()) === 'half a thought');
  await until('the woken reply to end', async () => (await turns())[1]?.completedAt);
  await page.waitForTimeout(800);
  check('wakes once', (await turns()).length === 2, String((await turns()).length));
  await page.screenshot({ path: '/tmp/helper-wake.png' });
  await page.reload();
  await page.getByText('Answer from a helper').first().waitFor();
  check('still says so after a reload', true);

  // A question of the helper's model: an agent that waits answers it itself, and nobody asks the owner any more.
  const start = async (task) =>
    (
      await (
        await ctx.request.post(base + '/api/sessions', {
          data: { projectId, harnessId: 'claude', text: task },
        })
      ).json()
    ).session.id;
  const chat = async (id) => (await get(`/api/sessions/${id}`)).turns ?? [];
  const pending = async () => (await get('/api/bootstrap')).pendingApprovals ?? [];
  const asker = await start(`ask claude: choose ${mark}`);
  await until('the question to be answered', async () => (await chat(asker))[0]?.completedAt);
  const said = (await chat(asker))[0].answerText;
  check('the asker answers its question', said.includes('Painted it: Blue'), said);
  check('nothing is left for the owner', (await pending()).length === 0);

  // One that stopped working is told, and the owner can still answer.
  const idle = `hand claude: choose later ${mark}`;
  const sleeper = await start(idle);
  await until('the question to wake it', async () => (await chat(sleeper)).length === 2);
  await list.filter({ hasText: idle }).first().click();
  await page.getByText('Question from a helper').first().waitFor();
  await until('it to stop again', async () => (await chat(sleeper))[1].completedAt);
  await page.screenshot({ path: '/tmp/helper-question.png' });
  const [question] = await pending();
  const red = question?.options.find((o) => o.label === 'Red');
  check('the owner has the question too', Boolean(red));
  await ctx.request.post(`${base}/api/approvals/${question.id}/resolve`, {
    data: { optionId: red.id },
  });
  await page.getByText('Painted it: Red').first().waitFor();
  check('and the end wakes it again', (await chat(sleeper)).length === 3);

  const phone = await browser.newContext({
    ...devices['iPhone 15'],
    storageState: await ctx.storageState(),
  });
  const small = await phone.newPage();
  await small.goto(base);
  await small.locator('.sink-phone-page').waitFor();
  const phoneRow = small.locator('.sink-phone-tree-session').filter({ hasText: text }).first();
  await small.waitForTimeout(800);
  if (!(await phoneRow.isVisible().catch(() => false)))
    await small.locator('.sink-phone-tree-button', { hasText: 'demo-project' }).first().tap();
  await phoneRow.tap();
  await small.getByText('Answer from a helper').first().waitFor();
  check('the phone says so too', true);
  await small.screenshot({ path: '/tmp/helper-wake-phone.png' });
} catch (err) {
  failures.push(String(err));
  console.log(err);
}
await browser.close();
console.log(`Helper wake: ${checks} checks, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
