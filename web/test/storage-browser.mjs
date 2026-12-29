// Settings → Storage (SETTINGS.md "Storage"): every item Sink keeps with its size and Delete, the total,
// Delete asks first and says what is lost, a worktree made outside Sink is marked, and Delete really frees it.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=/tmp/fk/projects \
//   node web/test/storage-browser.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const projectsDir = process.env.SINK_PROJECTS_DIR ?? '/tmp/fk/projects';
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};

const repo = fs.mkdtempSync(path.join(projectsDir, 'storage-'));
const git = (cwd, ...a) =>
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd });
fs.writeFileSync(path.join(repo, 'a.txt'), 'hi\n');
git(repo, 'init', '-q');
git(repo, 'add', '.');
git(repo, 'commit', '-qm', 'init');
const outside = `${repo}-wt-outside`;
git(repo, 'worktree', 'add', '-q', '-b', 'outside-branch', outside);
fs.writeFileSync(path.join(outside, 'b.txt'), 'not merged\n');
git(outside, 'add', '.');
git(outside, 'commit', '-qm', 'work in the worktree');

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
  const projectId = (
    await (await page.request.post(base + '/api/projects', { data: { path: repo } })).json()
  ).project.id;
  const name = path.basename(repo);
  // A session with a turn, and a Blank Chat draft.
  const made = await page.request.post(base + '/api/sessions', {
    data: { projectId, harnessId: 'pi', text: 'hello storage' },
  });
  check('a session was made', made.ok(), String(made.status()));
  await page.waitForTimeout(2500);
  await page.request.put(`${base}/api/projects/${projectId}/draft`, {
    data: { text: 'unsent words', attachments: [] },
  });

  const open = async () => {
    await page.reload();
    await main.waitFor();
    await page.waitForTimeout(800);
    await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
    await page.getByRole('button', { name: 'Storage', exact: true }).first().click();
    await page.locator('[data-sink-storage-total]').waitFor();
    await page.waitForFunction(
      () =>
        !document.querySelector('[data-sink-storage-total]')?.textContent?.includes('Working out'),
      null,
      { timeout: 60_000 },
    );
  };
  await open();
  const item = (id) => page.locator(`[data-sink-storage-item="${id}"]`);
  const rowText = async (id) =>
    (
      await item(id)
        .innerText()
        .catch(() => '')
    ).replace(/\s+/g, ' ');
  check(
    'total is shown',
    /\d+(\.\d)? (KB|MB|GB)/.test(await page.locator('[data-sink-storage-total]').innerText()),
  );
  check(
    'Restore defaults is not offered in Storage',
    !(await page
      .getByRole('button', { name: 'Restore defaults' })
      .isVisible()
      .catch(() => false)),
  );
  check('the project has a group', await page.getByText(name, { exact: true }).first().isVisible());
  check(
    'session copies listed with a size',
    /Session copies.*\d+ (KB|MB)/.test(await rowText(`session-copies:${projectId}`)),
    await rowText(`session-copies:${projectId}`),
  );
  check(
    'drafts listed',
    (await rowText(`drafts:${projectId}`)).includes('1 draft'),
    await rowText(`drafts:${projectId}`),
  );
  const wtRow = page.locator(`[data-sink-storage-item^="worktree:${projectId}:"]`).first();
  check(
    'the outside worktree is marked as made outside Sink',
    (await wtRow.innerText().catch(() => '')).includes('Made outside Sink'),
  );
  check(
    'harness lists listed',
    (await page.locator('[data-sink-storage-item^="harness-lists:"]').count()) > 0,
  );
  await page.screenshot({ path: '/tmp/storage-list.png', fullPage: true });

  // Delete asks first and says what is lost.
  await item(`drafts:${projectId}`).getByRole('button', { name: 'Delete' }).click();
  const dialog = page.getByRole('dialog').last();
  await dialog.waitFor();
  check(
    'Delete asks first, saying what is lost',
    (await dialog.innerText()).includes('not sent'),
    await dialog.innerText(),
  );
  await page.screenshot({ path: '/tmp/storage-dialog.png' });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  check('Cancel keeps the item', await item(`drafts:${projectId}`).isVisible());
  await item(`drafts:${projectId}`).getByRole('button', { name: 'Delete' }).click();
  await page
    .getByRole('dialog')
    .last()
    .getByRole('button', { name: 'Delete', exact: true })
    .click();
  await item(`drafts:${projectId}`)
    .waitFor({ state: 'detached', timeout: 15_000 })
    .catch(() => {});
  check(
    'drafts item gone after Delete',
    !(await item(`drafts:${projectId}`)
      .isVisible()
      .catch(() => false)),
  );
  const boot = await (await page.request.get(base + '/api/bootstrap')).json();
  check(
    'the Blank Chat draft is empty on the server',
    !boot.blankDrafts?.[projectId]?.text,
    JSON.stringify(boot.blankDrafts?.[projectId]),
  );
  // The open page doesn't put the deleted draft back.
  await page.waitForTimeout(3000);
  const boot2 = await (await page.request.get(base + '/api/bootstrap')).json();
  check(
    'the open page does not save the deleted draft again',
    !boot2.blankDrafts?.[projectId]?.text,
    JSON.stringify(boot2.blankDrafts?.[projectId]),
  );

  // Session copies: the harness still has the session, so the session stays and only its copy goes.
  const sessionsBefore = (
    await (await page.request.get(base + '/api/bootstrap')).json()
  ).sessions.filter((s) => s.projectId === projectId);
  await item(`session-copies:${projectId}`).getByRole('button', { name: 'Delete' }).click();
  const d2 = page.getByRole('dialog').last();
  check(
    'session copy dialog says what happens',
    /new session copy|leave the Project/.test(await d2.innerText()),
    await d2.innerText(),
  );
  await d2.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.waitForTimeout(1500);
  const sessionsAfter = (
    await (await page.request.get(base + '/api/bootstrap')).json()
  ).sessions.filter((s) => s.projectId === projectId);
  const keptByHarness = sessionsBefore
    .filter((s) => s.externalSessionId && !s.readOnly)
    .map((s) => s.id);
  check(
    'sessions the harness still has stay in the tree',
    keptByHarness.every((id) => sessionsAfter.some((s) => s.id === id)),
    JSON.stringify({ keptByHarness, after: sessionsAfter.map((s) => s.id) }),
  );

  // Worktree made outside Sink: Delete removes its folder and keeps its branch.
  await wtRow.getByRole('button', { name: 'Delete' }).click();
  await page
    .getByRole('dialog')
    .last()
    .getByRole('button', { name: 'Delete', exact: true })
    .click();
  await page.waitForTimeout(2000);
  check('worktree folder deleted', !fs.existsSync(outside));
  check(
    'worktree branch kept (not merged)',
    git(repo, 'branch', '--list', 'outside-branch').toString().includes('outside-branch'),
  );
  await page.screenshot({ path: '/tmp/storage-after.png', fullPage: true });
} finally {
  await browser.close();
}
console.log(`Settings → Storage: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
