// Fork (CHAT.md, "Agent reply"): Fork from here under a reply opens a new chat with everything up to there; the first
// chat stays, and a line says where the new one comes from and that the files are shared. Computer and phone.
// Run against an isolated fake Sink with SINK_FAKE_FORKS=on: SINK_URL=http://127.0.0.1:3091 node web/test/fork-browser.mjs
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
  const { project } = await call('/projects', { mode: 'new', name: `Fork ${Date.now()}` });
  projectId = project.id;
  const settled = async (id, turns) => {
    for (let i = 0; i < 200; i++) {
      const s = await call(`/sessions/${id}`, undefined, 'GET');
      if (s.turns?.length === turns && s.turns.at(-1).completedAt) return s.turns;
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

  const look = async (page, where, touch, first, name) => {
    page.setDefaultTimeout(8000);
    const press = (locator) => (touch ? locator.tap() : locator.click());
    const fork = page.getByRole('button', { name: 'Fork from here', exact: true });
    const turn = page.locator('[data-turn-id]');
    const line = page.getByText('Both chats work in the same files');
    const snap = async (shot) => {
      if (process.env.SHOTS)
        await page.screenshot({ path: path.join(process.env.SHOTS, `fork-${where}-${shot}.png`) });
    };
    const before = JSON.stringify(await settled(first, 3));
    const there = new Set((await chats()).map((s) => s.id));
    await fork.nth(2).waitFor();
    check(`${where}: under each reply, not under messages`, (await fork.count()) === 3);
    const [forkBox, replyBox] = await Promise.all([
      fork.last().boundingBox(),
      page.getByRole('button', { name: 'Reply', exact: true }).last().boundingBox(),
    ]);
    check(`${where}: on one line with Reply`, Math.abs(forkBox.y - replyBox.y) < 1);
    if (touch) check(`${where}: big enough for a finger`, forkBox.height >= 44, forkBox.height);
    await snap('button');

    // Pressed: the chat up to there and an empty message box, and nothing made yet.
    const box = page.locator('[data-sink-composer-input]');
    const note = page.getByText('Your message starts a new chat from here.');
    await box.fill('Half a thought');
    await press(fork.nth(1));
    await note.waitFor();
    await page.waitForTimeout(150);
    check(`${where}: shows two replies`, (await turn.count()) === 2);
    check(`${where}: an empty box`, (await box.inputValue()) === '');
    await snap('not-yet');
    await press(page.getByRole('button', { name: 'Cancel', exact: true }));
    await turn.nth(2).waitFor();
    check(`${where}: Cancel brings the text back`, (await box.inputValue()) === 'Half a thought');
    check(
      `${where}: and made no chat`,
      (await chats()).every((s) => there.has(s.id)),
    );

    await press(fork.nth(1));
    await note.waitFor();
    if (!touch) {
      // A model chosen now is the new chat's; the first chat keeps its own (checked below: it is as it was).
      await page.locator('button:has-text("LiteLLM")').last().click();
      await page.getByText('pc/demo', { exact: true }).click();
      await page.keyboard.press('Escape');
    }
    const firstModel = (await chats()).find((s) => s.id === first).model;
    await box.fill('Another way');
    await press(page.getByRole('button', { name: /^Send( message)?$/ }).first());
    await line.waitFor();
    await page.locator('[data-turn-id]', { hasText: 'Fake answer to: Another way' }).waitFor();
    check(`${where}: two replies and the new one`, (await turn.count()) === 3);
    const made = (await chats()).filter((s) => !there.has(s.id));
    check(
      `${where}: one new chat, called a fork`,
      made.length === 1 && made[0].customLabel === name,
      made[0]?.customLabel,
    );
    if (!touch) {
      const models = [made[0]?.model, (await chats()).find((s) => s.id === first).model];
      check(`${where}: its own model`, /pc\/demo/.test(models[0]), models);
      check(`${where}: the first chat keeps its model`, models[1] === firstModel, models);
      check(`${where}: and the two differ`, models[0] !== models[1], models);
    }
    check(
      `${where}: the first chat is as it was`,
      before === JSON.stringify(await settled(first, 3)),
    );
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    check(`${where}: nothing sticks out`, wide <= 0, wide);
    await snap('new-chat');

    const [lineBox, own] = [await line.boundingBox(), await turn.nth(2).boundingBox()];
    check(`${where}: two lines, however long the name is`, lineBox.height < 24, lineBox.height);
    check(`${where}: the line stands before what is new`, lineBox.y < own.y);
    await line.scrollIntoViewIfNeeded();
    await snap('goes-on');

    await press(
      page.getByRole('button', { name: name.replace(/ \(fork.*/, ''), exact: true }).last(),
    );
    await page.locator('[data-turn-id]', { hasText: 'Third idea' }).waitFor();
    check(`${where}: the line leads back to the first chat`, (await line.count()) === 0);
    check(`${where}: its text is still there`, (await box.inputValue()) === 'Half a thought');

    // The list: a branch in front of the fork's name, also once it has another name.
    await call(`/sessions/${made[0].id}`, { customLabel: `A better name, ${where}` }, 'PATCH');
    if (touch) await page.goto(base);
    const renamed = page.getByText(`A better name, ${where}`, { exact: true });
    const mark = page.getByRole('img', { name: `Forked from ${name.replace(/ \(fork.*/, '')}` });
    await renamed
      .or(page.getByRole('button', { name: /^Fork \d/ }))
      .first()
      .waitFor();
    if (!(await renamed.isVisible()))
      await press(page.getByRole('button', { name: /^Fork \d/ }).first());
    await renamed.waitFor();
    check(`${where}: one branch in the list, at the fork`, (await mark.count()) === 1);
    const [markBox, nameBox] = [await mark.boundingBox(), await renamed.boundingBox()];
    check(
      `${where}: in front of its name`,
      markBox.x + markBox.width <= nameBox.x && Math.abs(markBox.y - nameBox.y) < 12,
      [markBox, nameBox],
    );
    await snap('list');
  };

  const show = async (page, sessionId) => {
    const { layout } = await call('/bootstrap', undefined, 'GET');
    const saved = { ...layout, activeProjectId: projectId, activeSessionId: sessionId };
    await call(
      '/layout',
      { layout: saved, baseRevision: layout.revision, saveId: `fk${Date.now()}` },
      'PUT',
    );
    await page.goto(base);
  };
  const THREE = ['First idea', 'Second idea', 'Third idea'];
  const page = await desktop.newPage();
  const first = await newChat('codex', ...THREE);
  await show(page, first);
  await look(page, 'desktop', false, first, 'First idea (fork)');

  // Refused: said, and no chat is made.
  await show(page, await newChat('codex', 'cannot fork'));
  const count = (await chats()).length;
  await page.getByRole('button', { name: 'Fork from here', exact: true }).click();
  await page.locator('[data-sink-composer-input]').fill('Another way');
  await page.getByRole('button', { name: /^Send( message)?$/ }).click();
  await page.getByText('refused by the fake').first().waitFor();
  const kept = await page.locator('[data-sink-composer-input]').inputValue();
  check('refused: the message is still in the box', kept === 'Another way', kept);
  check('refused: no new chat', (await chats()).length === count);

  const phone = await browser.newContext({
    ...devices['iPhone 15'],
    storageState: await desktop.storageState(),
  });
  const other = await newChat('pi', ...THREE);
  const long = 'A first chat with a name that is far too long for one line on a phone';
  await call(`/sessions/${other}`, { customLabel: long }, 'PATCH');
  const phonePage = await phone.newPage();
  await phonePage.goto(`${base}/?phone-session=${other}`);
  await look(phonePage, 'phone', true, other, `${long} (fork)`);
} catch (err) {
  failed += 1;
  console.log('FAIL', err);
} finally {
  if (projectId)
    await call(`/projects/${projectId}?deleteData=true`, undefined, 'DELETE').catch(() => {});
  await browser.close();
}
console.log(`${checks - failed}/${checks} checks passed`);
process.exit(failed ? 1 : 0);
