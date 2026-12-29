// GPT's last M3 check, F1: words typed while a save was under way were replaced by the text that was sent. Every box
// that is saved or emptied after a wait keeps what was typed meanwhile: Pi's rules (Settings → Harnesses → Pi), the
// commit message (after a commit; Write message is in
// git-write-message-browser.mjs) and Add harness.
// Run against a fresh fake Sink:
//   SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=<fake folder>/projects node web/test/typing-while-saving-browser.mjs
// The answers are held back in the browser for as long as it takes to type.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/typing-while-saving-shots';
fs.mkdirSync(shots, { recursive: true });
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};

const projectsDir = process.env.SINK_PROJECTS_DIR;
if (!projectsDir) throw new Error('Give SINK_PROJECTS_DIR: the fake Sink projects folder.');
fs.mkdirSync(projectsDir, { recursive: true });
const repo = fs.mkdtempSync(path.join(projectsDir, 'typing-'));
const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' });
git('init', '-q');
git('config', 'user.email', 't@t');
git('config', 'user.name', 't');
fs.writeFileSync(path.join(repo, 'a.txt'), 'hi\n');
git('add', '.');
git('commit', '-qm', 'init');
fs.writeFileSync(path.join(repo, 'b.txt'), 'hello\n');
git('add', 'b.txt');

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(10000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
/** Holds back the answer to the next `method` request to `url`: `reached` once the server answered, then `release`. */
const hold = async (url, method, answer) => {
  let release, reached;
  const wait = new Promise((r) => (release = r));
  const there = new Promise((r) => (reached = r));
  await page.route(url, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    const response = answer ? null : await route.fetch();
    reached();
    await wait;
    await (answer ? route.fulfill({ json: answer }) : route.fulfill({ response }));
    await page.unroute(url);
  });
  return { reached: there, release };
};

try {
  await page.goto(base);
  await page.emulateMedia({ colorScheme: 'dark' });
  const login = page.locator('#sink-login-username');
  const main = page.locator('[data-sink-main-area]');
  await login.or(main).first().waitFor();
  if (await login.isVisible()) {
    await login.fill('admin');
    await page
      .locator('input[type=password]')
      .fill(process.env.SINK_PASSWORD ?? 'test-pass-secret-123');
    await page.locator('button[type=submit]').click();
  }
  await main.waitFor();
  const projectId = (
    await (await page.request.post(`${base}/api/projects`, { data: { path: repo } })).json()
  ).project.id;
  await page.request.post(`${base}/api/layout/reset`, { data: {} });
  const saved = (await (await page.request.get(`${base}/api/bootstrap`)).json()).layout;
  await page.request.put(`${base}/api/layout`, {
    data: { layout: { ...saved, activeProjectId: projectId, activeSessionId: null } },
  });
  await page.reload();
  await main.waitFor();

  // Pi's rules.
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Harnesses', exact: true }).first().click();
  const part = page.locator('[data-rules-file="pi"]'); // Pi's card starts open.
  await part.getByRole('button', { name: 'Open', exact: true }).click();
  const box = part.locator('textarea');
  await box.waitFor();
  const disk = async () =>
    (await (await page.request.get(`${base}/api/harnesses/pi/rules-file`)).json()).text;
  const allow = '{ "defaultMode": "allow" }';
  const deny = '{ "defaultMode": "deny" }';
  await box.fill(allow);
  let answer = await hold('**/api/harnesses/pi/rules-file', 'PUT');
  await part.getByRole('button', { name: 'Save', exact: true }).click();
  await answer.reached;
  await box.fill(deny);
  answer.release();
  await part.getByRole('button', { name: 'Save', exact: true }).waitFor();
  check("Pi's rules: what was typed meanwhile stays", (await box.inputValue()) === deny);
  check('it does not say Saved', (await part.getByText('Saved.', { exact: true }).count()) === 0);
  check('the file holds what was saved', (await disk()) === allow, await disk());
  await page.screenshot({ path: path.join(shots, 'rules-typed-meanwhile.png') });
  const saveButton = part.getByRole('button', { name: 'Save', exact: true });
  check('Save is ready for the new words', await saveButton.isEnabled());
  if (await saveButton.isEnabled()) {
    await saveButton.click();
    await part.getByText('Saved.', { exact: true }).waitFor();
  }
  check('the next Save saves them', (await disk()) === deny, await disk());

  // Add harness.
  const add = page.locator('#setting-add-harness');
  const [name, command] = [add.locator('input').nth(0), add.locator('input').nth(1)];
  await name.fill('First');
  await command.fill('/bin/true');
  answer = await hold('**/api/**', 'POST');
  await add.getByRole('button').last().click();
  await answer.reached;
  await name.fill('Second');
  answer.release();
  await page.waitForFunction(
    () => document.querySelectorAll('#setting-add-harness input')[1].value === '',
  );
  check('Add harness: a name typed meanwhile stays', (await name.inputValue()) === 'Second');
  await name.fill('');
  await page.keyboard.press('Escape');

  // The commit message.
  await page.reload();
  await main.waitFor();
  const message = page.getByPlaceholder('Commit message');
  if (!(await message.isVisible())) await page.locator('[aria-label="Git"]').first().click();
  await message.waitFor();
  await message.fill('Add b');
  answer = await hold('**/git/commit', 'POST');
  await message.press('Control+Enter');
  await answer.reached;
  await message.fill('Next: c');
  answer.release();
  await page.waitForTimeout(500);
  check('Commit: words typed meanwhile stay', (await message.inputValue()) === 'Next: c');
  check('the commit has its own message', git('log', '-1', '--format=%s').trim() === 'Add b');
  await page.screenshot({ path: path.join(shots, 'commit-typed-meanwhile.png') });
  fs.writeFileSync(path.join(repo, 'c.txt'), 'c\n');
  git('add', 'c.txt');
  await page.getByText('c.txt').first().waitFor();
  await message.press('Control+Enter');
  await page.waitForFunction(
    () => document.querySelector('[placeholder="Commit message"]').value === '',
  );
  check(
    'a commit nobody types into empties the box',
    git('log', '-1', '--format=%s').trim() === 'Next: c',
  );
  check('no page errors', errors.length === 0, errors.join('; '));
} catch (err) {
  failed += 1;
  console.log('FAIL', err.message);
  await page.screenshot({ path: path.join(shots, 'failure.png') });
} finally {
  await browser.close();
  console.log(`${checks - failed}/${checks} checks`);
  process.exitCode = failed ? 1 : 0;
}
