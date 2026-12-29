// The connection is lost and comes back (a sleeping laptop, a changed network): what the Terminal, File Explorer, Git,
// Run, Test and Preview show is right again without a reload, with everything that happened meanwhile, once each.
// Run against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=<fake>/projects \
//   node web/test/connection-back-browser.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const shared = await import('../../shared/dist/index.js');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/connection-back-shots';
fs.mkdirSync(shots, { recursive: true });
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${ok ? '' : info}`);
};

const projectsDir = process.env.SINK_PROJECTS_DIR ?? '/tmp/sink-fake/projects';
const project = fs.mkdtempSync(path.join(projectsDir, 'lost-'));
const git = (...a) =>
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], {
    cwd: project,
  }).toString();
const write = (name, text) => fs.writeFileSync(path.join(project, name), text);
// Writes a numbered line four times a second: a missing or doubled one shows.
write('count.sh', 'for i in $(seq 1 60); do echo "line-$i;"; sleep 0.25; done\n');
write('read.md', '# Before\n');
git('init', '-q');
git('add', '.');
git('commit', '-qm', 'init');

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
// Holds the page's live connections, so they can be cut and kept from coming back for a while.
await page.addInitScript(() => {
  const Real = window.WebSocket;
  window.lost = false;
  window.open_ = [];
  window.WebSocket = class extends Real {
    constructor(...a) {
      super(...(window.lost ? ['ws://127.0.0.1:1/'] : a));
      window.open_.push(this);
    }
  };
});
const until = async (ok) => {
  for (let i = 0; i < 60; i += 1) {
    if (await ok()) return true;
    await page.waitForTimeout(250);
  }
  return false;
};
/** The connection is gone while `meanwhile` happens, and then comes back. */
const lose = async (meanwhile) => {
  await page.evaluate(() => {
    window.lost = true;
    for (const s of window.open_) s.close();
  });
  await page.waitForTimeout(300);
  await meanwhile();
  await page.evaluate(() => (window.lost = false));
  await until(() =>
    page.evaluate(() => window.open_.some((s) => s.readyState === 1 && s.url.includes('/ws'))),
  );
  await page.waitForTimeout(1500);
};
/** Whether the numbered lines in a text are all there, in order, each once. */
const whole = (text) => {
  const seen = [...text.matchAll(/line-(\d+);/g)].map((m) => Number(m[1]));
  return seen.length > 12 && seen.every((n, i) => n === i + 1);
};
try {
  await page.goto(base);
  const login = page.locator('#sink-login-username');
  const mainArea = page.locator('[data-sink-main-area]');
  await login.or(mainArea).first().waitFor();
  if (await login.isVisible()) {
    await login.fill('admin');
    await page
      .locator('input[type=password]')
      .fill(process.env.SINK_PASSWORD ?? 'test-pass-secret-123');
    await page.locator('button[type=submit]').click();
  }
  await mainArea.waitFor();
  const api = async (method, url, data) =>
    page.request.fetch(`${base}/api${url}`, { method, ...(data ? { data } : {}) });
  const projectId = (await (await api('POST', '/projects', { path: project })).json()).project.id;
  await api('POST', '/layout/reset', {});
  const saved = (await (await api('GET', '/bootstrap')).json()).layout;
  await api('PATCH', '/settings', { modules: { enabled: { run: true, test: true } } });
  let layout = { ...saved, activeProjectId: projectId, activeSessionId: null };
  const chat = shared.findPanelLocation(layout, 'chat').tileId;
  layout = shared.dropPanelOnTile(layout, 'run', chat, 'right');
  layout = shared.dropPanelOnTile(layout, 'test', chat, 'right');
  await api('PUT', '/layout', { layout });
  await api('PUT', `/projects/${projectId}/commands/test`, { command: 'sh count.sh' });
  await page.reload();
  await mainArea.waitFor();
  await page.keyboard.press('Escape');
  const open = async (name) => {
    await page.locator(`[aria-label="${name}"]`).first().click();
    await page.waitForTimeout(800);
  };
  const shot = (name) => page.screenshot({ path: path.join(shots, `${name}.png`) });

  await open('Terminal');
  const fresh = page.getByRole('button', { name: /new shell/i });
  if (await fresh.count()) await fresh.first().click();
  const terminal = page.locator('.xterm-screen').first();
  const screen = () => page.locator('.xterm-rows').first().innerText();
  const type = async (text) => {
    await terminal.click();
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
  };
  await terminal.waitFor();
  await page.waitForTimeout(1000);
  await type('clear; sleep 2; echo mean$((40+2))while');
  await lose(() => page.waitForTimeout(3000));
  const count = async (text) => (await screen()).split(text).length - 1;
  check('Terminal: what was written meanwhile is there, once', (await count('mean42while')) === 1);
  await type('echo after$((40+2))');
  check('Terminal: goes on', await until(async () => (await count('after42')) === 1));
  await shot('terminal');

  await open('File Explorer');
  await page.getByText('read.md', { exact: true }).first().waitFor();
  await lose(() => write('new-meanwhile.txt', 'x\n'));
  const file = page.getByText('new-meanwhile.txt', { exact: true }).first();
  check('File Explorer: shows a file made meanwhile', await until(() => file.isVisible()));
  await shot('files');

  await open('Git');
  await page.getByText('new-meanwhile.txt').first().waitFor();
  await lose(() => {
    git('add', '.');
    git('commit', '-qm', 'meanwhile');
    write('other.txt', 'x\n');
  });
  check(
    'Git: shows what changed meanwhile',
    await until(() => page.getByText('other.txt').first().isVisible()),
  );
  await shot('git');

  const started = await api('POST', '/run/start', { projectId, command: 'sh count.sh' });
  check('a command runs', started.ok(), await started.text());
  await page.getByText('line-2;').first().waitFor();
  await lose(() => page.waitForTimeout(2000));
  /** What the Run or the Test Panel shows: the page's text from its title to the next Panel's. */
  const panel = async (title) => {
    const name = path.basename(project);
    const parts = (await page.locator('body').innerText()).split(`\n${name}\n`);
    const at = parts.findIndex((part) => part.split('\n').at(-1) === title);
    return parts[at + 1] ?? '';
  };
  await page
    .getByText(/line-2\d;/)
    .first()
    .waitFor();
  const ran = await panel('Run');
  check('Run: no line of the output is missing or twice', whole(ran), ran);
  await shot('run');
  await api('POST', '/run/stop-all', {});
  await page.waitForTimeout(500);

  await page
    .getByRole('button', { name: /run tests/i })
    .first()
    .click();
  await page.getByText('line-2;').first().waitFor();
  await lose(() => page.waitForTimeout(2000));
  await page
    .getByText(/line-2\d;/)
    .first()
    .waitFor();
  const tested = await panel('Test');
  check('Test: no line of the output is missing or twice', whole(tested), tested);
  await shot('test');

  await page.locator('[aria-label="File Explorer"]').first().click();
  await page.getByText('read.md', { exact: true }).first().dblclick();
  const shown = (text) => page.getByRole('heading', { name: text }).first();
  await shown('Before').waitFor();
  await lose(() => write('read.md', '# Meanwhile\n'));
  check(
    'Preview: shows a document changed meanwhile',
    await until(() => shown('Meanwhile').isVisible()),
  );
  await shot('preview');

  check('no errors on the page', errors.length === 0, errors.join('\n'));
} catch (err) {
  await page.screenshot({ path: path.join(shots, 'failed.png') });
  check('the test ran to its end', false, String(err));
}
await browser.close();
console.log(`${checks - failed} of ${checks} checks passed`);
process.exit(failed ? 1 : 0);
