// The user's own messages show Markdown (CHAT.md "Messages show Markdown and code blocks formatted"), on the
// desktop as on the phone page (owner, 2026-12-09: a sent "- " list stayed plain dashes on the desktop). Each line
// break the user typed stays a line break, and text that looks like HTML shows as typed instead of vanishing.
// An agent's reply too shows page code as the characters written (M2e: an agent naming "<details>" made a real fold
// that swallowed the rest of its sentence; owner, 2026-12-09).
//   node --import tsx server/test/fake-server.ts /tmp/fk 3091   (fresh folder)
//   SINK_URL=http://127.0.0.1:3091 node web/test/user-markdown-browser.mjs
// Screenshots go to /tmp/user-markdown-*.png.
const playwright = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const { chromium, devices } = playwright;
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
const title = `Bubble list ${Date.now() % 100000}`;
const message = [
  title,
  '- milk',
  '- **bread**',
  '- `eggs`',
  '',
  'first line',
  'second line',
  '',
  '<b>shown as typed</b> and 5 < 6',
  '',
  'close the <details> block, then go on',
].join('\n');

// The bubble is the Markdown block whose text starts with the title; the fake reply starts with "Fake answer to:".
const bubble = (page, start = title) =>
  page.evaluate((t) => {
    const md = [...document.querySelectorAll('.sink-md')].find((el) =>
      (el.textContent ?? '').trim().startsWith(t),
    );
    if (!md) return null;
    return {
      items: [...md.querySelectorAll('ul > li')].map((li) => li.textContent.trim()),
      bold: [...md.querySelectorAll('strong')].map((el) => el.textContent),
      code: [...md.querySelectorAll('code')].map((el) => el.textContent),
      lineBreaks: md.querySelectorAll('br').length,
      htmlTags: md.querySelectorAll('b, details').length,
      text: md.textContent,
    };
  }, start);

const expectations = (where, b) => {
  check(`${where}: bubble`, !!b, 'no formatted bubble found');
  if (!b) return;
  check(
    `${where}: list`,
    JSON.stringify(b.items) === JSON.stringify(['milk', 'bread', 'eggs']),
    `list items ${JSON.stringify(b.items)}`,
  );
  check(`${where}: bold`, b.bold.includes('bread'), `bold ${JSON.stringify(b.bold)}`);
  check(`${where}: code`, b.code.includes('eggs'), `code ${JSON.stringify(b.code)}`);
  check(`${where}: line break kept`, b.lineBreaks >= 1, 'first line and second line joined');
  check(`${where}: HTML as typed`, b.htmlTags === 0, 'the <b> tag was drawn as bold');
  check(
    `${where}: HTML text kept`,
    b.text.includes('<b>shown as typed</b> and 5 < 6') &&
      b.text.includes('close the <details> block, then go on'),
    `text was ${JSON.stringify(b.text)}`,
  );
};

/** The agent's reply (the fake answers with the message): page code shows as written, never drawn. */
const replyExpectations = (where, b) => {
  check(`${where}: reply`, !!b, 'no reply found');
  if (!b) return;
  check(`${where}: reply HTML as written`, b.htmlTags === 0, 'a <b> or <details> was drawn');
  check(
    `${where}: reply HTML text kept`,
    b.text.includes('<b>shown as typed</b>') &&
      b.text.includes('close the <details> block, then go on'),
    `text was ${JSON.stringify(b.text)}`,
  );
};

try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.request.post(base + '/api/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
  const projects = await (await ctx.request.get(base + '/api/projects')).json();
  const projectId = (projects.projects ?? projects).find((p) => p.name === 'demo-project')?.id;
  const sessionId = (
    await (
      await ctx.request.post(base + '/api/sessions', {
        data: { projectId, harnessId: 'claude', text: message },
      })
    ).json()
  ).session?.id;
  for (let i = 0; i < 200; i++) {
    const s = await (await ctx.request.get(`${base}/api/sessions/${sessionId}`)).json();
    if (s.turns?.at(-1)?.completedAt) break;
    await new Promise((r) => setTimeout(r, 50));
  }

  // Desktop, light and dark.
  for (const colorScheme of ['light', 'dark']) {
    const page = await ctx.newPage();
    await page.emulateMedia({ colorScheme });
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
    expectations(`desktop ${colorScheme}`, await bubble(page));
    replyExpectations(`desktop ${colorScheme}`, await bubble(page, 'Fake answer to:'));
    await page.screenshot({ path: `/tmp/user-markdown-desktop-${colorScheme}.png` });
    await page.close();
  }

  // Phone page.
  for (const colorScheme of ['light', 'dark']) {
    const phone = await browser.newContext({
      ...devices['iPhone 15'],
      colorScheme,
      storageState: await ctx.storageState(),
    });
    const page = await phone.newPage();
    await page.goto(base);
    await page.locator('.sink-phone-page').waitFor();
    const row = page.locator('.sink-phone-tree-session').filter({ hasText: title }).first();
    if (!(await row.isVisible().catch(() => false)))
      await page.locator('.sink-phone-tree-button', { hasText: 'demo-project' }).first().tap();
    await row.tap();
    await page.waitForTimeout(800);
    expectations(`phone ${colorScheme}`, await bubble(page));
    replyExpectations(`phone ${colorScheme}`, await bubble(page, 'Fake answer to:'));
    await page.screenshot({ path: `/tmp/user-markdown-phone-${colorScheme}.png` });
    await phone.close();
  }
} finally {
  await browser.close();
}
console.log(`User messages as Markdown: ${checks} checks, ${failures.length} failed`);
if (failures.length) process.exitCode = 1;
