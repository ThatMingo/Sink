// M2c part 4: the Git Panel works through the Workspace. A merge in progress shows its banner (named from Git's merge
// message) and its conflicts (text opens in the Code Editor; a picture, or a link out of the project, says to use the
// Terminal), and a change made outside Sink shows by itself (the Workspace watches the repository).
// Run against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=<fake>/projects \
//   node web/test/git-workspace-browser.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/git-workspace-shots';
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

const projectsDir = process.env.SINK_PROJECTS_DIR ?? '/tmp/fk/projects';
fs.mkdirSync(projectsDir, { recursive: true });
const repo = fs.mkdtempSync(path.join(projectsDir, 'git-ws-'));
const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'git-ws-outside-'));
const git = (...a) =>
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: repo });
git('init', '-q');
fs.writeFileSync(path.join(repo, 'note.txt'), 'start\n');
git('add', '.');
git('commit', '-qm', 'init');
const main = git('symbolic-ref', '--short', 'HEAD').toString().trim();
git('switch', '-q', '-c', 'feature');
fs.writeFileSync(path.join(repo, 'note.txt'), 'from feature\n');
fs.writeFileSync(path.join(repo, 'img.bin'), Buffer.from([0, 1, 2]));
fs.writeFileSync(path.join(outside, 'target.txt'), 'outside\n');
fs.symlinkSync(path.join(outside, 'target.txt'), path.join(repo, 'linked.txt'));
git('add', '.');
git('commit', '-qm', 'feature');
git('switch', '-q', main);
fs.writeFileSync(path.join(repo, 'note.txt'), 'from main\n');
fs.writeFileSync(path.join(repo, 'img.bin'), Buffer.from([0, 9, 9]));
fs.writeFileSync(path.join(repo, 'linked.txt'), 'plain\n');
git('add', '.');
git('commit', '-qm', 'main');
try {
  git('merge', 'feature');
} catch {
  // The conflicts are the point.
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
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
  const projectId = (
    await (await page.request.post(`${base}/api/projects`, { data: { path: repo } })).json()
  ).project.id;
  await page.request.post(`${base}/api/layout/reset`, { data: {} });
  const saved = (await (await page.request.get(`${base}/api/bootstrap`)).json()).layout;
  await page.request.put(`${base}/api/layout`, {
    data: { layout: { ...saved, activeProjectId: projectId, activeSessionId: null } },
  });
  await page.reload();
  await mainArea.waitFor();
  await page.keyboard.press('Escape');
  await page.locator('[aria-label="Git"]').first().click();

  const banner = page.getByText('Merging feature', { exact: true });
  await banner.waitFor({ timeout: 15000 }).catch(() => {});
  check('the merge banner names the branch', await banner.isVisible());
  // Git keeps the plain file beside the link as "linked.txt~HEAD", a fourth conflicted file.
  check('four conflicted files', await page.getByText('4 conflicted files').first().isVisible());
  const reasons = await page
    .getByText('Resolve it in the Terminal Panel.', { exact: false })
    .allTextContents();
  check(
    'the picture says it is a binary file',
    reasons.some((r) => r.startsWith('Binary file')),
    JSON.stringify(reasons),
  );
  check(
    'the link out of the project is not read',
    reasons.some((r) => r.startsWith('File cannot be opened')),
    JSON.stringify(reasons),
  );
  check('the text files can be opened (no reason under them)', reasons.length === 2);
  await page.screenshot({ path: `${shots}/git-merge-conflicts.png` });

  // Outside Sink: the merge is given up and a new file appears; the Git Panel follows by itself.
  git('merge', '--abort');
  fs.writeFileSync(path.join(repo, 'new-outside.txt'), 'hi\n');
  const appeared = await page
    .getByText('new-outside.txt', { exact: true })
    .first()
    .waitFor({ timeout: 15000 })
    .then(
      () => true,
      () => false,
    );
  check('a change made outside Sink shows by itself', appeared);
  check('the merge banner went away by itself', !(await banner.isVisible()));
  await page.screenshot({ path: `${shots}/git-after-outside-change.png` });
  check('no page errors', errors.length === 0, errors.join(' | '));
} finally {
  await browser.close();
  fs.rmSync(outside, { recursive: true, force: true });
}
console.log(`Git Panel through the Workspace: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
