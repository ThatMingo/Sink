// Stop while only background subagents work: the reply has ended, and the harness would go on by itself once they end.
// Finding 1 of docs/WORK/REVIEW-AGENTS-ASKING.md, for a helper chat and a chat of the owner's own, desktop and phone.
//   SINK_FAKE_RESUME_MS=6000 node --import tsx server/test/fake-server.ts /tmp/fk 3091   (fresh folder)
//   SINK_URL=http://127.0.0.1:3091 node web/test/background-stop-browser.mjs      (after npm run build)
// Screenshots go to /tmp/background-stop-*.png.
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
const cameBack = 'The geometry agent is back';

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
  const projectId = (await boot()).projects.find((p) => p.name === 'demo-project').id;
  const lastTurn = async (id) =>
    (await (await request.get(`${base}/api/sessions/${id}`)).json()).turns?.at(-1);
  const until = async (what, look) => {
    for (let i = 0; i < 300; i++) {
      const found = await look();
      if (found) return found;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`Timed out waiting for ${what}`);
  };
  /** A chat whose reply ended while its subagent works; as a helper, the one another chat asked. */
  const inTheGap = async (name, asHelper) => {
    const text = `${asHelper ? 'ask claude: ' : ''}resumes ${name} ${mark}`;
    const made = await request.post(base + '/api/sessions', {
      data: { projectId, harnessId: asHelper ? 'codex' : 'claude', text, model: 'mac/demo' },
    });
    const { session } = await made.json();
    const id = asHelper
      ? (
          await until('the helper', async () =>
            (await boot()).sessions.find((s) => s.helperOf?.sessionId === session.id),
          )
        ).id
      : session.id;
    await until('the reply to end', async () => {
      const turn = await lastTurn(id);
      return turn?.completedAt && turn.agents?.length;
    });
    return { id, boss: session.id };
  };
  const stopped = async (name, page, { id, boss }) => {
    const turn = await until(`${name}: the end`, async () => {
      const t = await lastTurn(id);
      return !t.agents?.length && t;
    });
    check(`${name}: stopped`, turn.status === 'interrupted', turn.status);
    await page.waitForTimeout(6500);
    check(`${name}: it never comes back`, (await lastTurn(id)).status === 'interrupted');
    check(`${name}: nor on screen`, (await page.getByText(cameBack).count()) === 0);
    check(`${name}: no Stop left`, (await stopButton(page).count()) === 0);
    if (boss !== id) {
      const heard = await until(`${name}: the boss to hear it`, async () => {
        const t = await lastTurn(boss);
        return t.completedAt && t;
      });
      check(`${name}: the boss hears it`, /stopped/.test(JSON.stringify(heard)), heard.answerText);
    }
  };
  const stopButton = (page) =>
    page.getByRole('button', { name: /^Stop\b/ }).filter({ visible: true });

  const page = await ctx.newPage();
  await page.goto(base);
  for (const asHelper of [true, false]) {
    const name = asHelper ? 'desktop helper' : 'desktop';
    const chat = await inTheGap(name, asHelper);
    const saved = (await boot()).layout;
    await request.put(base + '/api/layout', {
      data: {
        layout: { ...saved, activeProjectId: projectId, activeSessionId: chat.id },
        baseRevision: saved.revision,
        saveId: `stop-${Date.now()}`,
      },
    });
    await page.reload();
    await page.getByText('I asked the geometry agent').first().waitFor();
    const label = page.getByText('Task from an agent');
    check(`${name}: who wrote the task`, (await label.count()) === (asHelper ? 1 : 0));
    await page.screenshot({ path: `/tmp/background-stop-${name.replace(' ', '-')}.png` });
    await stopButton(page).first().click();
    await stopped(name, page, chat);
  }

  const phone = await browser.newContext({
    ...devices[process.env.PHONE ?? 'iPhone 15'],
    storageState: await ctx.storageState(),
  });
  phone.setDefaultTimeout(10000);
  const chat = await inTheGap('phone', false);
  const small = await phone.newPage();
  await small.goto(base);
  const row = small
    .locator('.sink-phone-tree-session')
    .filter({ hasText: 'resumes phone' })
    .first();
  await small.waitForTimeout(1000);
  if (!(await row.isVisible()))
    await small.locator('.sink-phone-tree-button', { hasText: 'demo-project' }).first().tap();
  await row.tap();
  await small.getByText('I asked the geometry agent').first().waitFor();
  await small.screenshot({ path: '/tmp/background-stop-phone.png' });
  await stopButton(small).first().tap();
  await stopped('phone', small, chat);
} catch (err) {
  failures.push('run');
  console.log(`FAIL ${err.message}`);
} finally {
  await browser.close();
}
console.log(`Background Stop: ${checks} checks, ${failures.length} failed`);
if (failures.length) process.exitCode = 1;
