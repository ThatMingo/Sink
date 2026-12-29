// Review M3, finding 1 (docs/WORK/REVIEW-M3.md): a Run command that leaves a helper running and ends. The Run entry
// stays running with its Stop, the Stop all dialog lists the program, and Stop all ends the helper before it answers.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/stop-all-browser.mjs
// Makes a folder inside the fake Sink's projects folder: SINK_PROJECTS_DIR (default /tmp/fk/projects).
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
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    return !/^[ZX]/.test(stat.slice(stat.lastIndexOf(')') + 2));
  } catch {
    return false;
  }
};

const projectsDir = process.env.SINK_PROJECTS_DIR ?? '/tmp/fk/projects';
const folder = fs.mkdtempSync(path.join(projectsDir, 'stop-all-'));
const marker = path.join(folder, 'helper-pid');

let projectId = null;
let helper = 0;
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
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
  await page.request.patch(base + '/api/settings', {
    data: { keyboard: { shortcuts: { 'stop-all-work': ['Alt+Shift+KeyX'] } } },
  });
  const made = await (
    await page.request.post(base + '/api/projects', { data: { path: folder } })
  ).json();
  projectId = made.project?.id;
  check('project added', Boolean(projectId), JSON.stringify(made));
  await page.reload();
  await main.waitFor();

  // The finding's case: a helper with its input and output let go, then the command says "ready" and ends.
  const started = await (
    await page.request.post(base + '/api/run/start', {
      data: {
        projectId,
        command: `sh -c 'echo $$ > ${marker}; exec sleep 300' </dev/null >/dev/null 2>&1 & echo ready`,
      },
    })
  ).json();
  const runId = started.execution?.id;
  for (let i = 0; i < 100 && !fs.existsSync(marker); i++) await page.waitForTimeout(50);
  helper = Number(fs.readFileSync(marker, 'utf8').trim());
  await page.waitForTimeout(1000);
  const runs = async () =>
    (await (await page.request.get(`${base}/api/run/executions?projectId=${projectId}`)).json())
      .executions;
  const run = (await runs()).find((r) => r.id === runId);
  check('the command itself ended', run?.exitCode === 0, JSON.stringify(run));
  check('its entry stays running while its helper runs', run?.state === 'running', run?.state);
  check('the helper runs', alive(helper));

  const work = await (await page.request.get(base + '/api/running-work')).json();
  check(
    'the summary lists the program',
    Array.isArray(work.programs) && work.programs.length >= 1,
    JSON.stringify(work.programs),
  );

  await page.mouse.click(700, 450);
  await page.keyboard.press('Alt+Shift+KeyX');
  const dialog = page.locator('[role=dialog]').filter({ hasText: 'Stop all running work?' });
  await dialog.waitFor({ timeout: 5000 });
  await dialog.getByText('Programs Sink started').waitFor({ timeout: 5000 });
  await page.screenshot({ path: '/tmp/stop-all-dialog.png' });
  const button = dialog.getByRole('button', { name: 'Stop all work' });
  check('Stop all work can be pressed', await button.isEnabled());
  await button.click();
  await dialog.waitFor({ state: 'hidden', timeout: 15_000 });
  check('the helper ended before Stop all answered', !alive(helper));
  const after = await (await page.request.get(base + '/api/running-work')).json();
  check(
    'nothing Sink started still runs',
    after.programs?.length === 0,
    JSON.stringify(after.programs),
  );
  for (let i = 0; i < 50 && (await runs()).find((r) => r.id === runId)?.state === 'running'; i++)
    await page.waitForTimeout(100);
  check(
    'the Run entry shows stopped',
    (await runs()).find((r) => r.id === runId)?.state === 'stopped',
  );
  await page.waitForTimeout(300);
  await page.screenshot({ path: '/tmp/stop-all-after.png' });
} catch (err) {
  failed += 1;
  console.log('FAIL', err);
} finally {
  if (helper && alive(helper)) process.kill(helper, 'SIGKILL');
  await page.request
    .patch(base + '/api/settings', { data: { keyboard: { shortcuts: {} } } })
    .catch(() => {});
  if (projectId) await page.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  await browser.close();
}
console.log(`${checks - failed}/${checks} checks passed`);
process.exit(failed ? 1 : 0);
