// Quick open and a narrow Code Editor (owner, 2026-12-27): the shortcut works from the Chat too, Enter counts when it comes
// before the list, the opened file takes the keyboard, and in a narrow Panel the shown file's name and every button of
// Find and Replace stay in view. Run against an isolated fake Sink:
// SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=/tmp/fk/projects node web/test/quick-open-browser.mjs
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
const waitUntil = async (test, ms = 6000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await test()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
};
const folder = fs.mkdtempSync(
  path.join(process.env.SINK_PROJECTS_DIR ?? '/tmp/fk/projects', 'quick-'),
);
const names = ['alpha-settings.ts', 'beta-settings.ts', 'gamma-settings.ts', 'delta-settings.ts'];
for (const n of names) fs.writeFileSync(path.join(folder, n), `// ${n}\n`);

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
let projectId;
try {
  await page.request.post(base + '/api/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
  projectId = (
    await (await page.request.post(base + '/api/projects', { data: { path: folder } })).json()
  ).project.id;
  await page.request.post(base + '/api/layout/reset', { data: {} });
  const layout = (await (await page.request.get(base + '/api/bootstrap')).json()).layout;
  await page.request.put(base + '/api/layout', {
    data: { layout: { ...layout, activeProjectId: projectId, activeSessionId: null } },
  });
  await page.goto(base);
  const composer = page.locator('[data-sink-composer-input="true"]').first();
  await composer.waitFor();
  await page.waitForTimeout(1000);
  const dialog = page.getByRole('dialog', { name: 'Quick open' });
  const editor = page.locator('.cm-content').first();
  const inEditor = () =>
    page.evaluate(() => Boolean(document.activeElement?.closest('.cm-editor')));

  await composer.click();
  await page.keyboard.press('Control+KeyP');
  check('the shortcut works from the Chat', await waitUntil(() => dialog.isVisible()));
  await page.keyboard.type('alpha-settings');
  await page.keyboard.press('Enter');
  check('Enter before the list still opens the file', await waitUntil(() => editor.isVisible()));
  check(
    'and it is the right one',
    await waitUntil(async () => (await editor.innerText()).includes('alpha-settings')),
  );
  check('and the window is gone', !(await dialog.isVisible()));
  check('the file has the keyboard', await waitUntil(inEditor));
  await page.keyboard.type('x');
  check('so typing goes there', (await editor.innerText()).startsWith('x//'));
  await page.keyboard.press('Control+KeyZ');

  for (const n of [...names.slice(1), names[0]]) {
    await page.keyboard.press('Control+KeyP');
    await dialog.waitFor();
    await page.keyboard.type(n);
    if (n === names[1]) await dialog.getByRole('button', { name: n }).waitFor();
    await page.keyboard.press('Enter');
    await waitUntil(async () => (await editor.innerText()).includes(n));
    check(`${n} opens and has the keyboard`, await waitUntil(inEditor));
  }

  await page.keyboard.press('Control+KeyP');
  await page.keyboard.type('no-such-file');
  await page.keyboard.press('Enter');
  check(
    'a name nothing has says so',
    await waitUntil(() => dialog.getByText('No matching files.').isVisible()),
  );
  await page.keyboard.press('Escape');

  // A narrow Code Editor.
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.waitForTimeout(500);
  const inView = (target, box) =>
    target.evaluate((el, sel) => {
      const r = el.getBoundingClientRect();
      const b = el.closest(sel).getBoundingClientRect();
      return r.left >= b.left - 1 && r.right <= b.right + 1;
    }, box);
  for (const n of [names[3], names[0]]) {
    await editor.click();
    await page.keyboard.press('Control+KeyP');
    await dialog.waitFor();
    await page.keyboard.type(n);
    await page.keyboard.press('Enter');
    await waitUntil(async () => (await editor.innerText()).includes(n));
    check(
      `the name of ${n} is in view`,
      await inView(page.locator('[role=tab]', { hasText: n }), '[role=tablist]'),
    );
  }
  await editor.click();
  await page.keyboard.press('Control+KeyF');
  for (const n of ['Next match', 'Close Find', 'Replace', 'Replace all']) {
    const b = page.getByRole('button', { name: n, exact: true });
    await b.waitFor();
    check(`the button ${n} is in view`, await inView(b, '[data-section-id]'));
  }
} finally {
  if (projectId) await page.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  await browser.close();
  fs.rmSync(folder, { recursive: true, force: true });
}
console.log(`${checks - failed} of ${checks} checks passed`);
process.exit(failed ? 1 : 0);
