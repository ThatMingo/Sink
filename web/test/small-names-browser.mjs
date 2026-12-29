// Small ones of the normal day (owner, 2026-12-27): typing in Rename session replaces the old name, a new chat doesn't
// say that there are no sessions, and on the phone the arrows of folders sit at the edge.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=/tmp/fk/projects node web/test/small-names-browser.mjs
import fs from 'node:fs';
import path from 'node:path';
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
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
const folder = fs.mkdtempSync(
  path.join(process.env.SINK_PROJECTS_DIR ?? '/tmp/fk/projects', 'names-'),
);
fs.mkdirSync(path.join(folder, 'docs'));
fs.writeFileSync(path.join(folder, 'a.txt'), 'a');
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(8000);
let projectId;
try {
  await page.request.post(base + '/api/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
  projectId = (
    await (await page.request.post(base + '/api/projects', { data: { path: folder } })).json()
  ).project.id;
  await page.request.post(base + '/api/sessions', {
    data: { projectId, harnessId: 'claude', text: 'the old name' },
  });
  await page.request.post(base + '/api/layout/reset', { data: {} });
  const { layout } = await (await page.request.get(base + '/api/bootstrap')).json();
  await page.request.put(base + '/api/layout', {
    data: {
      layout: {
        ...layout,
        activeProjectId: projectId,
        activeSessionId: null,
        expandedProjectIds: [projectId],
      },
    },
  });
  await page.goto(base);
  const chat = page.locator('section[aria-label="Chat"]');
  await chat.getByText('New session', { exact: true }).waitFor();
  check('a new chat says New session', !(await chat.getByText('No sessions yet').count()));

  await page
    .locator('[role=button][tabindex]', { hasText: 'the old name' })
    .first()
    .click({ button: 'right' });
  await page
    .getByText(/^Rename/)
    .first()
    .click();
  const field = page.getByRole('textbox', { name: 'Session name' });
  await field.waitFor();
  await page.waitForTimeout(300);
  await page.keyboard.type('new name');
  check('typing replaces the old name', (await field.inputValue()) === 'new name');
  await page.keyboard.press('Enter');
  await page.getByText('new name').first().waitFor();

  const phone = await browser.newPage({ ...devices['iPhone 15'] });
  phone.setDefaultTimeout(8000);
  await phone.context().addCookies(await page.context().cookies());
  await phone.goto(base);
  await phone.getByRole('button', { name: `Files in ${path.basename(folder)}` }).click();
  const entry = phone.locator('.sink-phone-file-entry', { hasText: 'docs' });
  await entry.waitFor();
  const gap = await entry.evaluate(
    (el) => el.getBoundingClientRect().right - el.lastElementChild.getBoundingClientRect().right,
  );
  const width = await entry.evaluate((el) => el.lastElementChild.getBoundingClientRect().width);
  check('the arrow of a folder sits at the edge', gap <= 12 && width < 30, `${gap} ${width}`);
  if (process.env.SHOTS_DIR) await phone.screenshot({ path: `${process.env.SHOTS_DIR}/files.png` });
} finally {
  if (projectId) await page.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  await browser.close();
  fs.rmSync(folder, { recursive: true, force: true });
}
console.log(`${checks - failed} of ${checks} checks passed`);
process.exit(failed ? 1 : 0);
