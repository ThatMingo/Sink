// Settings → Keyboard (APP-BASICS.md "Keyboard shortcuts"; SINK-WEB.md §7): every command with its shortcut; Add
// records a new one; one another command uses is refused, naming it; one the browser keeps shows a warning; Remove
// takes one away; the changes act at once, stay after a reload, show in the Keyboard Shortcuts list, and Restore
// defaults puts the web-safe defaults back. The Code Editor's Save follows its shortcut too.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/keyboard-browser.mjs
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

const projectsDir = process.env.SINK_PROJECTS_DIR ?? '/tmp/fk/projects';
const folder = fs.mkdtempSync(path.join(projectsDir, 'keys-'));
const notes = path.join(folder, 'notes.txt');
fs.writeFileSync(notes, 'first line\n');

let projectId = null;
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const settingsOpen = () =>
  page
    .locator('[role=dialog]')
    .filter({ hasText: 'Keyboard' })
    .first()
    .isVisible()
    .catch(() => false);
const row = (id) => page.locator(`[data-sink-shortcut="${id}"]`);
const keycaps = async (id) =>
  row(id)
    .locator('[data-sink-keycap]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-sink-keycap')));
const openKeyboard = async () => {
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Keyboard', exact: true }).first().click();
  await row('settings').waitFor({ timeout: 5000 });
};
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
  await page.request.patch(base + '/api/settings', { data: { keyboard: { shortcuts: {} } } });
  await page.reload();
  await main.waitFor();
  await page.waitForTimeout(800);

  // The default Alt+, opens and closes Settings.
  await page.mouse.click(700, 450);
  await page.keyboard.press('Alt+Comma');
  await page.waitForTimeout(400);
  check('Alt+, opens Settings', await settingsOpen());
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  await openKeyboard();
  const ids = await page
    .locator('[data-sink-shortcut]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-sink-shortcut')));
  check(
    'every command is listed',
    ids.length === 21 && ids.includes('comment-lines') && ids.includes('stop-all-work'),
    String(ids.length),
  );
  check(
    'Stop shows both defaults',
    JSON.stringify(await keycaps('stop')) === JSON.stringify(['Escape', 'Ctrl+Shift+Period']),
  );

  // A shortcut another command uses is refused, naming it.
  await row('settings').getByRole('button', { name: 'Add', exact: true }).click();
  check(
    'Add waits for keys',
    (await row('settings').innerText()).includes('Press the new shortcut'),
  );
  await page.keyboard.press('Alt+KeyN');
  await page.waitForTimeout(300);
  check(
    'a taken shortcut is refused, naming the command',
    (await row('settings').innerText()).includes('already used by New Session'),
  );
  check(
    'the refused shortcut is not added',
    JSON.stringify(await keycaps('settings')) === JSON.stringify(['Alt+Comma']),
  );
  check('New Session did not run while recording', await settingsOpen());
  await page.screenshot({ path: '/tmp/keyboard-refused.png' });

  // A free one is added and kept.
  await page.keyboard.press('Alt+Shift+KeyK');
  await page.waitForTimeout(500);
  check(
    'a free shortcut is added',
    JSON.stringify(await keycaps('settings')) === JSON.stringify(['Alt+Comma', 'Alt+Shift+KeyK']),
  );
  // Remove the old one.
  await row('settings')
    .getByRole('button', { name: /^Remove .* from Settings$/ })
    .first()
    .click();
  await page.waitForTimeout(500);
  check(
    'Remove takes a shortcut away',
    JSON.stringify(await keycaps('settings')) === JSON.stringify(['Alt+Shift+KeyK']),
  );

  // A shortcut the browser keeps shows a warning (and is still added).
  await row('keyboard-shortcuts').getByRole('button', { name: 'Add', exact: true }).click();
  await page.keyboard.press('Control+KeyT');
  await page.waitForTimeout(500);
  check(
    'a browser shortcut warns',
    (await row('keyboard-shortcuts').innerText()).includes('may never reach Sink'),
  );
  await row('keyboard-shortcuts')
    .getByRole('button', { name: /^Remove/ })
    .first()
    .click();
  await page.waitForTimeout(300);
  // A plain letter is refused.
  await row('keyboard-shortcuts').getByRole('button', { name: 'Add', exact: true }).click();
  await page.keyboard.press('KeyJ');
  await page.waitForTimeout(300);
  check(
    'a plain letter is refused',
    (await row('keyboard-shortcuts').innerText()).includes('so typing still works'),
  );
  await page.keyboard.press('Alt+Shift+KeyJ');
  await page.waitForTimeout(500);
  check(
    'Keyboard Shortcuts gets Alt+Shift+J',
    JSON.stringify(await keycaps('keyboard-shortcuts')) === JSON.stringify(['Alt+Shift+KeyJ']),
  );
  await page.screenshot({ path: '/tmp/keyboard-settings.png' });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  // The changes act at once and stay after a reload.
  await page.mouse.click(700, 450);
  await page.keyboard.press('Alt+Comma');
  await page.waitForTimeout(400);
  check('the removed Alt+, no longer opens Settings', !(await settingsOpen()));
  await page.reload();
  await main.waitFor();
  await page.waitForTimeout(800);
  await page.mouse.click(700, 450);
  await page.keyboard.press('Alt+Shift+KeyK');
  await page.waitForTimeout(400);
  check('the new shortcut opens Settings after a reload', await settingsOpen());
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  const tip = await page
    .getByRole('button', { name: 'Settings', exact: true })
    .first()
    .evaluate((el) => el.getAttribute('aria-label') + ' ' + (el.getAttribute('title') ?? ''));
  await page.keyboard.press('Alt+Shift+KeyJ');
  await page.waitForTimeout(400);
  const list = page.locator('[role=dialog]').filter({ hasText: 'Keyboard shortcuts' }).first();
  const listText = await list.innerText().catch(() => '');
  check(
    'the new shortcut opens the Keyboard Shortcuts list',
    listText.includes('Change them in Settings'),
    listText.slice(0, 80),
  );
  check(
    'the list shows the changed shortcut',
    /Settings\s+Alt \+ Shift \+ K/.test(listText) && !listText.includes('Alt + ,'),
    JSON.stringify(listText.slice(0, 200)),
  );
  await page.screenshot({ path: '/tmp/keyboard-list.png' });
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  void tip;

  // Restore defaults.
  await openKeyboard();
  await page.getByRole('button', { name: 'Restore defaults', exact: true }).click();
  await page.waitForTimeout(600);
  check(
    'Restore defaults puts Alt+, back',
    JSON.stringify(await keycaps('settings')) === JSON.stringify(['Alt+Comma']),
  );
  check(
    'Restore defaults clears the added one',
    (await keycaps('keyboard-shortcuts')).length === 0,
  );
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  // The Code Editor's Save follows Settings → Keyboard.
  const made = await page.request.post(base + '/api/projects', { data: { path: folder } });
  projectId = (await made.json()).project?.id;
  check('folder added', Boolean(projectId), String(made.status()));
  await page.request.patch(base + '/api/settings', {
    data: { keyboard: { shortcuts: { save: ['Alt+Shift+KeyY'] } } },
  });
  await page.request.post(base + '/api/layout/reset', { data: {} });
  const layout = (await (await page.request.get(base + '/api/bootstrap')).json()).layout;
  const tile = (id) => ({
    kind: 'tile',
    id: 'tile-' + id,
    visible: true,
    section: { id: 'sec-tile-' + id, items: [id], activeItemId: id, weight: 1 },
  });
  layout.mainTiles = {
    kind: 'split',
    id: 'split-main-row',
    direction: 'row',
    weights: [0.5, 0.5],
    children: [tile('chat'), tile('code-editor')],
  };
  await page.request.put(base + '/api/layout', {
    data: { layout: { ...layout, activeProjectId: projectId, activeSessionId: null } },
  });
  await page.reload();
  await main.waitFor();
  await page.waitForTimeout(1200);
  await page.locator('[aria-label="File Explorer"]').first().click();
  await page.waitForTimeout(800);
  await page.getByText('notes.txt', { exact: true }).first().dblclick();
  await page.waitForTimeout(1200);
  const editor = page.locator('.cm-content').first();
  check('the file opens in the Code Editor', await editor.isVisible().catch(() => false));
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('added\n');
  await page.keyboard.press('Control+KeyS');
  await page.waitForTimeout(700);
  check('the old Ctrl+S no longer saves', !fs.readFileSync(notes, 'utf8').includes('added'));
  await page.keyboard.press('Alt+Shift+KeyY');
  await page.waitForTimeout(900);
  check(
    'the new Save shortcut saves',
    fs.readFileSync(notes, 'utf8').includes('added'),
    JSON.stringify(fs.readFileSync(notes, 'utf8')),
  );
  await page.screenshot({ path: '/tmp/keyboard-code-editor.png' });
} catch (err) {
  failed += 1;
  console.log('FAIL crashed', err?.message ?? err);
} finally {
  await page.request
    .patch(base + '/api/settings', { data: { keyboard: { shortcuts: {} } } })
    .catch(() => {});
  // Leave the fake Sink as it was: the Panel matrix expects its own projects only.
  if (projectId) await page.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  await page.request.post(base + '/api/layout/reset', { data: {} }).catch(() => {});
  fs.rmSync(folder, { recursive: true, force: true });
  await browser.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
