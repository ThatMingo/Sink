// Claude Code's approval says what each answer remembers and for how long (CHAT.md, "Approvals"), computer and phone.
// Run against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/approval-remembers-browser.mjs
// Needs a project folder of the fake Sink: SINK_PROJECT. Pictures go to SINK_SHOTS (default /tmp).
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SINK_SHOTS ?? '/tmp';
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};
const ASKS = {
  'remember please': ['Approve once', 'Always allow in this project', 'Deny'],
  'remember mixed please': [
    'Approve once',
    'Allow all edits for this session',
    'Always allow in this project',
    'Deny',
  ],
};

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  args: ['--no-sandbox'],
});
const main = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: 'dark',
});
const page = await main.newPage();
try {
  await page.goto(base);
  await page.locator('#sink-login-username').fill('admin');
  await page
    .locator('input[type=password]')
    .fill(process.env.SINK_PASSWORD ?? 'test-pass-secret-123');
  await page.locator('button[type=submit]').click();
  await page.locator('[data-sink-main-area]').waitFor();
  const api = page.request;
  const { project } = await (
    await api.post(`${base}/api/projects`, { data: { path: process.env.SINK_PROJECT } })
  ).json();
  const storageState = await main.storageState();

  for (const [text, labels] of Object.entries(ASKS)) {
    const { session } = await (
      await api.post(`${base}/api/sessions`, {
        data: { projectId: project.id, harnessId: 'claude', text },
      })
    ).json();
    const saved = (await (await api.get(`${base}/api/bootstrap`)).json()).layout;
    await api.put(`${base}/api/layout`, {
      data: { layout: { ...saved, activeProjectId: project.id, activeSessionId: session.id } },
    });
    for (const where of ['computer', 'iPhone SE', 'iPhone 15', 'iPhone 15 Pro Max']) {
      const phone = where !== 'computer';
      const context = phone
        ? await browser.newContext({ ...devices[where], colorScheme: 'light', storageState })
        : main;
      const p = phone ? await context.newPage() : page;
      await p.goto(base);
      const card = p.locator('.sink-approval-card').first();
      await card.waitFor({ timeout: 15_000 });
      await p.waitForTimeout(500);
      const name = `${where}, "${text}"`;
      const buttons = await card.locator('.sink-approval-actions button').evaluateAll((all) =>
        all.map((b) => {
          const r = b.getBoundingClientRect();
          return {
            label: b.textContent,
            inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight,
            cut: b.scrollWidth > b.clientWidth + 1,
          };
        }),
      );
      check(
        `${name}: the answers`,
        JSON.stringify(buttons.map((b) => b.label)) === JSON.stringify(labels),
        JSON.stringify(buttons),
      );
      check(
        `${name}: every answer whole and on screen`,
        buttons.every((b) => b.inside && !b.cut),
        JSON.stringify(buttons),
      );
      const said = await card.locator('[data-sink-approval-body]').innerText();
      const wanted = text.includes('mixed')
        ? ['mkdir sub *', 'All file edits', 'Folder ']
        : ['node .build/probes/count.mjs\n', "print('total',d['total'])"];
      check(
        `${name}: everything remembered is listed`,
        wanted.every((w) => said.split('remembers:').slice(1).join('').includes(w)),
        said,
      );
      check(`${name}: no "Session scope"`, !said.includes('Session scope'), said);
      await p.screenshot({
        path: `${shots}/remembers-${where.replaceAll(' ', '-')}${text.includes('mixed') ? '-mixed' : ''}.png`,
      });
      if (phone) await context.close();
    }
    await page
      .locator('.sink-approval-card')
      .first()
      .getByRole('button', { name: 'Always allow in this project', exact: true })
      .click();
    await page.waitForTimeout(800);
    check(
      `"${text}": the answer closes the card`,
      (await page.locator('.sink-approval-card').count()) === 0,
    );
  }
} finally {
  await browser.close();
}
console.log(`What approvals remember: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
