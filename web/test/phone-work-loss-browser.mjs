// Run against an isolated fake Sink with the built web app available.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

const { chromium, devices, webkit } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3191';
const screenshots = process.env.SINK_SCREENSHOTS ?? 'output/playwright/phone-work-loss';
const projectName = `Phone checks ${Date.now()}`;
const desktopBrowser = await chromium.launch();
const phoneBrowser = await webkit.launch();
const desktop = await desktopBrowser.newPage({ viewport: { width: 1440, height: 900 } });
const phone = await phoneBrowser.newPage({ ...devices['iPhone 15'], colorScheme: 'light' });

function gate() {
  let open;
  const wait = new Promise((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

async function until(get, condition, message) {
  const end = Date.now() + 10_000;
  do {
    const value = await get();
    if (condition(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 75));
  } while (Date.now() < end);
  throw new Error(message);
}

async function login(page) {
  await page.goto(base);
  await page.locator('#sink-login-username').fill('admin');
  await page
    .locator('input[type=password]')
    .fill(process.env.SINK_PASSWORD ?? 'test-pass-secret-123');
  await page.locator('button[type=submit]').click();
  await page.locator('#sink-login-username').waitFor({ state: 'hidden' });
}

async function request(path, method = 'GET', data) {
  const response = await desktop.request.fetch(base + '/api' + path, { method, data });
  assert.ok(response.ok(), await response.text());
  return response.json();
}

const getSession = (id) => request(`/sessions/${id}`);
const turnDone = (id) =>
  until(
    () => getSession(id),
    (chat) => !chat.session.activeTurnId,
    'Turn did not finish.',
  );
const fakeTurnReady = (id, turnId) =>
  until(
    () => getSession(id),
    (chat) =>
      chat.turns
        .find((turn) => turn.id === turnId)
        ?.workItems.some((item) => item.type === 'step' && item.step.status === 'completed'),
    'The fake turn did not reach its waiting step.',
  );
const textBox = (page) => page.locator('textarea:visible').first();
const expectDraft = (page, text) =>
  until(
    () => textBox(page).inputValue(),
    (value) => value === text,
    `Draft should be "${text}".`,
  );
const tap = (page, name) => page.getByRole('button', { name, exact: true }).click();

async function openChat(page, title) {
  const row = page.getByText(title, { exact: true });
  const project = page.getByText(projectName, { exact: true }).first();
  await project.waitFor();
  if (!(await row.isVisible())) {
    const project = page.getByRole('button', { name: projectName, exact: true });
    if ((await project.getAttribute('aria-expanded')) === 'false') await project.click();
  }
  await row.click();
  await page.locator('.sink-phone-session-title').getByText(title, { exact: true }).waitFor();
}

async function openBlank(page) {
  await tap(page, `New session in ${projectName}`);
  await page.getByText('Pi', { exact: true }).last().click();
  await page
    .locator('.sink-phone-session-title')
    .getByText('New session', { exact: true })
    .waitFor();
}

async function createSession(projectId, text) {
  const { session } = await request('/sessions', 'POST', { projectId, harnessId: 'pi', text });
  await turnDone(session.id);
  return session;
}

try {
  await mkdir(screenshots, { recursive: true });
  await login(desktop);
  await desktop.locator('[data-sink-main-area]').waitFor();
  const { project } = await request('/projects', 'POST', { mode: 'new', name: projectName });
  const desktopChat = await createSession(project.id, 'Desktop session');
  const phoneChat = await createSession(project.id, 'Phone session');
  const failedChat = await createSession(project.id, 'Phone failed session');
  await request(`/sessions/${phoneChat.id}/draft`, 'PUT', {
    text: 'Desktop draft',
    attachments: [],
  });
  const prior = (await request('/bootstrap')).layout;
  await request('/layout', 'PUT', {
    layout: { ...prior, activeProjectId: project.id, activeSessionId: desktopChat.id },
  });
  await desktop.reload();
  await textBox(desktop).waitFor();

  const phoneWrites = [];
  phone.on('request', (req) => {
    if (req.method() === 'PUT' && new URL(req.url()).pathname === '/api/layout')
      phoneWrites.push(req.url());
  });
  await login(phone);
  await phone.locator('.sink-phone-page').waitFor();
  assert.equal((await getSession(phoneChat.id)).session.signs.newMessages, true);
  await openChat(phone, phoneChat.title);
  await until(
    () => getSession(phoneChat.id),
    (chat) =>
      !chat.session.signs.newMessages && chat.session.lastReadTurnId === chat.turns.at(-1)?.id,
    'Reading on the phone did not clear the shared read sign.',
  );
  await tap(phone, 'Back');
  await openChat(phone, failedChat.title);
  await until(
    () => getSession(failedChat.id),
    (chat) => chat.session.lastReadTurnId === chat.turns.at(-1)?.id,
    'The failed turn was not marked read.',
  );
  assert.equal((await getSession(failedChat.id)).session.signs.failed, true);
  await tap(phone, 'Back');
  await openChat(phone, phoneChat.title);

  await textBox(phone).fill('Phone message');
  await phone.reload();
  await openChat(phone, phoneChat.title);
  await expectDraft(phone, 'Phone message');

  const sentTurn = gate();
  const loseTurnResponse = gate();
  await phone.route(
    `**/api/sessions/${phoneChat.id}/turns`,
    async (route) => {
      const accepted = await route.fetch();
      sentTurn.open(accepted.ok());
      await loseTurnResponse.wait;
      await route.abort('failed');
    },
    { times: 1 },
  );
  await tap(phone, 'Send');
  assert.equal(await sentTurn.wait, true);
  await expectDraft(phone, 'Phone message');
  await textBox(phone).fill('Phone message\nNext draft');
  loseTurnResponse.open();
  await phone.getByRole('button', { name: 'Retry send', exact: true }).waitFor();
  await phone.screenshot({ path: `${screenshots}/iphone-15-light-retry.png`, scale: 'css' });
  await phone.reload();
  await openChat(phone, phoneChat.title);
  await expectDraft(phone, 'Phone message\nNext draft');
  await tap(phone, 'Retry send');
  await expectDraft(phone, '\nNext draft');
  const sentChat = await turnDone(phoneChat.id);
  assert.equal(
    sentChat.turns.filter((turn) => turn.userMessage.text === 'Phone message').length,
    1,
  );
  assert.equal(sentChat.session.draft.text, 'Desktop draft');

  await tap(phone, 'Back');
  await openBlank(phone);
  await textBox(phone).fill('First phone message');
  await phone.route(
    '**/api/sessions',
    async (route) => {
      assert.ok((await route.fetch()).ok());
      await route.abort('failed');
    },
    { times: 1 },
  );
  await tap(phone, 'Send');
  await phone.getByRole('button', { name: 'Retry send', exact: true }).waitFor();
  await tap(phone, 'Retry send');
  await phone
    .locator('.sink-phone-session-title')
    .getByText('First phone message', { exact: true })
    .waitFor();
  const firstSessions = (await request('/bootstrap')).sessions.filter(
    (session) => session.projectId === project.id && session.title === 'First phone message',
  );
  assert.equal(firstSessions.length, 1);
  assert.equal((await turnDone(firstSessions[0].id)).turns.length, 1);

  await tap(phone, 'Back');
  await openChat(phone, phoneChat.title);
  await textBox(phone).fill('');
  const stale = await request(`/sessions/${phoneChat.id}/turns`, 'POST', {
    text: 'long first test turn',
  });
  const stoppedTurn = gate();
  const releaseStop = gate();
  await phone.route(
    `**/api/sessions/${phoneChat.id}/interrupt`,
    async (route) => {
      stoppedTurn.open(route.request().postDataJSON().turnId);
      await releaseStop.wait;
      const response = await route.fetch();
      assert.equal(response.status(), 409);
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  await tap(phone, 'Stop');
  assert.equal(await stoppedTurn.wait, stale.turn.id);
  await fakeTurnReady(phoneChat.id, stale.turn.id);
  await request(`/sessions/${phoneChat.id}/interrupt`, 'POST', { turnId: stale.turn.id });
  await turnDone(phoneChat.id);
  const newer = await request(`/sessions/${phoneChat.id}/turns`, 'POST', {
    text: 'long newer test turn',
  });
  releaseStop.open();
  await phone.getByText('That turn has already ended.', { exact: true }).waitFor();
  assert.equal((await getSession(phoneChat.id)).session.activeTurnId, newer.turn.id);
  await fakeTurnReady(phoneChat.id, newer.turn.id);
  await tap(phone, 'Stop');
  await turnDone(phoneChat.id);
  assert.deepEqual(phoneWrites, []);
  assert.equal((await request('/bootstrap')).layout.activeSessionId, desktopChat.id);

  await desktop.locator('[data-sink-main-area]').waitFor();
  await textBox(desktop).fill('Desktop still sends');
  await tap(desktop, 'Send');
  await until(
    () => getSession(desktopChat.id),
    (chat) => chat.turns.some((turn) => turn.userMessage.text === 'Desktop still sends'),
    'The desktop composer did not send.',
  );

  const layoutChecks = [
    ['iPhone 15', 'iPhone 15 landscape', 'dark', 'iphone-15-dark-landscape'],
    ['iPhone 17 Pro', 'iPhone 17 Pro', 'dark', 'iphone-17-pro-dark'],
    ['iPhone 17 Pro', 'iPhone 17 Pro landscape', 'light', 'iphone-17-pro-light-landscape'],
  ];
  for (const [model, profile, colorScheme, name] of layoutChecks) {
    const page = await phoneBrowser.newPage({ ...devices[profile], colorScheme });
    try {
      await login(page);
      const shell = page.locator('.sink-phone-page');
      await shell.waitFor();
      assert.equal(await shell.getAttribute('data-theme'), colorScheme, model);
      await openChat(page, phoneChat.title);
      await textBox(page).fill('Draft on the phone');
      assert.ok(await textBox(page).isVisible());
      await page.screenshot({ path: `${screenshots}/${name}.png`, scale: 'css' });
    } finally {
      await page.close();
    }
  }
  console.log('Phone work-loss checks passed in WebKit. Desktop send passed in Chromium.');
} finally {
  await phoneBrowser.close();
  await desktopBrowser.close();
}
