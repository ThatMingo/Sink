// Git notices what changes outside its Panel (owner, 2026-12-27): a file changed two folders down shows in Git and in
// File Explorer by itself, and a commit made in a Terminal takes the marks away there and in the Code Editor.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=/tmp/fk/projects node web/test/git-notices-browser.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};
const until = async (test, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await test()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
};
const folder = fs.mkdtempSync(
  path.join(process.env.SINK_PROJECTS_DIR ?? '/tmp/fk/projects', 'notice-'),
);
const git = (...args) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], {
    cwd: folder,
  });
const file = path.join(folder, 'src', 'deep', 'shapes.ts');
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, 'one\ntwo\nthree\n');
git('init', '-q', '-b', 'main');
git('add', '-A');
git('commit', '-qm', 'first');

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(8000);
// Holds the page's live connections, so they can be cut and kept from coming back for a while.
await page.addInitScript(() => {
  const Real = window.WebSocket;
  window.lost = false;
  window.open_ = [];
  window.WebSocket = class extends Real {
    constructor(...a) {
      super(...(window.lost ? ['ws://127.0.0.1:1/'] : a));
      window.open_.push(this);
    }
  };
});
/** The connection is gone while `meanwhile` happens, and then comes back. */
const lose = async (meanwhile) => {
  await page.evaluate(() => {
    window.lost = true;
    for (const s of window.open_) s.close();
  });
  await page.waitForTimeout(300);
  meanwhile();
  await page.waitForTimeout(1500);
  await page.evaluate(() => (window.lost = false));
};
let projectId;
try {
  await page.request.post(base + '/api/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
  projectId = (
    await (await page.request.post(base + '/api/projects', { data: { path: folder } })).json()
  ).project.id;
  await page.request.post(base + '/api/layout/reset', { data: {} });
  const { layout } = await (await page.request.get(base + '/api/bootstrap')).json();
  await page.request.put(base + '/api/layout', {
    data: { layout: { ...layout, activeProjectId: projectId, activeSessionId: null } },
  });
  await page.goto(base);
  const icon = (name) => page.locator(`[aria-label="${name}"]`).first();
  await icon('Git').click();
  const inGit = page.getByText('shapes.ts');
  await page.waitForTimeout(1500);
  check('nothing changed yet', (await inGit.count()) === 0);
  fs.writeFileSync(file, 'one\nTWO\nthree\n');
  check('a change two folders down shows by itself', await until(async () => await inGit.count()));

  await inGit.first().click();
  const green = page.locator('.cm-sink-added-line');
  check('its changed line is marked', await until(async () => (await green.count()) === 1));
  git('commit', '-qam', 'second');
  check('after a commit elsewhere the mark goes', await until(async () => !(await green.count())));

  await icon('File Explorer').click();
  await page.getByText('src', { exact: true }).first().click();
  await page.getByText('deep', { exact: true }).first().click();
  const row = page.locator('[data-sink-file-tree] [role=button]', { hasText: 'shapes.ts' });
  await row.waitFor();
  const letter = async () => /M$/.test((await row.innerText()).trim());
  await page.waitForTimeout(500);
  check('no letter in File Explorer', !(await letter()));
  fs.writeFileSync(file, 'one\nTWO\nTHREE\n');
  check('the letter M comes', await until(letter));
  git('commit', '-qam', 'third');
  check('and goes with the commit', await until(async () => !(await letter())));

  // The same for a commit made while the connection was lost: nobody tells the page about it later.
  fs.writeFileSync(file, 'one\nTWO\nTHREE\nfour\n');
  await until(letter);
  await icon('Git').click();
  await inGit.first().click();
  check('marked again', await until(async () => (await green.count()) === 1));
  await icon('File Explorer').click();
  await row.waitFor();
  check('a letter again', await until(letter));
  await lose(() => git('commit', '-qam', 'fourth'));
  check('after a lost connection the letter goes', await until(async () => !(await letter())));
  check('and the mark', await until(async () => !(await green.count())));
} finally {
  if (projectId) await page.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  await browser.close();
  fs.rmSync(folder, { recursive: true, force: true });
}
console.log(`${checks - failed} of ${checks} checks passed`);
process.exit(failed ? 1 : 0);
