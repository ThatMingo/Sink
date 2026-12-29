// Wrap code (CHAT.md, owner 2026-12-09): long lines in Chat code blocks scroll sideways until Wrap is on. The Wrap
// button on any code block turns it on or off for every code block, and it is saved (Settings → Chat → Wrap code).
// Checks desktop and phone sizes, a code block inside a list (no header of its own), and that it stays after a reload.
//   node --import tsx server/test/fake-server.ts /tmp/fk 3091   (fresh folder)
//   SINK_URL=http://127.0.0.1:3091 node web/test/code-wrap-browser.mjs
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const failures = [];
let checks = 0;
const check = (name, ok, what) => {
  checks += 1;
  if (!ok) {
    failures.push(`${name}: ${what}`);
    console.log(`FAIL ${name}: ${what}`);
  }
};
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);
const longLine = `const words = [${Array.from({ length: 40 }, (_, i) => `'word${i}'`).join(', ')}];`;
const message = (title) =>
  `${title}\n\n\`\`\`js\n${longLine}\n\`\`\`\n\n- in a list:\n\n  \`\`\`\n  ${longLine}\n  \`\`\`\n`;

const login = async (ctx) => {
  await ctx.request.post(base + '/api/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
};
const savedWrap = async (ctx) => {
  const body = await (await ctx.request.get(base + '/api/settings')).json();
  return (body.settings ?? body).chat?.codeWrap;
};
// Each <pre> holding the long line: does it scroll sideways?
const overflows = (page) =>
  page.$$eval('.sink-md pre', (els) =>
    els
      .filter((el) => el.textContent.includes('word39'))
      .map((el) => el.scrollWidth > el.clientWidth + 1),
  );

try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await login(ctx);
  await ctx.request.patch(base + '/api/settings', { data: { chat: { codeWrap: false } } });
  const projects = await (await ctx.request.get(base + '/api/projects')).json();
  const projectId = (projects.projects ?? projects).find((p) => p.name === 'demo-project')?.id;
  const title = `wrap check ${Date.now() % 100000}`;
  const sessionId = (
    await (
      await ctx.request.post(base + '/api/sessions', {
        data: { projectId, harnessId: 'claude', text: message(title) },
      })
    ).json()
  ).session?.id;
  for (let i = 0; i < 100; i++) {
    const s = await (await ctx.request.get(`${base}/api/sessions/${sessionId}`)).json();
    if (s.turns?.at(-1)?.completedAt) break;
    await new Promise((r) => setTimeout(r, 100));
  }

  const open = async (page) => {
    await page.goto(base);
    await page.waitForTimeout(1500);
    const list = page.locator('[aria-label="Projects and sessions"] [role=button]');
    const row = list.filter({ hasText: title }).first();
    if (!(await row.isVisible()))
      await list
        .filter({ hasText: /demo-project/ })
        .first()
        .click();
    await row.click();
    await page.waitForTimeout(800);
  };

  // Desktop.
  const page = await ctx.newPage();
  await open(page);
  let o = await overflows(page);
  check('desktop off', o.length >= 2 && o.every(Boolean), `blocks scroll sideways: ${o}`);
  await page.screenshot({ path: '/tmp/code-wrap-off.png' });
  await page.getByRole('button', { name: 'Wrap code' }).first().click();
  await page.waitForTimeout(400);
  o = await overflows(page);
  check('desktop on', o.length >= 2 && o.every((x) => !x), `blocks scroll sideways: ${o}`);
  check('saved on', (await savedWrap(ctx)) === true, 'the setting was not saved');
  check(
    'button shows on',
    (await page.getByRole('button', { name: 'Stop wrapping code' }).count()) >= 1,
    'no "Stop wrapping code" button',
  );
  await page.screenshot({ path: '/tmp/code-wrap-on.png' });
  await page.reload();
  await open(page);
  o = await overflows(page);
  check('after reload', o.length >= 2 && o.every((x) => !x), `blocks scroll sideways: ${o}`);

  // Phone size: same Chat, same button, starts wrapped because the setting is saved.
  const phoneCtx = await browser.newContext({ ...devices['iPhone 15'] });
  await login(phoneCtx);
  const phone = await phoneCtx.newPage();
  await phone.goto(base);
  await phone.waitForTimeout(1500);
  await phone
    .getByText(title)
    .first()
    .click({ timeout: 5000 })
    .catch(async () => {
      await phone.getByText('demo-project').first().click();
      await phone.waitForTimeout(400);
      await phone.getByText(title).first().click();
    });
  await phone.waitForTimeout(1000);
  o = await overflows(phone);
  check('phone on', o.length >= 2 && o.every((x) => !x), `blocks scroll sideways: ${o}`);
  await phone.screenshot({ path: '/tmp/code-wrap-phone-on.png' });
  await phone.getByRole('button', { name: 'Stop wrapping code' }).first().click();
  await phone.waitForTimeout(400);
  o = await overflows(phone);
  check('phone off', o.length >= 2 && o.every(Boolean), `blocks don't scroll sideways: ${o}`);
  check('saved off', (await savedWrap(ctx)) === false, 'the setting was not saved');
  await phone.screenshot({ path: '/tmp/code-wrap-phone-off.png' });
} finally {
  await browser.close();
}
console.log(`Wrap code: ${checks} checks, ${failures.length} failed`);
if (failures.length) process.exitCode = 1;
