// Harnesses that aren't installed show only in Settings → Harnesses (owner, 2026-12-27): not under a project's "+", in
// the tree, in Settings → Models or in Phone Settings. What was saved for them is kept and shows again after Install.
//   SINK_FAKE_NOT_INSTALLED=pi,dsh node --import tsx server/test/fake-server.ts /tmp/ni 3091   (fresh folder)
//   SINK_URL=http://127.0.0.1:3091 node web/test/harnesses-not-installed-browser.mjs
// Screenshots go to SINK_SCREENSHOTS (default /tmp/not-installed).
import { mkdir } from 'node:fs/promises';

const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SINK_SCREENSHOTS ?? '/tmp/not-installed';
await mkdir(shots, { recursive: true });
const failures = [];
let checks = 0;
const same = (name, got, wanted) => {
  checks += 1;
  if (JSON.stringify(got) === JSON.stringify(wanted)) return;
  failures.push(name);
  console.log(`FAIL ${name}: ${JSON.stringify(got)}, not ${JSON.stringify(wanted)}`);
};
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);
const login = { username: 'admin', password: 'test-pass-secret-123' };
const open = async (options) => {
  const context = await browser.newContext({ deviceScaleFactor: 2, ...options });
  context.setDefaultTimeout(8000);
  await context.request.post(`${base}/api/auth/login`, { data: login });
  const page = await context.newPage();
  page.on('pageerror', (error) => same('no error on the page', error.message, ''));
  return page;
};
const page = await open({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
const call = async (method, path, data) => {
  const res = await page.context().request.fetch(`${base}/api${path}`, { method, data });
  if (!res.ok()) throw new Error(`${path}: ${res.status()} ${await res.text()}`);
  return res.json();
};
const { projects } = await call('GET', '/bootstrap');
const project = projects[0];
await call('POST', '/sessions', {
  projectId: project.id,
  harnessId: 'codex',
  text: 'Kept chat',
});
await call('PATCH', '/settings', {
  chat: { groupByHarness: true },
  harnesses: { defaultHarness: 'pi' },
  litellm: { defaultPiModel: 'my-pi-model' },
});
// dsh was used in this project before it was uninstalled.
await call('PATCH', `/projects/${project.id}/dsh`, { opened: true });

const sidebar = page.locator('[data-container-id="sidebar"]');
const row = sidebar.getByText(project.name, { exact: true });
const treeRow = (name) => sidebar.getByText(name, { exact: true });
const load = async () => {
  await page.goto(base);
  await row.waitFor();
  if (!(await treeRow('Codex').count())) await row.click();
  await treeRow('Codex').waitFor();
};
const names = ['Pi', 'Codex', 'Claude Code', 'dsh'];
const inTree = async () => {
  const found = [];
  for (const name of names) if (await treeRow(name).count()) found.push(name);
  return found;
};
/** Opens the second project, which has no chats: how many harness rows it adds, and whether it says so. */
const emptyProject = async () => {
  const before = (await inTree()).length;
  await sidebar.getByText(projects[1].name, { exact: true }).click();
  const words = sidebar.getByText('No sessions yet', { exact: true });
  await words.waitFor();
  return { rows: (await inTree()).length - before, words: await words.count() };
};
const plusMenu = async () => {
  await row.hover();
  await page.getByRole('button', { name: `New session in ${project.name}`, exact: true }).click();
  const menu = page.getByRole('menu', { name: 'Choose harness for new session' });
  await menu.waitFor();
  return menu;
};
const settings = async (section) => {
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: section, exact: true }).click();
};
const labels = async (words) => {
  const found = [];
  for (const text of words)
    if (await page.getByText(text, { exact: true }).count()) found.push(text);
  return found;
};
const modelRows = [
  'Claude Code role mappings',
  'Default models for Codex & Pi',
  'Default model for Codex',
  'Default model for Pi',
  'Default Codex model',
  'Default Pi model',
];

