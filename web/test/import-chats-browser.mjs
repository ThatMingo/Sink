// Import chats: right-click a project, choose the folder with Claude Code's chats, tick some, see what became of each.
// Run against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=<fake>/projects \
//   node web/test/import-chats-browser.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/import-chats-shots';
fs.mkdirSync(shots, { recursive: true });
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${ok ? '' : info}`);
};

// A folder as on someone's Mac.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'import-chats-'));
const claude = path.join(home, '.claude');
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function chat(n, cwd, title, question, answer, at, { cut = false, side = 0 } = {}) {
  const dir = path.join(claude, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const line = (type, content) =>
    JSON.stringify({
      type,
      cwd,
      sessionId: id(n),
      timestamp: at,
      message: { role: type, content },
    });
  const all = [line('user', question), line('assistant', answer)];
  if (title) all.push(JSON.stringify({ type: 'ai-title', aiTitle: title, sessionId: id(n) }));
  fs.writeFileSync(path.join(dir, `${id(n)}.jsonl`), all.join('\n') + (cut ? '' : '\n'));
  for (let i = 0; i < side; i += 1) {
    fs.mkdirSync(path.join(dir, id(n), 'subagents'), { recursive: true });
    fs.writeFileSync(path.join(dir, id(n), 'subagents', `agent-${i}.jsonl`), '{}\n');
  }
}
const app = '/Users/you/code/import-demo';
chat(
  1,
  app,
  'Plan the login page',
  'How should the login look?',
  'Two fields and a button.',
  '2026-12-12T09:00:00Z',
  { side: 5 },
);
chat(
  2,
  `${app}/.claude/worktrees/brave-fox`,
  'Fix the slow search',
  'Search is slow',
  'Now it has an index.',
  '2026-12-20T09:00:00Z',
);
chat(3, app, null, 'Which colors fit a bakery?', 'Warm ones.', '2026-12-05T09:00:00Z', {
  cut: true,
});
chat(4, '/Users/you/code/other-site', 'Move the site', 'Move it', 'Moved.', '2026-12-28T09:00:00Z');
fs.writeFileSync(path.join(claude, '.credentials.json'), '{"private":true}');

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
/** The paths of all files that left the browser. */
const sent = [];
page.on('request', (r) => {
  const meta = r.method() === 'POST' && r.headers()['upload-metadata'];
  if (!meta) return;
  const value = meta.split(',').find((m) => m.startsWith('relativePath '));
  sent.push(Buffer.from(value.split(' ')[1], 'base64').toString());
});
const shot = (name) => page.screenshot({ path: path.join(shots, `${name}.png`) });
try {
  await page.goto(base);
  await page.locator('input').nth(0).fill('admin');
  await page.locator('input').nth(1).fill('test-pass-secret-123');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'New project or open folder' }).click();
  await page.getByText('New project…').click();
  await page.getByLabel('Project folder name').fill('import-demo');
  await page.getByRole('button', { name: 'Create project' }).click();
  const project = page
    .locator('[aria-label="Projects and sessions"]')
    .getByText('import-demo', { exact: true });
  await project.waitFor();
  const dialog = page.getByRole('dialog', { name: 'Import chats' });
  const openDialog = async () => {
    await project.click({ button: 'right' });
    await page.getByText('Import chats…').click();
    await dialog.waitFor();
    await dialog.getByRole('tab', { name: 'Claude Code' }).click();
  };
  const choose = async (folder) => {
    const chooser = page.waitForEvent('filechooser');
    await dialog.getByRole('button', { name: 'Choose folder…' }).click();
    await (await chooser).setFiles(folder);
  };
  const tickBox = (name) => dialog.getByRole('checkbox', { name, exact: true });

  await openDialog();
  check('it says which folder', /\.claude.projects/.test(await dialog.innerText()));
  await shot('1-choose');

  const empty = path.join(home, 'empty');
  fs.mkdirSync(empty);
  fs.writeFileSync(path.join(empty, 'notes.txt'), 'nothing');
  await choose(empty);
  await dialog.getByText('No Claude Code chats were found').waitFor();
  check('a folder without chats says so', true);

  await choose(claude);
  await dialog.getByText('Plan the login page').waitFor();
  const folders = () =>
    dialog
      .locator('[data-sink-import-folder]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-sink-import-folder')));
  check(
    'the folder named like the project stands first, worktrees within it',
    (await folders()).join() === 'import-demo,other-site',
    await folders(),
  );
  const rows = await dialog.locator('[data-sink-import-chat]').allInnerTexts();
  check(
    'its chats, the one used last first, by name or first words',
    rows.length === 3 &&
      rows[0].startsWith('Fix the slow search') &&
      rows[1].startsWith('Plan the login page') &&
      rows[2].startsWith('Which colors fit a bakery?'),
    JSON.stringify(rows),
  );
  check('the other folder is folded', !(await dialog.getByText('Move the site').isVisible()));
  const go = dialog.getByRole('button', { name: /^Import/ });
  check('Import waits for a tick', await go.isDisabled());
  await tickBox('All chats of import-demo').click();
  check('a folder ticks all its chats', (await go.innerText()) === 'Import 3 chats');
  await tickBox('Fix the slow search').click();
  check('one can be left out', (await go.innerText()) === 'Import 2 chats');
  await shot('2-tick');
  check('nothing was sent so far', sent.length === 0, sent.join());
  await go.click();
  await dialog.getByText('Adding to Claude Code…').waitFor();
  await shot('3-importing');
  await dialog.getByRole('button', { name: 'Done' }).waitFor();
  check('one was added', (await dialog.locator('[data-sink-import-result=added]').count()) === 1);
  const refused = await dialog.locator('[data-sink-import-result=refused]').innerText();
  check('one was refused, with the reason', /bakery[^]*middle of a line/.test(refused), refused);
  await shot('4-result');
  const wanted = [`${id(1)}.jsonl`, `${id(3)}.jsonl`];
  for (let i = 0; i < 5; i += 1) wanted.push(`${id(1)}/subagents/agent-${i}.jsonl`);
  check(
    'only the ticked chats were sent, with their side files',
    [...sent].sort().join() === wanted.sort().join(),
    sent.join(),
  );
  await dialog.getByRole('button', { name: 'Done' }).click();

  const session = page.getByText('Imported with 5 side files');
  if (!(await session.isVisible())) await project.click();
  await session.first().click();
  await page.getByText('Two fields and a button.').first().waitFor();
  check('the chat is in the project, with its history', true);
  await shot('5-chat');

  await openDialog();
  await choose(path.join(claude, 'projects'));
  await tickBox('Plan the login page').click();
  await go.click();
  await dialog.locator('[data-sink-import-result=there]').waitFor();
  check('a chat that is there already is named so', true);
  await dialog.getByRole('button', { name: 'Done' }).click();

  // The other harnesses have folders and files of their own.
  const codex = path.join(home, '.codex', 'sessions', '2026', '12', '12');
  fs.mkdirSync(codex, { recursive: true });
  fs.writeFileSync(
    path.join(codex, `rollout-2026-12-12T09-00-00-${id(9)}.jsonl`),
    [
      { type: 'session_meta', payload: { id: id(9), cwd: app, source: 'cli' } },
      { type: 'event_msg', payload: { type: 'user_message', message: 'A Codex question' } },
    ]
      .map((l) => `${JSON.stringify(l)}\n`)
      .join(''),
  );
  await openDialog();
  await dialog.getByRole('tab', { name: 'Codex' }).click();
  check('Codex has its own folder', /\.codex.sessions/.test(await dialog.innerText()));
  await shot('6-codex');
  await choose(path.join(home, '.codex', 'sessions'));
  await tickBox('A Codex question').waitFor();
  check('and its chats are listed', true);
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // The chat goes to another Sink (here: another project) as a file, under the name the user gave it.
  const panel = page.locator('[aria-label="Projects and sessions"]');
  await panel.getByText('Imported with 5 side files').click({ button: 'right' });
  await page.getByText('Rename', { exact: true }).click();
  await page.getByRole('dialog').locator('input').fill('Login, second try');
  await page.keyboard.press('Enter');
  await panel.getByText('Login, second try').click({ button: 'right' });
  await shot('7-menu');
  await page.getByText('Export for another Sink…').click();
  const exporting = page.getByRole('dialog', { name: 'Export for another Sink' });
  check('Export says that passwords can be in it', /passwords/.test(await exporting.innerText()));
  await shot('8-export');
  const download = page.waitForEvent('download');
  await exporting.getByRole('button', { name: 'Export', exact: true }).click();
  const saved = await download;
  check(
    'the file is named like the chat',
    saved.suggestedFilename() === 'login-second-try.sinkchat',
  );
  const exported = path.join(home, 'chat.sinkchat');
  await saved.saveAs(exported);
  await exporting.waitFor({ state: 'detached' });

  await page.getByRole('button', { name: 'New project or open folder' }).click();
  await page.getByText('New project…').click();
  await page.getByLabel('Project folder name').fill('second-sink');
  await page.getByRole('button', { name: 'Create project' }).click();
  await panel.getByText('second-sink', { exact: true }).click({ button: 'right' });
  await page.getByText('Import chats…').click();
  await dialog.getByRole('tab', { name: 'Codex' }).click();
  const chooseFile = async (file) => {
    const chooser = page.waitForEvent('filechooser');
    await dialog.getByRole('button', { name: 'Choose exported file…' }).click();
    await (await chooser).setFiles(file);
  };
  const half = path.join(home, 'half.sinkchat');
  fs.writeFileSync(half, fs.readFileSync(exported).subarray(0, -10));
  await chooseFile(half);
  await dialog.getByText('This file is not whole').waitFor();
  check('half a file is refused', true);
  sent.length = 0;
  await chooseFile(exported);
  await tickBox('Login, second try').waitFor();
  check('the chat in the file is ticked', (await go.innerText()) === 'Import 1 chat');
  await shot('9-from-file');
  await go.click();
  await dialog.locator('[data-sink-import-result=added]').waitFor();
  check('it was sent with its side files', sent.length === 6, sent.join());
  await dialog.getByRole('button', { name: 'Done' }).click();
  if ((await panel.getByText('Login, second try').count()) < 2)
    await panel.getByText('second-sink', { exact: true }).click();
  await panel.getByText('Login, second try').nth(1).waitFor();
  check('it is in the other project, with its name', true);

  // A chat that Claude Code still writes in changes after the folder was chosen.
  await openDialog();
  await choose(claude);
  await tickBox('Fix the slow search').click();
  const inUse = path.join(
    claude,
    'projects',
    `${app}/.claude/worktrees/brave-fox`.replace(/[^a-zA-Z0-9]/g, '-'),
    `${id(2)}.jsonl`,
  );
  fs.appendFileSync(inUse, '{"type":"mode"}\n');
  await go.click();
  const changed = await dialog.locator('[data-sink-import-result]').innerText();
  check('a file that changed meanwhile is named', /changed since you chose/.test(changed), changed);
  await dialog.getByRole('button', { name: 'Done' }).click();
  check('no page errors', errors.length === 0, errors.join('\n'));
} catch (err) {
  failed += 1;
  console.log(`FAIL ${err.message}`);
  await shot('failed');
} finally {
  await browser.close();
  fs.rmSync(home, { recursive: true, force: true });
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
