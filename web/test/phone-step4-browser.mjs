// Run against an isolated server/test/fake-server.ts.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

const { devices, webkit } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3375';
const screenshots = process.env.SINK_SCREENSHOTS ?? 'output/playwright/phone-step4';
const browser = await webkit.launch();
const context = await browser.newContext({
  ...devices['iPhone 15'],
  colorScheme: 'light',
  reducedMotion: 'reduce',
});

async function request(path, method = 'GET', data) {
  const response = await context.request.fetch(base + '/api' + path, { method, data });
  assert.ok(response.ok(), await response.text());
  return response.json();
}

async function until(get, matches, attempts = 160) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const value = await get();
    if (matches(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 75));
  }
  throw new Error('Timed out waiting for the expected state.');
}

const title = 'Release checklist';
const getChat = (id) => request(`/sessions/${id}`);
const tap = (page, name) => page.getByRole('button', { name, exact: true }).click();
const assertAnswers = async (card) => {
  const buttons = await card.locator('.sink-approval-actions button').evaluateAll((buttons) =>
    buttons.map((button) => {
      const rect = button.getBoundingClientRect();
      return {
        w: rect.width,
        h: rect.height,
        top: rect.top,
        bottom: rect.bottom,
        height: innerHeight,
      };
    }),
  );
  assert.equal(buttons.length, 3);
  assert.ok(
    buttons.every(
      ({ w, h, top, bottom, height }) => w >= 44 && h >= 44 && top >= 0 && bottom <= height,
    ),
    JSON.stringify(buttons),
  );
  assert.ok(
    buttons.every(({ top }) => Math.abs(top - buttons[0].top) < 1),
    `Approval answers wrapped: ${JSON.stringify(buttons)}`,
  );
};
const openChat = (page, name) =>
  page.locator('.sink-phone-tree-session').getByText(name, { exact: true }).click();

