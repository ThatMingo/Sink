// Close <harness> in a chat's menu, and the dot that says whether the chat's harness is on (owner, 2026-12-24): Close
// was missing while an old chat went on, closed other chats' programs, and never said that it worked.
//   node --import tsx server/test/fake-server.ts /tmp/close 3091   (fresh folder)
//   SINK_URL=http://127.0.0.1:3091 node web/test/close-harness-browser.mjs
// Screenshots go to /tmp/close-harness-*.png.
const playwright = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const { chromium, devices } = playwright;
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const failures = [];
let checks = 0;
const check = (name, ok, what = '') => {
  checks += 1;
  if (ok) return;
  failures.push(name);
  console.log(`FAIL ${name} ${what}`);
};
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: 'dark',
});
const page = await context.newPage();
page.setDefaultTimeout(8000);
await context.request.post(`${base}/api/auth/login`, {
  data: { username: 'admin', password: 'test-pass-secret-123' },
});
const get = async (path) => (await context.request.get(`${base}/api${path}`)).json();
const post = async (path, data) => {
  const res = await context.request.post(`${base}/api${path}`, { data });
  if (!res.ok()) throw new Error(`${path}: ${res.status()} ${await res.text()}`);
  return res.json();
};
const projects = await get('/projects');
const project = (projects.projects ?? projects)[0];
const chats = {};
for (const name of ['Alpha', 'Bravo', 'Charlie'])
  chats[name] = (
    await post('/sessions', { projectId: project.id, harnessId: 'claude', text: `${name} chat` })
  ).session.id;

const sidebar = page.locator('[data-container-id="sidebar"]');
const row = (name) => page.locator('[role=button]', { hasText: `${name} chat` }).last();
const dot = (name, state, scope = row(name)) =>
  scope.getByRole('img', { name: `Claude Code is ${state}`, exact: true });
const sees = (locator) =>
  locator.waitFor({ timeout: 4000 }).then(
    () => true,
    () => false,
  );
const close = page.getByRole('menuitem', { name: /Close Claude Code/ });
const menu = async (name) => {
  await row(name).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename' }).waitFor();
};
const away = async () => {
  await page.keyboard.press('Escape');
  await close.waitFor({ state: 'hidden' });
};
const open = async () => {
  await page.goto(base);
  const name = sidebar.getByText(project.name, { exact: true }).first();
  await name.waitFor();
  if (!(await sees(row('Alpha')))) await name.click();
  await row('Alpha').waitFor();
};

await open();
for (const name of ['Alpha', 'Bravo', 'Charlie'])
  check(`${name}: on after its reply`, await sees(dot(name, 'on')));
const time = (await row('Alpha').locator('[data-sink-chat-time]').getAttribute('title')) ?? '';
check('the time says in words what it means', /^Finished .+\nCreated today at .+/.test(time), time);
await page.waitForTimeout(3000);

await menu('Charlie');
check('Close is offered on an idle chat', await close.isEnabled());
await close.click();
check('one click turns this chat off', await sees(dot('Charlie', 'off')));
check('Sink says so', await sees(page.getByText('Claude Code closed', { exact: true })));
check('Alpha stays on', await sees(dot('Alpha', 'on')));
check('Bravo stays on', await sees(dot('Bravo', 'on')));
await page.screenshot({ path: '/tmp/close-harness-closed.png' });
await menu('Charlie');
check('no Close on a chat that is off', (await close.count()) === 0);
await away();
await menu('Bravo');
check('Close stays on the others', await close.isEnabled());
await away();

// The old chat goes on: no refresh between the message and the looks.
await post(`/sessions/${chats.Charlie}/turns`, { text: `go on ${'word '.repeat(220)}` });
check('an old chat that goes on turns on at once', await sees(dot('Charlie', 'on')));
await menu('Charlie');
check('Close is there while it works, grayed out', await close.isDisabled());
check('and says why', /This chat is working/.test(await close.innerText()));
await page.screenshot({ path: '/tmp/close-harness-working.png' });
await away();
await menu('Alpha');
check('another chat can still be closed meanwhile', await close.isEnabled());
await close.click();
check('and only that one closes', await sees(dot('Alpha', 'off')));
check('the working chat stays on', await sees(dot('Charlie', 'on')));

// Group by harness: the dot is on each chat's row, and on the harness's row while one of its chats is on.
const settings = await get('/settings');
await context.request.fetch(`${base}/api/settings`, {
  method: 'PATCH',
  data: { chat: { ...(settings.settings ?? settings).chat, groupByHarness: true } },
});
await page.reload();
const group = page.getByText('Claude Code', { exact: true }).first();
await group.waitFor();
await group.click();
check('grouped: a chat that is on', await sees(dot('Bravo', 'on')));
check('grouped: a chat that is off', await sees(dot('Alpha', 'off')));
await page.screenshot({ path: '/tmp/close-harness-grouped.png' });

const phone = await browser.newContext({
  ...devices['iPhone 15'],
  colorScheme: 'dark',
  storageState: await context.storageState(),
});
const small = await phone.newPage();
await small.goto(base);
const phoneRow = (name) => small.locator('.sink-phone-tree-session', { hasText: `${name} chat` });
if (!(await sees(phoneRow('Bravo'))))
  await small.getByRole('button', { name: project.name, exact: true }).click();
check('phone: a chat that is on', await sees(dot('Bravo', 'on', phoneRow('Bravo'))));
check('phone: a chat that is off', await sees(dot('Alpha', 'off', phoneRow('Alpha'))));
await small.screenshot({ path: '/tmp/close-harness-phone.png' });

// Remove from Sink: not while an agent works in the project, and then with its harness programs.
await post(`/sessions/${chats.Alpha}/turns`, { text: 'long' });
await page.reload();
const projectMenu = async () => {
  // In the list: the name is in the Top Bar too, which has no such menu.
  await page
    .locator('[aria-label="Projects and sessions"]')
    .getByText(project.name, { exact: true })
    .first()
    .click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Copy Path' }).waitFor();
};
const remove = page.getByRole('menuitem', { name: /Remove from Sink/ });
await projectMenu();
check('Remove is grayed out while an agent works', await remove.isDisabled());
check('and says why', /An agent is working in it/.test(await remove.innerText()));
await page.screenshot({ path: '/tmp/close-harness-remove.png' });
await page.keyboard.press('Escape');
await post(`/sessions/${chats.Alpha}/interrupt`, {});
await projectMenu();
// Charlie's reply from above may still run.
await remove.click({ timeout: 30_000 });
await page.getByRole('button', { name: 'Remove', exact: true }).click();
await sidebar.getByText(project.name, { exact: true }).first().waitFor({ state: 'hidden' });
const programs = (await get('/harnesses')).harnesses.flatMap((h) => h.runningProcesses);
check('its harness programs are closed', programs.length === 0, JSON.stringify(programs));

await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
await page.getByRole('button', { name: 'General', exact: true }).first().click();
const version = page.locator('#setting-general-version');
check('Settings shows the version', await sees(version.getByText(/^\d+\.\d+\.\d+\S* \(.+\)$/)));
await version.scrollIntoViewIfNeeded();
await page.screenshot({ path: '/tmp/close-harness-version.png' });

await browser.close();
console.log(`${checks - failures.length}/${checks} checks passed`);
process.exit(failures.length ? 1 : 0);
