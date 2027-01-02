// Edit a sent message and Retry a turn (CHAT.md): Edit puts the message into the message box, and sending it goes on
// from before it; Retry does the same with the same words. The chat as it was stays: arrows
// under the message lead to it. When the
// replies after it changed files, Sink asks what happens to them. Computer and phone.
// Run against an isolated fake Sink with SINK_FAKE_FORKS=on:
// SINK_URL=http://127.0.0.1:3091 node web/test/edit-message-browser.mjs
// SHOTS: a folder for screenshots.
import path from 'node:path';
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
let checks = 0;
let failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const desktop = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: process.env.SHOTS ? 2 : 1,
});
const call = async (url, data, method = 'POST') => {
  const res = await desktop.request.fetch(`${base}/api${url}`, { method, data });
  if (!res.ok()) throw new Error(`${url}: ${await res.text()}`);
  return res.json();
};
let projectId = null;
try {
  await call('/auth/login', { username: 'admin', password: 'test-pass-secret-123' });
  const { project } = await call('/projects', { mode: 'new', name: `Edit ${Date.now()}` });
  projectId = project.id;
  const settled = async (id, turns) => {
    for (let i = 0; i < 200; i++) {
      const s = await call(`/sessions/${id}`, undefined, 'GET');
      // The reply's end is saved a moment before the chat is free: Sink still notes which files changed.
      const free = s.turns?.at(-1)?.completedAt && !s.session.activeTurnId;
      if (s.turns?.length === turns && free) return s.turns;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('the chat never got there');
  };
  const newChat = async (harnessId, ...texts) => {
    const { session } = await call('/sessions', { projectId, harnessId, text: texts[0] });
    await settled(session.id, 1);
    for (const [i, text] of texts.slice(1).entries()) {
      await call(`/sessions/${session.id}/turns`, { text });
      await settled(session.id, i + 2);
    }
    return session.id;
  };
  const chats = async () => {
    const { sessions } = await call('/bootstrap', undefined, 'GET');
    return sessions.filter((s) => s.projectId === projectId);
  };
  const newestOf = async (id) => (await chats()).find((s) => s.id === id).olderVersionOf;
  const said = async (id, turns) => (await settled(id, turns)).map((t) => t.userMessage.text);

  const look = async (page, where, touch, first) => {
    page.setDefaultTimeout(8000);
    const press = (locator) => (touch ? locator.tap() : locator.click());
    const button = (name) => page.getByRole('button', { name, exact: true });
    const box = page.locator('[data-sink-composer-input]');
    const note = page.getByText('Editing a sent message');
    const message = (text) => page.locator('[data-turn-id] .sink-md', { hasText: text });
    const snap = async (name) => {
      if (process.env.SHOTS)
        await page.screenshot({ path: path.join(process.env.SHOTS, `edit-${where}-${name}.png`) });
    };
    const holds = async (name, wanted) => {
      await page.waitForTimeout(150);
      const got = await box.inputValue();
      check(`${where}: ${name}`, got === wanted, JSON.stringify(got));
    };
    await button('Edit message').nth(2).waitFor();
    check(`${where}: Edit under each message`, (await button('Edit message').count()) === 3);
    check(`${where}: Retry only under the last reply`, (await button('Retry').count()) === 1);

    // Cancel brings back what stood there.
    await box.fill('Half a thought');
    await press(button('Edit message').nth(1));
    await note.waitFor();
    await holds('the old words are in the message box', 'Second idea');
    await snap('editing');
    await press(button('Cancel'));
    await holds('Cancel brings back what was typed before', 'Half a thought');
    check(`${where}: and the note goes`, (await note.count()) === 0);

    // A reload in the middle: still an edit, not a new message.
    await press(button('Edit message').nth(1));
    await box.fill('Second idea, better');
    await page.waitForTimeout(800);
    await page.reload();
    // The phone opens on the list of chats.
    if (touch) await page.getByText('First idea', { exact: true }).first().tap();
    await note.waitFor();
    await holds('a reload keeps the edit', 'Second idea, better');

    await box.press('End');
    await press(
      button(touch ? 'Send' : 'Send message')
        .or(button('Send'))
        .first(),
    );
    await message('Fake answer to: Second idea, better').waitFor();
    // The fake runs a command for each message: what that changed can't be taken back, and nobody else says so.
    await page.getByText('The files stay as they are').first().waitFor();
    await snap('files-stay');
    check(`${where}: what came after is not there`, (await message('Third idea').count()) === 0);
    const second = await newestOf(first);
    check(`${where}: the old chat is an older version`, Boolean(second), second);
    const now = await said(second, 2);
    check(
      `${where}: the chat goes on from before it`,
      now.join('|') === 'First idea|Second idea, better',
    );
    const old = await said(first, 3);
    check(`${where}: the old chat is whole`, old.join('|') === 'First idea|Second idea|Third idea');
    await holds('what was typed before came along', 'Half a thought');
    await box.fill('');
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    check(`${where}: nothing sticks out`, wide <= 0, wide);

    await press(button('Retry'));
    let third = null;
    for (let i = 0; i < 100 && !third; i++) {
      third = await newestOf(second);
      await page.waitForTimeout(50);
    }
    const again = await said(third, 2);
    check(`${where}: Retry sends the same words`, again.join('|') === now.join('|'), again);

    // The arrows under the message lead through its three versions, and it stays where it is.
    const arrows = page.getByRole('group', { name: 'Versions' });
    const shows = (words) => page.getByText(words, { exact: true }).waitFor();
    await shows('3 of 3');
    check(`${where}: arrows under that message only`, (await arrows.count()) === 1);
    await page.waitForTimeout(400);
    await snap('versions');
    await press(button('Previous version'));
    await shows('2 of 3');
    await press(button('Previous version'));
    await shows('1 of 3');
    await message('Fake answer to: Third idea').waitFor();
    await page.waitForTimeout(400);
    await snap('first-version');
    check(`${where}: the first one`, await button('Previous version').isDisabled());
    const inView = await arrows.first().evaluate((el) => {
      const { top, bottom } = el.getBoundingClientRect();
      return top > 0 && bottom < innerHeight;
    });
    check(`${where}: the message stays in view`, inView);
    check(`${where}: looking changes nothing`, !(await newestOf(third)));

    // Writing there goes on there: that version stands in the list now.
    await box.fill('Fourth idea');
    await press(button('Send').or(button('Send message')).first());
    await message('Fake answer to: Fourth idea').waitFor();
    const old4 = await said(first, 4);
    check(`${where}: goes on in the old version`, old4.at(-1) === 'Fourth idea', old4);
    check(`${where}: and it stands in the list`, (await newestOf(third)) === first);
    await shows('1 of 3');
    return first;
  };

  const show = async (page, sessionId) => {
    const { layout } = await call('/bootstrap', undefined, 'GET');
    const saved = { ...layout, activeProjectId: projectId, activeSessionId: sessionId };
    await call(
      '/layout',
      { layout: saved, baseRevision: layout.revision, saveId: `ed${Date.now()}` },
      'PUT',
    );
    await page.goto(base);
  };
  const THREE = ['First idea', 'Second idea', 'Third idea'];
  const page = await desktop.newPage();
  const first = await newChat('codex', ...THREE);
  await show(page, first);
  await look(page, 'desktop', false, first);

  // The list: one chat, and nothing of its versions.
  const rows = page.locator('[role="button"]', { hasText: /^Cx?.*First idea/ });
  await rows.first().waitFor();
  check('list: one row', (await rows.count()) === 1, await rows.count());
  check('list: no word of versions', (await page.getByText('earlier version').count()) === 0);

  await page.getByLabel('Breadcrumb').locator('button[aria-haspopup="menu"]').last().click();
  const offered = page
    .getByRole('menu', { name: 'Switch session' })
    .getByText('First idea', { exact: true });
  await offered.first().waitFor();
  check('Top Bar: one entry', (await offered.count()) === 1, await offered.count());
  await page.keyboard.press('Escape');

  // Deleting the chat: every version goes, and its fork only when asked.
  const mine = (await chats()).find((s) => !s.olderVersionOf);
  const [reply] = await settled(mine.id, 4);
  await call(`/sessions/${mine.id}/turns/${reply.id}/fork`, { text: 'A fork' });
  await page.getByText('First idea (fork)').first().waitFor();
  await rows.filter({ hasNotText: '(fork)' }).first().click({ button: 'right' });
  await page.getByText('Delete', { exact: true }).click();
  await page.getByText('and all its versions').waitFor();
  await page.getByRole('switch', { name: 'Also delete its fork' }).waitFor();
  if (process.env.SHOTS)
    await page.screenshot({ path: path.join(process.env.SHOTS, 'edit-desktop-delete.png') });
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  const stay = (await chats()).map((s) => s.customLabel);
  check('deleted: only the fork stays', stay.join('|') === 'First idea (fork)', stay);

  // Changed files: Sink asks, and keeps them unless told otherwise.
  const files = await newChat('codex', 'First idea', 'files');
  await show(page, files);
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Retry this message?').waitFor();
  const toggle = dialog.getByRole('switch', { name: 'Take back the changed files too' });
  check('files: kept unless told', (await toggle.getAttribute('aria-checked')) === 'false');
  await toggle.click();
  if (process.env.SHOTS)
    await page.screenshot({ path: path.join(process.env.SHOTS, 'edit-desktop-files.png') });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.waitForTimeout(300);
  check('files: Cancel changes nothing', !(await newestOf(files)));
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await toggle.click();
  await dialog.getByRole('button', { name: 'Retry', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
  for (let i = 0; i < 100 && !(await newestOf(files)); i++) await page.waitForTimeout(50);
  const [, undone] = (await call(`/sessions/${files}`, undefined, 'GET')).turns;
  check('files: taken back by Undo turn', undone.undone === true, JSON.stringify(undone.undone));

  // While the agent works, neither can be pressed, and says why.
  const busy = await newChat('codex', 'First idea');
  await call(`/sessions/${busy}/turns`, { text: 'long' });
  await show(page, busy);
  const waits = page.getByRole('button', { name: 'Edit works once the agent is done.' });
  await waits.first().waitFor();
  check('working: Edit is off', await waits.first().isDisabled());
  await call(`/sessions/${busy}/interrupt`, {}).catch(() => {});

  // One version works: in the other one no turn can be undone, and nothing sent.
  const two = await newChat('codex', 'First idea', 'files');
  const [, changed] = await settled(two, 2);
  const at = `/sessions/${two}/turns/${changed.id}`;
  const { session: newer } = await call(`${at}/edit`, { text: 'long', files: 'keep' });
  await show(page, two);
  const undo = page.getByRole('button', { name: 'Undo turn' });
  await undo.waitFor();
  check('another version works: no Undo turn', await undo.isDisabled());
  const refused = (data, url) =>
    call(url, data).then(
      () => false,
      (e) => /another version/.test(e),
    );
  check('… on the server too', await refused({}, `${at}/undo`));
  check('… and no queue', await refused({ text: 'x' }, `/sessions/${two}/queue`));
  await call(`/sessions/${newer.id}/interrupt`, {}).catch(() => {});
  await page.waitForFunction(
    () =>
      ![...document.querySelectorAll('button')].find((b) => b.textContent === 'Undo turn')
        ?.disabled,
  );

  const phone = await browser.newContext({
    ...devices['iPhone 15'],
    storageState: await desktop.storageState(),
  });
  const other = await newChat('pi', ...THREE);
  const phonePage = await phone.newPage();
  await phonePage.goto(`${base}/?phone-session=${other}`);
  await look(phonePage, 'phone', true, other);
  if (process.env.SHOTS)
    await phonePage.screenshot({ path: path.join(process.env.SHOTS, 'edit-phone-after.png') });
} catch (err) {
  check('the test ran to its end', false, err instanceof Error ? err.stack : String(err));
} finally {
  if (projectId) await desktop.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  await browser.close();
}
console.log(`Edit and Retry: ${checks} checks, ${failed} failed`);
if (failed) process.exitCode = 1;
