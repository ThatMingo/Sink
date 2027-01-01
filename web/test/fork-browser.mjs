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

    await press(fork.nth(1));
    await line.waitFor();
    check(`${where}: the new chat holds two replies`, (await turn.count()) === 2);
    const made = (await chats()).filter((s) => !there.has(s.id));
    check(
      `${where}: one new chat, called a fork`,
      made.length === 1 && made[0].customLabel === name,
      made[0]?.customLabel,
    );
    check(
      `${where}: the first chat is as it was`,
      before === JSON.stringify(await settled(first, 3)),
    );
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    check(`${where}: nothing sticks out`, wide <= 0, wide);
    await snap('new-chat');

    await call(`/sessions/${made[0].id}/turns`, { text: 'Another way' });
    await settled(made[0].id, 3);
    await turn.nth(2).waitFor();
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
  await page.getByText('Could not fork the chat').waitFor();
  check('refused: with the reason', (await page.getByText('refused by the fake').count()) > 0);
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
