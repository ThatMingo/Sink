// Thinking open (CHAT.md, owner 2026-12-28): Never keeps all thinking closed, also the one being written, While
// thinking opens only that one, Always keeps all open. Chosen in Settings → Chat, seen on a computer and a phone.
//   SINK_FAKE_NARRATE_MS=1500 node --import tsx server/test/fake-server.ts /tmp/fk 3091   (fresh folder)
//   SINK_URL=http://127.0.0.1:3091 node web/test/thinking-open-browser.mjs
// Screenshots go to SINK_SCREENSHOTS (default /tmp/thinking-open).
import { mkdir } from 'node:fs/promises';

const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SINK_SCREENSHOTS ?? '/tmp/thinking-open';
await mkdir(shots, { recursive: true });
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
const login = { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' };
const FIRST = 'The header probably has a fixed height.';

try {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
  });
  ctx.setDefaultTimeout(15_000);
  await ctx.request.post(base + '/api/auth/login', { data: login });
  const setChat = (chat) => ctx.request.patch(base + '/api/settings', { data: { chat } });
  const thinkingOpen = async () =>
    (await (await ctx.request.get(base + '/api/settings')).json()).chat.thinkingOpen;
  // Every Work block stays open, so only the thinking itself can hide its text.
  await setChat({ stepsWhileWorking: 'all', stepsAfterTurn: 'all' });
  const projects = await (await ctx.request.get(base + '/api/projects')).json();
  const projectId = (projects.projects ?? projects).find((p) => p.name === 'demo-project')?.id;

  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);

  const choose = async (label, value) => {
    await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await dialog.getByRole('button', { name: 'Chat', exact: true }).first().click();
    const row = dialog.locator('#setting-chat-thinking-open');
    await row.getByRole('button').first().click();
    await page.screenshot({ path: `${shots}/settings-list-${value}.png` });
    await row.getByRole('menuitem', { name: label }).click();
    for (let i = 0; i < 40 && (await thinkingOpen()) !== value; i += 1)
      await page.waitForTimeout(50);
    check(`Settings saves ${label}`, (await thinkingOpen()) === value, await thinkingOpen());
    await page.screenshot({ path: `${shots}/settings-${value}.png` });
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
  };

  const phoneCtx = await browser.newContext({ ...devices['iPhone 15'] });
  phoneCtx.setDefaultTimeout(15_000);
  await phoneCtx.request.post(base + '/api/auth/login', { data: login });
  const phone = await phoneCtx.newPage();
  phone.on('pageerror', (e) => errors.push(`phone: ${e.message}`));

  for (const [label, value, live, after] of [
    ['Never', 'never', false, false],
    ['Always', 'always', true, true],
    ['While thinking', 'while_thinking', true, false],
  ]) {
    await choose(label, value);
    const title = `${value} ${Date.now() % 100000}`;
    await ctx.request.post(base + '/api/sessions', {
      data: { projectId, harnessId: 'claude', text: `${title}: the menu covers the logo` },
    });
    const views = [
      ['computer', page],
      ['phone', phone],
    ];
    await Promise.all(
      views.map(async ([, p]) => {
        await p.goto(base);
        const chat = p.getByText(title).first();
        await p.getByText('demo-project').first().waitFor();
        await p.waitForTimeout(500);
        if (!(await chat.isVisible())) await p.getByText('demo-project').first().click();
        await chat.click();
      }),
    );
    await Promise.all(
      views.map(async ([on, p]) => {
        const row = p.locator('[data-thinking=live]').first();
        await row.waitFor();
        check(`${label}, ${on}: it says Thinking`, /Thinking/.test(await row.innerText()));
        await p.waitForTimeout(150);
        const shown = () => p.getByText(FIRST).isVisible();
        check(
          `${label}, ${on}: thinking being written is ${live ? 'open' : 'closed'}`,
          (await shown()) === live,
        );
        await p.screenshot({ path: `${shots}/${on}-${value}-live.png` });
        if (value === 'never') {
          await row.click();
          check(`${label}, ${on}: a click opens it`, await shown());
          await row.click();
          check(`${label}, ${on}: a second click closes it`, !(await shown()));
        }
        const done = p.locator('[data-thinking=done]').first();
        await done.waitFor();
        await p.waitForTimeout(150);
        check(
          `${label}, ${on}: finished thinking is ${after ? 'open' : 'closed'}`,
          (await shown()) === after,
        );
        if (!after) {
          await done.click();
          check(`${label}, ${on}: a click opens the finished one`, await shown());
        }
      }),
    );
  }
  check('no page errors', errors.length === 0, errors.join('; '));
} catch (error) {
  failures.push(error.message);
  const pages = browser.contexts().flatMap((c) => c.pages());
  await Promise.all(pages.map((p, i) => p.screenshot({ path: `${shots}/failed-${i}.png` })));
  console.log('FAIL', error.message);
} finally {
  await browser.close();
}
console.log(`${checks} checks, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
