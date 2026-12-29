// Typing works without a click first (owner, 2026-12-27): after New session and after choosing a chat the message box
// has the keyboard, and Ctrl+F / ⌘F searches the chat, except in the Code Editor, where it searches the open file.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=/tmp/fk/projects node web/test/type-right-away-browser.mjs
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
const folder = fs.mkdtempSync(
  path.join(process.env.SINK_PROJECTS_DIR ?? '/tmp/fk/projects', 'typing-'),
);
fs.writeFileSync(path.join(folder, 'notes.md'), 'apple\npear\n');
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
  await page.request.post(base + '/api/layout/reset', { data: {} });
  const { layout } = await (await page.request.get(base + '/api/bootstrap')).json();
  await page.request.put(base + '/api/layout', {
    data: { layout: { ...layout, activeProjectId: projectId, activeSessionId: null } },
  });
  await page.goto(base);
  const box = page.locator('[data-sink-composer-input="true"]').first();
  await box.waitFor();
  await page.waitForTimeout(800);
  const row = (text) => page.locator('[role=button][tabindex]', { hasText: text }).first();
  const inBox = async (text) => {
    await page.waitForTimeout(400);
    await page.keyboard.type(text);
    return (await box.inputValue()) === text;
  };

  for (const name of ['first chat', 'second chat']) {
    await page.locator('body').click({ position: { x: 700, y: 200 } });
    await page.keyboard.press('Alt+KeyN');
    check(`${name}: typing after New session`, await inBox(name), await box.inputValue());
    await page.keyboard.press('Enter');
    await row(name).waitFor();
    await page.waitForTimeout(1500);
  }
  await row('first chat').click();
  check('typing after a click on a chat', await inBox('to the first'), await box.inputValue());
  await page.keyboard.press('Alt+ArrowUp');
  await page.waitForTimeout(400);
  check(
    'and after going to the next chat with the keys',
    await box.evaluate((el) => el === document.activeElement),
  );

  // Find
  const find = page.getByPlaceholder('Find in chat…');
  const hasKeyboard = (target) => target.evaluate((el) => el === document.activeElement);
  await page.keyboard.press('Control+KeyF');
  await find.waitFor();
  await page.waitForTimeout(200);
  check('Ctrl+F in the message box searches the chat', await hasKeyboard(find));
  await page.keyboard.press('Escape');
  await find.waitFor({ state: 'detached' });
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Control+KeyF');
  await find.waitFor();
  check('and with nothing in use', true);
  await page.keyboard.press('Escape');
  await find.waitFor({ state: 'detached' });

  await page.keyboard.press('Control+KeyP');
  await page.waitForTimeout(500);
  await page.keyboard.type('notes');
  await page.waitForTimeout(600);
  await page.keyboard.press('Enter');
  await page.locator('.cm-content').first().waitFor();
  await page.waitForTimeout(500);
  await page.keyboard.press('Control+KeyF');
  await page.getByRole('button', { name: 'Close Find' }).waitFor();
  check('in the Code Editor it searches the file', (await find.count()) === 0);
  await page.keyboard.press('Escape');

  // A touch screen: the keyboard doesn't jump up.
  const touch = await browser.newPage({
    viewport: { width: 1180, height: 820 },
    hasTouch: true,
    isMobile: true,
  });
  await touch.context().addCookies(await page.context().cookies());
  await touch.goto(base);
  const touchBox = touch.locator('[data-sink-composer-input="true"]').first();
  await touchBox.waitFor();
  await touch.locator('[role=button][tabindex]', { hasText: 'first chat' }).first().tap();
  await touch.waitForTimeout(800);
  check('on a touch screen the box waits for a tap', !(await hasKeyboard(touchBox)));
} finally {
  if (projectId) await page.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  await browser.close();
  fs.rmSync(folder, { recursive: true, force: true });
}
console.log(`${checks - failed} of ${checks} checks passed`);
process.exit(failed ? 1 : 0);
