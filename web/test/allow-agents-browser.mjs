// The Git Panel marks a GitHub remote that agents may not use yet, and offers Allow agents (GIT.md, "GitHub"). Run
// against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=<fake>/projects \
//   node web/test/allow-agents-browser.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/allow-agents-shots';
fs.mkdirSync(shots, { recursive: true });
const repo = path.join(process.env.SINK_PROJECTS_DIR ?? '/tmp/fk/projects', 'second-project');
const git = (...args) => execFileSync('git', args, { cwd: repo });
git('init', '-q');
// As an agent or another app would add them.
git('remote', 'add', 'origin', 'https://github.com/someone/a-repository-with-a-long-name.git');
git('remote', 'add', 'elsewhere', 'https://example.com/someone/thing.git');

let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${ok ? '' : info}`);
};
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
const mark = page.getByText("Agents can't push here yet.");
const allow = page.getByRole('button', { name: 'Allow agents', exact: true });
/** The list starts folded. */
const openRemotes = async () => {
  await page.locator('[aria-label="Git"]').first().click();
  await page.getByText('Remotes', { exact: true }).click();
};
try {
  await page.goto(base);
  await page.locator('#sink-login-username').fill('admin');
  await page.locator('input[type=password]').fill('test-pass-secret-123');
  await page.locator('button[type=submit]').click();
  await page.locator('[data-sink-main-area]').first().waitFor();
  await openRemotes();
  await allow.waitFor();
  check('only the remote on GitHub is marked', (await mark.count()) === 1);
  await page.screenshot({ path: path.join(shots, '1-light.png') });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(shots, '2-dark.png') });
  await page.emulateMedia({ colorScheme: 'light' });

  // Fetch, with the user logged in to GitHub: that login isn't used for a remote the user didn't allow. The fake Sink
  // plays GitHub's side; Git itself asks by SSH, where a stand-in has no key, so nothing reaches the real GitHub.
  const ssh = path.join(shots, 'ssh');
  fs.writeFileSync(
    ssh,
    '#!/bin/sh\necho "git@github.com: Permission denied (publickey)." >&2\nexit 255\n',
    { mode: 0o755 },
  );
  git('config', 'core.sshCommand', ssh);
  git('remote', 'remove', 'elsewhere');
  git('remote', 'set-url', 'origin', 'git@github.com:someone/a-repository-with-a-long-name.git');
  const account = await page.evaluate(async () => {
    const post = async (address) =>
      (
        await fetch(address, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        })
      ).json();
    const stateOf = (answer) => /state=([^&"]+)/.exec(JSON.stringify(answer))[1];
    const visit = (address) => fetch(address, { redirect: 'manual' });
    const app = stateOf(await post('/api/github/app'));
    await visit(`/api/github/app/created?code=good-code&state=${app}`);
    const login = stateOf(await post('/api/github/login'));
    await visit(`/api/github/callback?code=x&state=${login}`);
    return (await (await fetch('/api/github')).json()).account;
  });
  check('logged in to the fake GitHub', account === 'fake-user', String(account));
  await page.getByRole('button', { name: 'Fetch', exact: true }).click();
  await page.getByText(/doesn't use your GitHub login for "origin" yet/).waitFor();
  check('Fetch names the remote and Allow agents', true);
  await page.screenshot({ path: path.join(shots, '3-fetch.png') });

  await allow.click();
  await mark.waitFor({ state: 'detached' });
  check('Allow agents takes the mark away', (await allow.count()) === 0);
  await page.reload();
  await openRemotes();
  await page.getByText('origin', { exact: true }).first().waitFor();
  check('still so after a reload', (await mark.count()) === 0);

  git('remote', 'set-url', 'origin', 'https://github.com/someone/another.git');
  await mark.waitFor();
  check('an address changed outside the Git Panel brings it back by itself', true);

  await page.getByRole('button', { name: 'Add remote', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  const fields = dialog.locator('input:not([type=radio]):not([type=checkbox])');
  await fields.nth(0).fill('mine');
  await fields.nth(1).fill('https://github.com/someone/mine.git');
  await dialog.getByRole('button', { name: 'Add remote', exact: true }).click();
  await page.getByText('mine', { exact: true }).first().waitFor();
  check('a remote the user adds is allowed at once', (await mark.count()) === 1);
  check('no page errors', errors.length === 0, errors.join('\n'));
} catch (error) {
  await page.screenshot({ path: path.join(shots, 'failed.png') });
  check('ran to the end', false, error.message);
}
await browser.close();
console.log(`${checks - failed} of ${checks} checks passed`);
process.exit(failed ? 1 : 0);
