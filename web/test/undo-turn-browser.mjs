// M2c part 5: Undo turn works through the Workspace. A turn of the fake harness edits four files ("files"); the
// reply lists them, Undo turn asks first, then puts the changed file back as it was and removes the new ones.
// Run against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=<fake>/projects \
//   node web/test/undo-turn-browser.mjs
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/undo-turn-shots';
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
const repo = fs.mkdtempSync(path.join(projectsDir, 'undo-'));
fs.mkdirSync(path.join(repo, 'src/components'), { recursive: true });
fs.writeFileSync(path.join(repo, 'src/components/Nav.tsx'), 'export const Nav = 1;\n', {
  mode: 0o755,
});

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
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
  const sessionId = (
    await (
      await page.request.post(`${base}/api/sessions`, {
        data: { projectId, harnessId: 'claude', text: 'files please' },
      })
    ).json()
  ).session.id;
  await page.request.post(`${base}/api/layout/reset`, { data: {} });
  const saved = (await (await page.request.get(`${base}/api/bootstrap`)).json()).layout;
  await page.request.put(`${base}/api/layout`, {
    data: { layout: { ...saved, activeProjectId: projectId, activeSessionId: sessionId } },
  });
  for (let i = 0; i < 100; i++) {
    const s = await (await page.request.get(`${base}/api/sessions/${sessionId}`)).json();
    if (s.turns?.at(-1)?.completedAt) break;
    await page.waitForTimeout(150);
  }
  await page.reload();
  await mainArea.waitFor();

  const undo = page.getByRole('button', { name: 'Undo turn' }).first();
  await undo.waitFor({ timeout: 15000 }).catch(() => {});
  check('the reply offers Undo turn', await undo.isVisible());
  const listed = await page.getByText('Nav.tsx').count();
  check('the reply lists the changed file', listed > 0);
  check(
    'the agent changed the file on disk',
    fs.readFileSync(path.join(repo, 'src/components/Nav.tsx'), 'utf8') !==
      'export const Nav = 1;\n',
  );
  await page.screenshot({ path: `${shots}/undo-turn-reply.png` });
  await undo.click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${shots}/undo-turn-dialog.png` });
  await dialog.getByRole('button', { name: 'Undo turn' }).click();
  await page
    .getByText('Turn undone')
    .first()
    .waitFor({ timeout: 15000 })
    .catch(() => {});
  check(
    'the reply says the turn was undone',
    await page.getByText('Turn undone').first().isVisible(),
  );
  const nav = path.join(repo, 'src/components/Nav.tsx');
  check(
    'the changed file is back as it was',
    fs.readFileSync(nav, 'utf8') === 'export const Nav = 1;\n',
  );
  check('with its permissions', (fs.statSync(nav).mode & 0o777) === 0o755);
  check(
    'the new files are gone',
    ['src/styles/nav.css', 'src/components/Header.tsx', 'src/data/links.ts'].every(
      (f) => !fs.existsSync(path.join(repo, f)),
    ),
  );
  await page.screenshot({ path: `${shots}/undo-turn-done.png` });
  // The reply ended, but its background subagent still works and the agent goes on after it: Undo turn waits for that.
  const later = (
    await (
      await page.request.post(`${base}/api/sessions`, {
        data: { projectId, harnessId: 'claude', text: 'files, and it resumes' },
      })
    ).json()
  ).session.id;
  await page.request.put(`${base}/api/layout`, {
    data: { layout: { ...saved, activeProjectId: projectId, activeSessionId: later } },
  });
  await page.reload();
  await mainArea.waitFor();
  const session = async () =>
    (await (await page.request.get(`${base}/api/sessions/${later}`)).json()).session;
  const until = async (ok) => {
    for (let i = 0; i < 120; i++) {
      if (await ok()) return true;
      await page.waitForTimeout(100);
    }
    return false;
  };
  const rests = await until(async () => {
    const s = await session();
    return !s.activeTurnId && s.signs.agentsWorking;
  });
  await undo.waitFor();
  check('the subagent works after the reply', rests);
  check('Undo turn waits for it', await undo.isDisabled());
  await page.screenshot({ path: `${shots}/undo-turn-waits.png` });
  check('and is offered once all is done', await until(() => undo.isEnabled()));
  const all = await session();
  check('nothing works any more then', !all.activeTurnId && !all.signs.agentsWorking);
  check('no page errors', errors.length === 0, errors.join(' | '));
} finally {
  await browser.close();
}
console.log(`Undo turn through the Workspace: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
