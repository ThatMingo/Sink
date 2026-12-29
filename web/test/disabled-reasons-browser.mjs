// A grayed-out button says why (APP-BASICS.md "Menus"; GIT.md "Remotes"; RUN.md "Test"):
// Fetch, Pull and Push name the missing remote, and Run tests is grayed out until a test command is set.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/disabled-reasons-browser.mjs
// Makes a Git repository with no remote inside the fake Sink's projects folder: SINK_PROJECTS_DIR (the fake server's
// <folder>/projects, default /tmp/fk/projects).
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

const projectsDir = process.env.SINK_PROJECTS_DIR ?? '/tmp/fk/projects';
const repo = fs.mkdtempSync(path.join(projectsDir, 'reasons-'));
{
  fs.writeFileSync(path.join(repo, 'a.txt'), 'hi\n');
  const git = (...a) =>
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: repo });
  git('init', '-q');
  git('add', '.');
  git('commit', '-qm', 'init');
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
try {
  await page.goto(base);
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
  const made = await page.request.post(base + '/api/projects', { data: { path: repo } });
  const projectId = (await made.json()).project?.id;
  check('project added', Boolean(projectId), String(made.status()));
  await page.request.post(base + '/api/layout/reset', { data: {} });
  // Make the new project the active one (the saved layout keeps it).
  const saved = (await (await page.request.get(base + '/api/bootstrap')).json()).layout;
  await page.request.put(base + '/api/layout', {
    data: { layout: { ...saved, activeProjectId: projectId, activeSessionId: null } },
  });
  await page.reload();
  await main.waitFor();
  await page.waitForTimeout(1000);

  // Git: grayed out, and the tooltip names the reason.
  await page.locator('[aria-label="Git"]').first().click();
  await page.waitForTimeout(1200);
  for (const name of ['Fetch', 'Pull', 'Push']) {
    const btn = page.locator(`button[aria-label="${name}"]`).first();
    check(`${name} grayed out without a remote`, await btn.isDisabled());
    await btn.hover({ force: true });
    await page.waitForTimeout(300);
    const tip = (await page.locator('[role=tooltip]').allInnerTexts()).join(' ');
    check(`${name} says why`, tip.includes('Add a remote first.'), JSON.stringify(tip));
    await page.mouse.move(700, 450);
    await page.waitForTimeout(150);
  }
  await page.screenshot({ path: '/tmp/disabled-reasons-git.png' });

  // Test: turn the Test Module On and put its Panel in a Tile next to the Chat, with no test command set.
  await page.request.patch(base + '/api/settings', {
    data: { modules: { enabled: { test: true } } },
  });
  await page.request
    .put(`${base}/api/projects/${projectId}/commands/test`, { data: { command: '' } })
    .catch(() => {});
  const layout = (await (await page.request.get(base + '/api/bootstrap')).json()).layout;
  const tile = (id) => ({
    kind: 'tile',
    id: 'tile-' + id,
    visible: true,
    section: { id: 'sec-tile-' + id, items: [id], activeItemId: id, weight: 1 },
  });
  layout.mainTiles = {
    kind: 'split',
    id: 'split-main-row',
    direction: 'row',
    weights: [0.5, 0.5],
    children: [tile('chat'), tile('test')],
  };
  await page.request.put(base + '/api/layout', { data: { layout } });
  await page.reload();
  await main.waitFor();
  await page.waitForTimeout(1500);
  const run = page.getByRole('button', { name: 'Run tests', exact: true }).first();
  check('Run tests grayed out with no test command', await run.isDisabled());
  await run.hover({ force: true });
  await page.waitForTimeout(300);
  const tip = (await page.locator('[role=tooltip]').allInnerTexts()).join(' ');
  check('Run tests says why', tip.includes('Set the test command first.'), JSON.stringify(tip));
  await page.screenshot({ path: '/tmp/disabled-reasons-test.png' });

  // With a command set, Run tests can be used.
  await page.request.put(`${base}/api/projects/${projectId}/commands/test`, {
    data: { command: 'true' },
  });
  await page.reload();
  await main.waitFor();
  await page.waitForTimeout(1500);
  check(
    'Run tests usable once a test command is set',
    !(await page.getByRole('button', { name: 'Run tests', exact: true }).first().isDisabled()),
  );
} finally {
  await page.request
    .patch(base + '/api/settings', { data: { modules: { enabled: { test: false } } } })
    .catch(() => {});
  await page.request.post(base + '/api/layout/reset', { data: {} }).catch(() => {});
  await browser.close();
}
console.log(`Grayed-out buttons say why: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
