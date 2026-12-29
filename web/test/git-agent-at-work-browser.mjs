// The Git Panel in a project that is a folder of a bigger repository: a file resolved in the Code Editor is staged where
// it is (and not another file of the same name at the top of the repository), and a worktree can't be deleted while an
// agent works in the repository, neither on the screen nor by asking the server.
// Run against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=<fake>/projects \
//   node web/test/git-agent-at-work-browser.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/git-agent-shots';
fs.mkdirSync(shots, { recursive: true });
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${ok ? '' : info}`);
};

const projectsDir = process.env.SINK_PROJECTS_DIR ?? '/tmp/sink-fake/projects';
const repo = fs.mkdtempSync(path.join(projectsDir, 'big-'));
const project = path.join(repo, 'app');
const git = (...a) =>
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], {
    cwd: repo,
  }).toString();
const write = (text) => {
  fs.writeFileSync(path.join(repo, 'note.txt'), `top\n`);
  fs.writeFileSync(path.join(project, 'note.txt'), `${text}\n`);
};
fs.mkdirSync(project);
git('init', '-q');
write('start');
git('add', '.');
git('commit', '-qm', 'init');
git('worktree', 'add', '-q', '-b', 'other', `${repo}-tree`);
git('switch', '-q', '-c', 'feature');
write('from feature');
git('commit', '-qam', 'feature');
git('switch', '-q', '-');
write('from main');
git('commit', '-qam', 'main');
try {
  git('merge', 'feature');
} catch {
  // The conflict is the point.
}
fs.writeFileSync(path.join(repo, 'note.txt'), 'top, changed and not staged\n');

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const until = async (ok) => {
  for (let i = 0; i < 60; i += 1) {
    if (await ok()) return true;
    await page.waitForTimeout(250);
  }
  return false;
};
try {
  await page.goto(base);
  const login = page.locator('#sink-login-username');
  const mainArea = page.locator('[data-sink-main-area]');
  await login.or(mainArea).first().waitFor();
  if (await login.isVisible()) {
    await login.fill('admin');
    await page
      .locator('input[type=password]')
      .fill(process.env.SINK_PASSWORD ?? 'test-pass-secret-123');
    await page.locator('button[type=submit]').click();
  }
  await mainArea.waitFor();
  const api = async (method, url, data) =>
    page.request.fetch(`${base}/api${url}`, { method, ...(data ? { data } : {}) });
  const projectId = (await (await api('POST', '/projects', { path: project })).json()).project.id;
  await api('POST', '/layout/reset', {});
  const saved = (await (await api('GET', '/bootstrap')).json()).layout;
  await api('PUT', '/layout', {
    layout: { ...saved, activeProjectId: projectId, activeSessionId: null },
  });
  await page.reload();
  await mainArea.waitFor();
  await page.keyboard.press('Escape');
  await page.locator('[aria-label="Git"]').first().click();

  // 1. The conflict, resolved in the Code Editor.
  await page.getByText('1 conflicted file').first().waitFor();
  await page.getByText('note.txt', { exact: true }).first().click();
  await page.getByText('Keep mine').first().click();
  await page.locator('.cm-content').first().click();
  await page.keyboard.press('ControlOrMeta+s');
  const staged = () => git('diff', '--cached', '--name-only').trim();
  const inConflict = () => git('ls-files', '--unmerged').trim();
  check('the resolved file is staged', await until(() => inConflict() === ''), inConflict());
  check('the file of the same name at the top is not', !staged().split('\n').includes('note.txt'));
  git('commit', '-qm', 'merged');

  // 2. A worktree, while an agent works in the project.
  await page.getByText('Worktrees', { exact: true }).first().click();
  const trash = page.locator('button[aria-label="Delete worktree"]');
  await page.getByText('other', { exact: true }).first().hover();
  check('at rest Delete is offered', await until(() => trash.first().isEnabled()));
  await page.locator('textarea[placeholder^="Message"]').first().fill('a long one');
  await page.keyboard.press('Enter');
  // The row shows its buttons under the mouse, which has to move again once the Panel is drawn anew for the new chat.
  const overRow = async () => {
    await page.mouse.move(800, 400);
    await page.getByText('other', { exact: true }).first().hover();
  };
  const why = page.locator('button[aria-label^="An agent is working in this repository"]');
  check(
    'while an agent works it is grayed out and says why',
    (await until(async () => (await overRow(), why.count()))) && (await why.first().isDisabled()),
  );
  await page.screenshot({ path: `${shots}/worktree.png` });
  const asked = await api('POST', `/projects/${projectId}/git/worktrees/delete`, {
    path: `${repo}-tree`,
  });
  check('asking the server is refused too', asked.status() === 409, String(asked.status()));
  check('the worktree is still there', fs.existsSync(path.join(`${repo}-tree`, 'note.txt')));

  const stop = page.getByRole('button', { name: /^Stop/ }).first();
  await stop.click();
  check(
    'after the agent it is offered again',
    await until(async () => (await overRow(), trash.count())),
  );
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (err) {
  await page.screenshot({ path: `${shots}/failed.png` });
  throw err;
} finally {
  await browser.close();
}
console.log(`Git in a folder of a repository: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