try {
  await mkdir(screenshots, { recursive: true });
  await request('/auth/login', 'POST', {
    username: 'admin',
    password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123',
  });
  await request('/settings', 'PATCH', { chat: { groupByHarness: true } });
  const { project } = await request('/projects', 'POST', {
    mode: 'new',
    name: 'Release workspace',
  });
  const { session } = await request('/sessions', 'POST', {
    projectId: project.id,
    harnessId: 'pi',
    text: title,
  });
  await request(`/sessions/${session.id}`, 'PATCH', { pinned: true });
  const { session: approvalSession } = await request('/sessions', 'POST', {
    projectId: project.id,
    harnessId: 'codex',
    text: 'bigask about the release notes',
  });
  const approval = await until(
    async () =>
      (await request('/bootstrap')).pendingApprovals.find(
        (entry) => entry.sessionId === approvalSession.id,
      ),
    Boolean,
  );
  const { session: currentWork } = await request('/sessions', 'POST', {
    projectId: project.id,
    harnessId: 'pi',
    text: 'Review release notes while waiting for the long check',
  });
  for (let i = 2; i <= 25; i += 1) {
    await request(`/sessions/${session.id}/turns`, 'POST', {
      text: `Checklist item ${i}`,
      mode: 'queue',
      phoneMessageId:
        'phone2-' + Date.now().toString(16).padStart(12, '0') + i.toString(16).padStart(20, '0'),
    });
  }
  const full = await until(
    () => getChat(session.id),
    (chat) => chat.turns.length === 25 && !chat.session.activeTurnId,
    460,
  );
  assert.equal(full.turns.length, 25);
  const latest = await request(`/sessions/${session.id}?phone=1`);
  assert.deepEqual(
    latest.turns.map((turn) => turn.id),
    full.turns.slice(-20).map((turn) => turn.id),
  );
  const older = await request(`/sessions/${session.id}?phone=1&before=${latest.olderBefore}`);
  assert.deepEqual(
    older.turns.map((turn) => turn.id),
    full.turns.slice(0, 5).map((turn) => turn.id),
  );
  assert.equal(older.olderBefore, null);

  const page = await context.newPage();
  const externalFonts = [];
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (
      url.hostname.endsWith('googleapis.com') ||
      url.hostname.endsWith('gstatic.com') ||
      (req.resourceType() === 'font' && url.origin !== base)
    )
      externalFonts.push(req.url());
  });
  let ws;
  let offline = false;
  await page.routeWebSocket('**/ws*', (socket) => {
    ws = socket;
    if (offline) void socket.close({ code: 1001 });
    else socket.connectToServer();
  });
  await page.goto(base);
  const projectRow = page.locator('.sink-phone-tree-row').filter({ hasText: project.name });
  await projectRow.waitFor();
  const projectToggle = projectRow.getByRole('button', { name: project.name, exact: true });
  await until(
    () => projectToggle.getAttribute('aria-expanded'),
    (value) => value === 'true',
  );
  await projectToggle.click();
  assert.equal(await projectToggle.getAttribute('aria-expanded'), 'false');
  assert.ok(await projectToggle.getByRole('img', { name: 'Working', exact: true }).isVisible());
  await projectToggle.click();
  await tap(page, 'Phone Settings');
  assert.equal(await page.getByRole('switch', { name: 'Group by harness' }).count(), 0);
  await tap(page, 'Projects');
  const grouping = page.getByRole('switch', { name: 'Group by harness' });
  assert.equal(await grouping.getAttribute('aria-checked'), 'true');
  assert.ok(await grouping.locator('.sink-toggle-knob').isVisible());
  await page.getByText('Group by harness', { exact: true }).click();
  assert.equal(await grouping.getAttribute('aria-checked'), 'false');
  await tap(page, 'Back');
  await tap(page, 'Close Phone Settings');
  await page.locator('.sink-phone-tree-session').first().waitFor();
  assert.equal(await page.locator('.sink-phone-tree-harness').count(), 0);
  assert.equal((await request('/bootstrap')).settings.chat.groupByHarness, true);
  await page.reload();
  await tap(page, 'Phone Settings');
  await tap(page, 'Projects');
  assert.equal(await grouping.getAttribute('aria-checked'), 'false');
  await grouping.click();
  await tap(page, 'Back');
  await tap(page, 'Close Phone Settings');
  await page.locator('.sink-phone-tree-harness').nth(1).waitFor();
  assert.deepEqual(
    await page.locator('.sink-phone-tree-harness .sink-phone-tree-name').allTextContents(),
    ['Pi', 'Codex'],
  );
  const pi = page.locator('.sink-phone-tree-harness').filter({ hasText: 'Pi' });
  assert.ok(await pi.getByRole('img', { name: 'Pi is on', exact: true }).isVisible());
  const working = page
    .locator('.sink-phone-tree-session')
    .filter({ hasText: currentWork.title })
    .getByRole('img', { name: 'Working', exact: true });
  assert.equal(await working.evaluate((el) => getComputedStyle(el).animationName), 'none');
  const panelCard = page.locator('.sink-approval-card');
  await assertAnswers(panelCard);

  await openChat(page, title);
  const transcript = page.locator('.sink-phone-transcript');
  const turns = transcript.locator('[data-turn-id]');
  await turns.nth(19).waitFor();
  assert.equal(await turns.count(), 20);
  assert.equal(await turns.last().getAttribute('data-turn-id'), full.turns.at(-1).id);
  const bottomGap = () =>
    transcript.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  await until(bottomGap, (gap) => gap < 2);

  const firstOnPage = turns.first();
  const firstId = await firstOnPage.getAttribute('data-turn-id');
  const visibleRow = transcript.locator(`[data-turn-id="${firstId}"]`);
  const gap = () =>
    visibleRow.evaluate(
      (el) =>
        el.getBoundingClientRect().top -
        el.closest('.sink-phone-transcript').getBoundingClientRect().top,
    );
  await transcript.evaluate((el) => {
    el.scrollTop = 90;
  });
  await until(
    () => turns.count(),
    (count) => count === 25,
  );
  const savedGap = await gap();
  assert.ok(Math.abs(savedGap) < 70, `Visible turn jumped by ${savedGap}px`);
  await tap(page, 'Back');
  await openChat(page, title);
  await visibleRow.waitFor();
  assert.ok(Math.abs((await gap()) - savedGap) < 2);
  await page.screenshot({ path: `${screenshots}/iphone-15-light-transcript.png`, scale: 'css' });

  offline = true;
  await ws.close({ code: 1001 });
  await page.getByRole('status').getByText('Can’t reach Sink. Reconnecting…').waitFor();
  await page.screenshot({ path: `${screenshots}/iphone-15-light-reconnecting.png`, scale: 'css' });
  await tap(page, 'Back');
  await page.getByRole('status').getByText('Can’t reach Sink. Reconnecting…').waitFor();
  offline = false;
  await page
    .getByRole('status')
    .getByText('Can’t reach Sink. Reconnecting…')
    .waitFor({ state: 'hidden' });

  const wide = await browser.newContext({
    ...devices['iPhone 17 Pro landscape'],
    colorScheme: 'dark',
    storageState: await context.storageState(),
  });
  const landscape = await wide.newPage();
  await landscape.goto(base);
  await openChat(landscape, approvalSession.title);
  const dockedCard = landscape.locator('.sink-phone-dock-content .sink-approval-card');
  await dockedCard.waitFor();
  await assertAnswers(dockedCard);
  assert.ok(
    await dockedCard
      .locator('[data-sink-approval-body]')
      .evaluate((el) => el.scrollHeight > el.clientHeight),
  );
  await landscape.screenshot({
    path: `${screenshots}/iphone-17-pro-dark-landscape-approval.png`,
    scale: 'css',
  });

  await landscape.route(
    '**/api/approvals/*/resolve',
    async (route) => {
      await request(`/approvals/${approval.id}/resolve`, 'POST', { optionId: 'deny' });
      await dockedCard.waitFor({ state: 'hidden' });
      const lost = await route.fetch();
      assert.equal(lost.status(), 404);
      await route.fulfill({ response: lost });
    },
    { times: 1 },
  );
  await dockedCard.getByRole('button', { name: 'Approve', exact: true }).click();
  await landscape.getByText('This approval has already closed.', { exact: true }).waitFor();
  await panelCard.waitFor({ state: 'hidden' });
  await page.screenshot({ path: `${screenshots}/iphone-15-light-projects.png`, scale: 'css' });
  // Even with the desktop's approval notifications enabled, the phone chat already shows its own approval.
  await request('/settings', 'PATCH', {
    notifications: { agentNeedsApproval: true, notifyActiveSession: true },
  });
  await openChat(page, title);
  const notices = page.locator('[data-session-notification]');
  await request(`/sessions/${session.id}/turns`, 'POST', { text: 'bigask for the open chat' });
  const portraitCard = page.locator('.sink-phone-dock-content .sink-approval-card');
  await portraitCard.waitFor();
  await assertAnswers(portraitCard);
  assert.equal(await notices.count(), 0, 'An approval for the open chat should have no banner.');
  await page.screenshot({ path: `${screenshots}/iphone-15-light-chat-approval.png`, scale: 'css' });

  await until(
    () => getChat(approvalSession.id),
    (chat) => !chat.session.activeTurnId,
  );
  await request(`/sessions/${approvalSession.id}/turns`, 'POST', {
    text: 'bigask for another chat',
  });
  await notices.first().waitFor();
  assert.equal(await notices.count(), 1, 'An approval for another session should show one banner.');
  const preview = await notices.locator('.sink-toast-body').evaluate((el) => ({
    renderedLines: el.clientHeight / parseFloat(getComputedStyle(el).lineHeight),
    characters: el.textContent.length,
  }));
  assert.ok(preview.renderedLines <= 3.05 && preview.characters <= 201, JSON.stringify(preview));
  assert.ok(
    await notices
      .locator('.sink-toast-title')
      .evaluate((el) => el.clientHeight <= parseFloat(getComputedStyle(el).lineHeight) + 1),
  );
  await page.screenshot({
    path: `${screenshots}/iphone-15-light-approval-notice.png`,
    scale: 'css',
  });
  await notices.getByRole('button', { name: 'Open session' }).click();
  await page
    .locator('.sink-phone-session-title')
    .getByText(approvalSession.title, { exact: true })
    .waitFor();
  await assertAnswers(portraitCard);
  assert.equal(await notices.count(), 0);

  const small = await browser.newContext({
    ...devices['iPhone SE'],
    storageState: await context.storageState(),
  });
  const smallPhone = await small.newPage();
  await smallPhone.goto(base);
  await smallPhone
    .locator('.sink-approval-card')
    .getByRole('button', { name: title })
    .first()
    .click();
  await assertAnswers(smallPhone.locator('.sink-phone-dock-content .sink-approval-card'));
  await smallPhone.screenshot({
    path: `${screenshots}/iphone-se-light-chat-approval.png`,
    scale: 'css',
  });
  await small.close();

  await page.evaluate(() => document.fonts.ready);
  assert.deepEqual(externalFonts, []);
  assert.ok(
    await page.evaluate(() =>
      [...document.fonts].some((face) => face.family === 'Inter' && face.status === 'loaded'),
    ),
  );
  await request(`/sessions/${currentWork.id}/interrupt`, 'POST', {
    turnId: (await getChat(currentWork.id)).session.activeTurnId,
  });
  console.log(
    'Phone paging, signs, reconnection, one-row approvals, late answers, compact notifications, and local fonts passed.',
  );
} finally {
  await browser.close();
}
