// Clone repository in the Projects Panel's + menu, the numbers next to Pull and Push, and one-line notifications with
// their text in the middle.
// Run against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=<fake>/projects \
//   node web/test/git-clone-browser.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const projects = process.env.SINK_PROJECTS_DIR ?? '/tmp/fk/projects';
const shots = process.env.SHOTS_DIR ?? '/tmp/git-clone-shots';
fs.mkdirSync(shots, { recursive: true });
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${ok ? '' : info}`);
};

// A repository served as plain files, Git's oldest way over the web.
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'git-clone-'));
const git = (cwd, ...a) =>
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd });
const source = path.join(work, 'source');
fs.mkdirSync(source);
git(source, 'init', '-q', '-b', 'main');
fs.writeFileSync(path.join(source, 'README.md'), 'hello\n');
git(source, 'add', '.');
git(source, 'commit', '-qm', 'first');
const bare = path.join(work, 'served', 'user', 'clone-demo.git');
git(work, 'clone', '-q', '--bare', source, bare);
git(bare, 'update-server-info');
git(source, 'remote', 'add', 'origin', bare);
let hang = false;
const server = http.createServer((req, res) => {
  if (hang) return;
  const file = path.join(work, 'served', new URL(req.url, 'http://x').pathname);
  if (fs.existsSync(file) && fs.statSync(file).isFile()) res.end(fs.readFileSync(file));
  else res.writeHead(404).end();
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = `http://127.0.0.1:${server.address().port}/user/clone-demo.git`;
const cloned = path.join(projects, 'clone-demo');

const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});
page.setDefaultTimeout(10_000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const shot = (name) => page.screenshot({ path: path.join(shots, `${name}.png`) });
try {
  await page.goto(base);
  await page.locator('input').nth(0).fill('admin');
  await page.locator('input').nth(1).fill('test-pass-secret-123');
  await page.keyboard.press('Enter');
  const plus = page.getByRole('button', { name: 'New project or open folder' });
  const dialog = page.getByRole('dialog', { name: 'Clone repository' });
  const openDialog = async () => {
    await plus.click();
    await page.getByText('Clone repository…').click();
    await dialog.waitFor();
  };

  await openDialog();
  const [url, name] = [dialog.getByLabel('Address'), dialog.getByLabel('Folder name')];
  const ok = dialog.getByRole('button', { name: 'Clone', exact: true });
  check('Clone waits for an address', await ok.isDisabled());
  await url.fill(address.replace('clone-demo', 'nothing'));
  check('the folder name follows the address', (await name.inputValue()) === 'nothing');
  await ok.click();
  await dialog.getByText(/not found/).waitFor();
  await shot('failed');
  check('after a failure Clone can be tried again', await ok.isEnabled());

  hang = true;
  await url.fill(address);
  await ok.click();
  await dialog.getByRole('button', { name: 'Cloning…' }).waitFor();
  await shot('cloning');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await dialog.waitFor({ state: 'detached' });
  hang = false;
  await page.waitForTimeout(2_000);
  const left = fs.readdirSync(projects).filter((f) => /clone|nothing/.test(f));
  check('Cancel leaves nothing behind', left.length === 0, left.join());

  await openDialog();
  await url.fill(address);
  await ok.click();
  await dialog.waitFor({ state: 'detached' });
  check(
    'the files are there',
    fs.readFileSync(path.join(cloned, 'README.md'), 'utf8') === 'hello\n',
  );
  await page.locator('text=clone-demo').first().waitFor();

  await page
    .getByRole('tab', { name: /Git/ })
    .or(page.getByRole('button', { name: /^Git/ }))
    .first()
    .click();
  const pull = page.getByRole('button', { name: /^Pull/ });
  const push = page.getByRole('button', { name: /^Push/ });
  await pull.waitFor();
  check('no number while there is nothing to pull', (await pull.innerText()).trim() === '');
  const plain = (await pull.boundingBox()).width;

  fs.appendFileSync(path.join(source, 'README.md'), 'more\n');
  git(source, 'commit', '-qam', 'second');
  git(source, 'push', '-q', 'origin', 'main');
  git(bare, 'update-server-info');
  fs.writeFileSync(path.join(cloned, 'mine.txt'), 'mine\n');
  git(cloned, 'add', '.');
  git(cloned, 'commit', '-qm', 'mine');
  await page.getByRole('button', { name: 'Fetch' }).click();
  await page.getByRole('button', { name: 'Pull (1 behind)' }).waitFor();
  await page.getByRole('button', { name: 'Push (1 ahead)' }).waitFor();
  check('Pull shows 1', (await pull.innerText()).trim() === '1');
  check('Push shows 1', (await push.innerText()).trim() === '1');
  check('the button is wider for its number', (await pull.boundingBox()).width > plain);
  await page.mouse.move(700, 500);
  await page.waitForTimeout(400);
  await shot('numbers');

  // The text of a one-line notification sits level with its sign and its X.
  await page.route('**/git/push', (route) => route.fulfill({ json: { ok: true, output: '' } }));
  await push.click();
  const title = page.locator('.sink-toast-title', { hasText: 'Pushed to remote' });
  await title.waitFor();
  const middle = async (l) => {
    const b = await l.boundingBox();
    return b.y + b.height / 2;
  };
  const card = title.locator('xpath=ancestor::*[@role="status"]');
  const [t, c] = [await middle(title), await middle(card)];
  const x = await middle(card.getByRole('button', { name: 'Dismiss notification' }));
  check(
    'one line: the text is in the middle',
    Math.abs(t - c) < 1 && Math.abs(t - x) < 1,
    `${t} ${c} ${x}`,
  );
  await shot('one-line');

  // With more text under the title, the sign and the X stay at the top.
  await page.unroute('**/git/push');
  await page.route('**/git/push', (route) =>
    route.fulfill({
      status: 400,
      json: { error: 'Line one of a longer message that goes on. '.repeat(4) },
    }),
  );
  await push.click();
  const long = page.locator('.sink-toast-body', { hasText: 'Line one' });
  await long.waitFor();
  const alert = long.locator('xpath=ancestor::*[@role="alert"]');
  const box = await alert.boundingBox();
  const dismiss = await alert.getByRole('button', { name: 'Dismiss notification' }).boundingBox();
  check('several lines: the X stays at the top', dismiss.y - box.y < 14, `${dismiss.y - box.y}`);
  await shot('several-lines');
  check('no errors on the page', errors.length === 0, errors.join('; '));
} catch (err) {
  await shot('stopped');
  check('ran to the end', false, String(err).slice(0, 600));
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
  fs.rmSync(work, { recursive: true, force: true });
}
console.log(`${checks - failed}/${checks} passed`);
process.exit(failed ? 1 : 0);
