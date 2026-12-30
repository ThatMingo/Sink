// A file name in code style in a reply is a link when that file is in the project, on the computer and on the phone
// (CHAT.md, "Links"). Every other word in code style stays plain, and so do the names in the user's own message.
// Also a link whose address stands further down in the text. Run against a fresh fake Sink:
//   SINK_URL=http://127.0.0.1:3091 SINK_PROJECT=/tmp/fk/projects/demo-project node web/test/file-name-links-browser.mjs
import fs from 'node:fs';
import path from 'node:path';
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const project = process.env.SINK_PROJECT ?? '/tmp/fk/projects/demo-project';
const shots = process.env.SHOTS_DIR ?? '/tmp/file-name-links-shots';
fs.mkdirSync(shots, { recursive: true });
let checks = 0;
let failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (ok) return;
  failed += 1;
  console.log(`FAIL ${name} ${info}`);
};
const put = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(project, rel)), { recursive: true });
  fs.writeFileSync(path.join(project, rel), text);
};
put('scripts/player.gd', Array.from({ length: 60 }, (_, i) => `# player line ${i + 1}`).join('\n'));
put('scenes/my level.gd', '# the level\n');
put('one/enemy.gd', '# one\n');
put('two/enemy.gd', '# two\n');

const title = `Jumping ${Date.now() % 100000}`;
const message = [
  title,
  '',
  'I changed `player.gd:42` and `scenes/my level.gd`, not `enemy.gd` or `gone.gd`.',
  'Then I ran `npm start`, with `Array<String>` in it. `later.gd` comes next. See [the guide][1].',
  '',
  '```',
  'player.gd',
  '```',
  '',
  '[1]: https://example.com/guide',
].join('\n');

const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);
const reply = (page) =>
  page.locator('.sink-md').filter({ hasText: 'Fake answer to:' }).filter({ hasText: title });
const fileLink = (page, name) =>
  reply(page).locator('[data-sink-file-href]').filter({ hasText: name });

async function checkReply(page, where) {
  await fileLink(page, 'player.gd:42').waitFor({ timeout: 10_000 });
  const linked = await reply(page).locator('[data-sink-file-href]').allInnerTexts();
  check(
    `${where}: links only for files of the project`,
    JSON.stringify(linked.map((t) => t.trim())) ===
      JSON.stringify(['player.gd:42', 'scenes/my level.gd']),
    JSON.stringify(linked),
  );
  const words = await reply(page).locator('code').allInnerTexts();
  check(`${where}: code with < > shows whole`, words.includes('Array<String>'), words.join(' | '));
  const guide = reply(page).locator('a[href="https://example.com/guide"]');
  check(`${where}: a link with its address further down`, (await guide.count()) === 1);
  const own = page.locator('.sink-md').filter({ hasText: title }).first();
  check(
    `${where}: names in the user's own message stay plain`,
    (await own.locator('[data-sink-file-href]').count()) === 0,
  );
}

try {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
  });
  const api = async (method, url, data) => {
    const res = await ctx.request.fetch(`${base}/api${url}`, { method, data });
    if (!res.ok()) throw new Error(`${url}: ${await res.text()}`);
    return res.json();
  };
  await api('POST', '/auth/login', {
    username: 'admin',
    password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123',
  });
  const projects = await api('GET', '/projects');
  const projectId = (projects.projects ?? projects).find((p) => p.path === project)?.id;
  const { session } = await api('POST', '/sessions', {
    projectId,
    harnessId: 'claude',
    text: message,
  });
  for (let i = 0; i < 200; i += 1) {
    if ((await api('GET', `/sessions/${session.id}`)).turns?.at(-1)?.completedAt) break;
    await new Promise((r) => setTimeout(r, 50));
  }

  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(base);
  const list = page.locator('[aria-label="Projects and sessions"] [role=button]');
  await list.first().waitFor();
  await page.waitForTimeout(1000);
  const row = list.filter({ hasText: title }).first();
  if (!(await row.isVisible()))
    await list
      .filter({ hasText: path.basename(project) })
      .first()
      .click();
  await row.click();
  await checkReply(page, 'computer');
  await page.screenshot({ path: `${shots}/computer.png` });

  await fileLink(page, 'player.gd:42').click();
  await page.locator('.cm-content').getByText('# player line 42', { exact: true }).waitFor();
  check('the link opens the file at its line', true);
  await page.screenshot({ path: `${shots}/computer-open.png` });
  await fileLink(page, 'my level.gd').focus();
  await page.keyboard.press('Enter');
  await page.locator('.cm-content').getByText('# the level', { exact: true }).waitFor();
  check('Enter opens a file with a space in its name', true);

  // The agent makes the file while it answers: its name is a link once that reply has ended.
  put('src/later.gd', '# later\n');
  await api('POST', `/sessions/${session.id}/turns`, { text: 'Go on' }).catch((e) =>
    check('a second message', false, e.message),
  );
  await fileLink(page, 'later.gd').waitFor({ timeout: 15_000 });
  check('a file made later becomes a link', true);

  // With the Code Editor Off nothing can open it: grayed out, and it says why (CHAT.md, "Links").
  await api('PATCH', '/settings', { modules: { enabled: { 'code-editor': false } } });
  const off = page.locator('[data-sink-file-href]:not([data-clickable])');
  await off.first().waitFor({ timeout: 10_000 });
  const why = await off.first().getAttribute('title');
  check('grayed out while the Code Editor is Off, and says why', /Code Editor/.test(why), why);
  await api('PATCH', '/settings', { modules: { enabled: { 'code-editor': true } } });
  check('no page errors', errors.length === 0, errors.join(' | '));

  fs.rmSync(path.join(project, 'src'), { recursive: true });
  const phone = await browser.newContext({
    ...devices['iPhone 15'],
    storageState: await ctx.storageState(),
  });
  const small = await phone.newPage();
  await small.goto(base);
  await small.locator('.sink-phone-page').waitFor();
  const session2 = small.locator('.sink-phone-tree-session').filter({ hasText: title }).first();
  await small.waitForTimeout(800);
  if (!(await session2.isVisible()))
    await small
      .locator('.sink-phone-tree-button', { hasText: path.basename(project) })
      .first()
      .tap();
  await session2.tap();
  await checkReply(small, 'phone');
  await fileLink(small, 'my level.gd').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await small.screenshot({ path: `${shots}/phone.png` });
  await fileLink(small, 'my level.gd').tap();
  await small.getByText('# the level').waitFor();
  check('the phone shows the file', true);
  await small.screenshot({ path: `${shots}/phone-open.png` });
} catch (error) {
  failed += 1;
  console.log('FAIL the run broke:', error.message);
} finally {
  await browser.close();
}
console.log(`File names as links: ${checks} checks, ${failed} failed`);
if (failed) process.exitCode = 1;