try {
  // Claude Code and Codex are installed.
  await load();
  // Group by harness: a harness has a row from its first chat in the project until its last one is gone.
  same('the tree names the one with a chat', await inTree(), ['Codex']);
  const { session } = await call('POST', '/sessions', {
    projectId: project.id,
    harnessId: 'claude',
    text: 'First chat',
  });
  await treeRow('Claude Code').waitFor();
  same('a first chat brings its harness', await inTree(), ['Codex', 'Claude Code']);
  await page.screenshot({ path: `${shots}/tree.png` });
  await page.waitForTimeout(2500);
  await call('DELETE', `/sessions/${session.id}`);
  await treeRow('Claude Code').waitFor({ state: 'detached' });
  same('and the last one takes it away', await inTree(), ['Codex']);
  same('a project without chats', await emptyProject(), { rows: 0, words: 1 });
  let menu = await plusMenu();
  same(
    'so does "+"',
    (await menu.getByRole('menuitem').allInnerTexts()).map((t) => t.split('\n').at(-2)),
    ['Codex', 'Claude Code'],
  );
  await page.screenshot({ path: `${shots}/plus-menu.png` });
  await settings('Models');
  await page.getByText('Default Codex model', { exact: true }).waitFor();
  same('Settings → Models', await labels(modelRows), [
    'Claude Code role mappings',
    'Default model for Codex',
    'Default Codex model',
  ]);
  await page.getByText('Default Codex model', { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/settings-models.png` });
  await settings('Harnesses');
  await page.getByText('Available to install', { exact: true }).waitFor();
  await page.screenshot({ path: `${shots}/settings-harnesses.png` });

  // The phone.
  const phone = await open({ ...devices['iPhone 15'], colorScheme: 'dark' });
  const phoneList = async (name) => {
    await phone.goto(base);
    await phone.getByRole('button', { name: 'Phone Settings', exact: true }).click();
    await phone.getByRole('button', { name: 'Harnesses and models' }).click();
    await phone.getByText('Default harness', { exact: true }).waitFor();
    await phone.screenshot({ path: `${shots}/phone-${name}.png` });
    const found = [];
    for (const n of names) if (await phone.getByText(n, { exact: true }).count()) found.push(n);
    return found;
  };
  same('Phone Settings', await phoneList('two'), ['Codex', 'Claude Code']);
  await phone.getByRole('button', { name: /^Default harness/ }).click();
  await phone.getByText('Automatic', { exact: true }).waitFor();
  same('the phone default harness', await phone.getByText('Pi', { exact: true }).count(), 0);

  // None is installed.
  await call('POST', '/harnesses/codex/uninstall');
  await call('POST', '/harnesses/claude/uninstall');
  await load();
  same('the tree keeps the one with a chat', await inTree(), ['Codex']);
  await treeRow('Codex').hover();
  same(
    'without a "+"',
    await page.getByRole('button', { name: `New Codex session in ${project.name}` }).count(),
    0,
  );
  await settings('Models');
  await page.getByRole('button', { name: 'Restore defaults' }).waitFor();
  same('Settings → Models with none', await labels(modelRows), []);
  await page.keyboard.press('Escape');
  await load();
  menu = await plusMenu();
  same(
    '"+" says that there is none',
    await menu.getByText('No harness installed', { exact: true }).count(),
    1,
  );
  await page.screenshot({ path: `${shots}/plus-menu-none.png` });
  await page.keyboard.press('Escape');
  const mode = page.getByRole('button', { name: 'No harness is installed', exact: true });
  same("the message box names no harness's permission mode", await mode.isDisabled(), true);
  same('nor its rules', await page.getByRole('button', { name: /Permission mode/ }).count(), 0);
  menu = await plusMenu();
  await menu.getByText('No harness installed', { exact: true }).click();
  await page.getByText('Available to install', { exact: true }).waitFor();
  const top = async (words) =>
    (await page.getByText(words, { exact: true }).first().boundingBox()).y;
  same(
    'Install stands above the helper settings',
    (await top('Available to install')) < (await top('Helpers at once for one chat')),
    true,
  );
  await page.screenshot({ path: `${shots}/settings-harnesses-none.png` });
  same(
    'and leads to Install for all four',
    await page.getByRole('button', { name: /^Install/ }).count(),
    4,
  );
  same('Phone Settings with none', await phoneList('none'), []);
  same(
    'and says so',
    await phone.getByText('No harness is installed.', { exact: false }).count(),
    1,
  );

  // Pi is installed: what was saved for it is back.
  await call('POST', '/harnesses/pi/install');
  await load();
  menu = await plusMenu();
  same('Pi is under "+"', await menu.getByRole('menuitem').count(), 1);
  await page.keyboard.press('Escape');
  await settings('Models');
  await page.getByText('Default Pi model', { exact: true }).waitFor();
  same('and in Settings → Models', await labels(modelRows), [
    'Default model for Pi',
    'Default Pi model',
  ]);
  same(
    'with its saved model',
    (await call('GET', '/settings')).litellm.defaultPiModel,
    'my-pi-model',
  );
} catch (error) {
  failures.push(String(error));
  await page.screenshot({ path: `${shots}/failed.png` });
  console.log(error);
} finally {
  await browser.close();
}
console.log(`${checks - failures.length} of ${checks} checks passed`);
process.exit(failures.length ? 1 : 0);
