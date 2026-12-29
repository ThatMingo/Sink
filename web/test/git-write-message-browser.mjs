// Going public, step 7e (GIT.md "Actions"): the Git Module's "Write commit messages with" lists each OpenAI-compatible
// provider's models, and Write message asks the chosen one directly; it is grayed out, saying why, while the provider
// can't be reached.
// Run against a fresh fake Sink started with SINK_FAKE_PROVIDER_CHECK_MS=2000:
// SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=/tmp/pp/projects node web/test/git-write-message-browser.mjs
// Starts a stand-in model server on 127.0.0.1:${FAKE_MODEL_PORT:-3098}.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const modelPort = Number(process.env.FAKE_MODEL_PORT ?? 3098);
const shots = process.env.SHOTS_DIR ?? '/tmp/git-write-message-shots';
fs.mkdirSync(shots, { recursive: true });
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};

const asked = [];
let answerAfter = Promise.resolve();
const fake = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'org/qwen' }] }));
    if (req.url === '/v1/chat/completions') {
      asked.push({ auth: req.headers.authorization, model: JSON.parse(body).model });
      void answerAfter.then(() =>
        res.end(JSON.stringify({ choices: [{ message: { content: 'Add the readme' } }] })),
      );
      return;
    }
    res.statusCode = 404;
    res.end('{}');
  });
});
await new Promise((r) => fake.listen(modelPort, '127.0.0.1', r));

const projectsDir = process.env.SINK_PROJECTS_DIR ?? '/tmp/pp/projects';
fs.mkdirSync(projectsDir, { recursive: true });
const repo = fs.mkdtempSync(path.join(projectsDir, 'write-message-'));
const git = (...a) =>
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: repo });
fs.writeFileSync(path.join(repo, 'a.txt'), 'hi\n');
git('init', '-q');
git('add', '.');
git('commit', '-qm', 'init');
fs.writeFileSync(path.join(repo, 'README.md'), 'hello\n');
git('add', 'README.md');

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
try {
  await page.goto(base);
  await page.emulateMedia({ colorScheme: 'dark' });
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
  const providerId = (
    await (
      await page.request.post(`${base}/api/providers`, {
        data: {
          name: 'Home box',
          type: 'own',
          formats: ['openai'],
          address: `http://127.0.0.1:${modelPort}`,
          key: 'box-key',
        },
      })
    ).json()
  ).provider.id;
  const projectId = (
    await (await page.request.post(`${base}/api/projects`, { data: { path: repo } })).json()
  ).project.id;
  await page.request.post(`${base}/api/layout/reset`, { data: {} });
  const saved = (await (await page.request.get(`${base}/api/bootstrap`)).json()).layout;
  await page.request.put(`${base}/api/layout`, {
    data: { layout: { ...saved, activeProjectId: projectId, activeSessionId: null } },
  });
  await page.reload();
  await main.waitFor();

  // Settings → Modules → Git: the provider's model, under the provider's name.
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Modules', exact: true }).first().click();
  const row = page.getByText('Write commit messages with', { exact: true });
  if (!(await row.isVisible())) await page.getByRole('button', { name: 'Git options' }).click();
  const pill = row.locator('xpath=ancestor::*[.//button][1]').locator('button').last();
  await pill.click();
  const menu = page.getByRole('menu', { name: 'Write commit messages with' });
  // The providers' checks are read when the list opens.
  await menu
    .getByText('Home box')
    .waitFor({ timeout: 5000 })
    .catch(() => {});
  const text = await menu.innerText();
  check(
    'the list has the provider and its model',
    text.includes('Home box') && text.includes('org/qwen'),
    JSON.stringify(text),
  );
  await menu.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/git-write-message-list.png` });
  await menu.getByRole('menuitem').filter({ hasText: 'org/qwen' }).click();
  await page.waitForFunction(
    async ([b, id]) =>
      (await (await fetch(`${b}/api/settings`)).json()).modules.git.commitMessageSource ===
      `sink-${id}/org/qwen`,
    [base, providerId],
  );
  check('the choice shows with its provider', (await pill.innerText()).includes('Home box'));
  await page.keyboard.press('Escape');
  await page
    .getByRole('button', { name: 'Close settings' })
    .click()
    .catch(() => {});
  await page.keyboard.press('Escape');

  // The Git Panel: Write message asks the provider directly, with its key.
  await page.locator('[aria-label="Git"]').first().click();
  const write = page.getByRole('button', { name: 'Write message', exact: true }).first();
  await write.waitFor();
  await page.waitForFunction(
    () => !document.querySelector('button[aria-label="Write message"]')?.hasAttribute('disabled'),
    null,
    { timeout: 10000 },
  );
  await write.click();
  await page.waitForFunction(
    () => document.querySelector('textarea, input[placeholder="Commit message"]')?.value,
    null,
    { timeout: 10000 },
  );
  const box = page.locator('[placeholder="Commit message"]').first();
  check('the message fills the box', (await box.inputValue()) === 'Add the readme');
  check(
    'the provider got its own key and model',
    asked.length === 1 && asked[0].auth === 'Bearer box-key' && asked[0].model === 'org/qwen',
    JSON.stringify(asked),
  );
  await page.screenshot({ path: `${shots}/git-write-message-done.png` });

  // Words typed while the message is being written stay; the written message shows in a toast (GPT's last M3 check).
  let release;
  answerAfter = new Promise((r) => (release = r));
  await box.fill('');
  await write.click();
  for (let i = 0; i < 100 && asked.length < 2; i += 1) await page.waitForTimeout(50);
  await box.fill('My own words');
  release();
  await page
    .getByText('Your own commit message was kept')
    .first()
    .waitFor({ timeout: 5000 })
    .catch(() => {});
  check('words typed meanwhile stay', (await box.inputValue()) === 'My own words');
  check(
    'the written message shows in a toast',
    (await page.getByText('You typed while this one was written: Add the readme').count()) === 1,
  );
  await page.screenshot({ path: `${shots}/git-write-message-typed-meanwhile.png` });

  // The provider goes off: grayed out, saying why.
  fake.closeAllConnections();
  await new Promise((r) => fake.close(r));
  await page.waitForFunction(
    () => document.querySelector('button[aria-label="Write message"]')?.hasAttribute('disabled'),
    null,
    { timeout: 90000 },
  );
  await page.mouse.move(700, 450);
  await write.locator('xpath=..').hover({ force: true });
  await page.waitForTimeout(1200);
  const tip = (await page.locator('[role=tooltip]').allInnerTexts()).join(' ');
  check('grayed out, saying why', tip.includes('Home box can’t be reached'), JSON.stringify(tip));
  await page.screenshot({ path: `${shots}/git-write-message-offline.png` });
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (err) {
  failed += 1;
  console.log('FAIL', err);
  await page.screenshot({ path: `${shots}/git-write-message-error.png` }).catch(() => {});
} finally {
  await browser.close();
  fake.closeAllConnections?.();
  fake.close();
}
console.log(`${checks - failed}/${checks} checks passed`);
process.exit(failed ? 1 : 0);
