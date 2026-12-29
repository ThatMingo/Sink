// Requests and questions (owner, 2026-12-27): Approve and Deny on the keyboard answer only what is on the screen, a
// half-filled answer waits while another chat is on the screen, a big question never pushes the message box and Stop out
// of a low Chat, and one request makes one notice (none for the chat in view).
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=/tmp/fk/projects node web/test/approvals-on-screen-browser.mjs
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
const waitUntil = async (test, ms = 6000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await test()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
};
const folder = fs.mkdtempSync(
  path.join(process.env.SINK_PROJECTS_DIR ?? '/tmp/fk/projects', 'ask-'),
);
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  args: ['--no-sandbox'],
});
const login = (page) =>
  page.request.post(base + '/api/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(8000);
let projectId;
try {
  await login(page);
  projectId = (
    await (await page.request.post(base + '/api/projects', { data: { path: folder } })).json()
  ).project.id;
  await page.request.post(base + '/api/layout/reset', { data: {} });
  const boot = async () => (await page.request.get(base + '/api/bootstrap')).json();
  await page.request.put(base + '/api/layout', {
    data: {
      layout: { ...(await boot()).layout, activeProjectId: projectId, activeSessionId: null },
    },
  });
  await page.goto(base);
  const composer = page.locator('[data-sink-composer-input="true"]').first();
  await composer.waitFor();
  await page.waitForTimeout(1000);
  const waiting = async () =>
    (await boot()).pendingApprovals.filter((a) => a.projectId === projectId);
  const newChat = async (text) => {
    const before = (await waiting()).length;
    await page.keyboard.press('Alt+KeyN');
    await page.waitForTimeout(400);
    await composer.click();
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
    await waitUntil(async () => (await waiting()).length > before);
  };
  const row = (text) => page.locator('[role=button][tabindex]', { hasText: text }).first();
  const card = page.locator('[data-approval-id]');
  const notices = page.getByText(/Approval needed/);

  await newChat('approve the older one');
  await card.waitFor();
  await page.waitForTimeout(500);
  check('no notice for the chat in view', (await notices.count()) === 0);
  await page.keyboard.press('Alt+KeyN');
  await page.waitForTimeout(500);
  await page.keyboard.press('Alt+Shift+KeyA');
  await page.keyboard.press('Alt+Shift+KeyD');
  await page.waitForTimeout(700);
  check('with no request on the screen, the keys answer nothing', (await waiting()).length === 1);

  await newChat('approve the newer one');
  await card.waitFor();
  const shown = await card.getAttribute('data-approval-id');
  check(
    'the request on the screen is the one the keys answer',
    (await card.getAttribute('data-keyboard-target')) === 'true',
  );
  await page.keyboard.press('Alt+Shift+KeyA');
  await waitUntil(async () => (await waiting()).length === 1);
  const left = await waiting();
  check('Approve answers the one on the screen', left.length === 1 && left[0].id !== shown);
  check('the older one in the other chat still waits', left[0]?.sessionTitle?.includes('older'));
  await row('approve the older').click();
  await card.waitFor();
  await page.keyboard.press('Alt+Shift+KeyD');
  check(
    'Deny answers it once it is on the screen',
    await waitUntil(async () => !(await waiting()).length),
  );

  // A half-filled answer waits.
  await newChat('question about shapes');
  const own = page.getByPlaceholder('Or type your own answer…').first();
  await own.fill('green, please');
  await page.getByRole('checkbox', { name: 'Top' }).click();
  await row('approve the newer').click();
  await own.waitFor({ state: 'detached' });
  await row('question about shapes').click();
  await own.waitFor();
  check('the typed answer is still there', (await own.inputValue()) === 'green, please');
  check('and the ticked one', await page.getByRole('checkbox', { name: 'Top' }).isChecked());

  // A low Chat, as with the Terminal open below it.
  const inView = (target) =>
    target.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const b = el.closest('[aria-label="Chat"]').getBoundingClientRect();
      return r.top >= b.top && r.bottom <= b.bottom + 1 && r.height > 0;
    });
  for (const height of [620, 480]) {
    await page.setViewportSize({ width: 1440, height });
    await page.waitForTimeout(600);
    const where = `in a window ${height} high`;
    check(`${where}: the message box is in view`, await inView(composer));
    check(
      `${where}: Stop is in view`,
      await inView(page.locator('[aria-label="Chat"] button[aria-label="Stop"]').first()),
    );
    check(
      `${where}: Send answers is in view`,
      await inView(page.getByRole('button', { name: 'Send answers' })),
    );
  }
  await page.getByRole('checkbox', { name: 'Yes' }).scrollIntoViewIfNeeded();
  check(
    'and the last question can be reached',
    await inView(page.getByRole('checkbox', { name: 'Yes' })),
  );
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/low.png` });
  await page.setViewportSize({ width: 1440, height: 900 });

  // One notice for a request in another chat.
  await page.keyboard.press('Alt+KeyN');
  await page.waitForTimeout(400);
  const phone = await browser.newPage({ ...devices['iPhone 15'] });
  phone.setDefaultTimeout(8000);
  await login(phone);
  const seen = await notices.count();
  await page.request.patch(base + '/api/settings', {
    data: { notifications: { agentNeedsApproval: true } },
  });
  const sessions = (await boot()).sessions.filter((s) => s.projectId === projectId);
  const other = sessions.find((s) => s.title.includes('newer'));
  await page.request.post(`${base}/api/sessions/${other.id}/turns`, {
    data: { text: 'approve once more' },
  });
  await waitUntil(async () => (await notices.count()) > seen);
  await page.waitForTimeout(500);
  check(
    'one request makes one notice',
    (await notices.count()) === seen + 1,
    `${await notices.count()} ${seen}`,
  );

  // The phone shows the question on its first screen and in the chat: one answer, wherever it is filled in.
  await phone.goto(base);
  const phoneOwn = phone.getByPlaceholder('Or type your own answer…').first();
  await phoneOwn.fill('blue');
  await phone.getByTitle(/^question about shapes —/).click();
  await phone.getByRole('button', { name: 'Back', exact: true }).waitFor();
  check(
    'on the phone the typed answer is in the chat too',
    (await phoneOwn.inputValue()) === 'blue',
  );
  await phoneOwn.fill('dark blue');
  await phone.getByRole('button', { name: 'Back', exact: true }).click();
  await phone.getByRole('button', { name: 'Phone Settings' }).waitFor();
  check('and still there after going back', (await phoneOwn.inputValue()) === 'dark blue');
} finally {
  await page.request
    .patch(base + '/api/settings', { data: { notifications: { agentNeedsApproval: false } } })
    .catch(() => {});
  if (projectId) await page.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  await browser.close();
  fs.rmSync(folder, { recursive: true, force: true });
}
console.log(`${checks - failed} of ${checks} checks passed`);
process.exit(failed ? 1 : 0);
