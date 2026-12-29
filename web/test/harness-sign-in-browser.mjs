// Going public, step 9 (HARNESSES.md "Harness sign-in"): Codex's own sign-in in Settings → Harnesses: Log in shows a
// link and a code, Cancel says so, finishing the sign-in shows who is signed in and turns Use own sign-in On, the
// models appear as the group "Codex", Use Off hides them, Log out says so. Then Claude Code's: a link and a code to
// paste back, a wrong code refused, the right one signs in, its models as the group "Claude Code".
// Run against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 SINK_DATA_DIR=<fake folder>/data \
//   node web/test/harness-sign-in-browser.mjs
import fs from 'node:fs';
import path from 'node:path';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const dataDir = process.env.SINK_DATA_DIR;
if (!dataDir) throw new Error('Give SINK_DATA_DIR: the fake Sink data folder.');
const shots = process.env.SHOTS_DIR ?? '/tmp/harness-sign-in-shots';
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

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const codexModels = async () =>
  (
    (await (await page.request.get(`${base}/api/harnesses`)).json()).capabilities.codex?.models ??
    []
  )
    .filter((m) => m.group === 'Codex')
    .map((m) => m.id);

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

  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Harnesses', exact: true }).first().click();
  await page.getByText('Codex', { exact: true }).first().click();
  const part = page.locator('[data-sign-in="codex"]');
  await part.waitFor();
  check('Codex has the sign-in part', await part.isVisible());
  check('Pi has none', (await page.locator('[data-sign-in="pi"]').count()) === 0);
  const text = await part.innerText();
  check('not signed in', text.includes('Not signed in'), text);
  check(
    'says agents can read it',
    text.includes('Every agent on this Sink can read this sign-in.'),
  );
  const use = part.getByRole('switch');
  check('Use own sign-in starts Off', (await use.getAttribute('aria-checked')) === 'false');
  check('no Codex group before signing in', (await codexModels()).length === 0);

  await part.getByRole('button', { name: 'Log in' }).click();
  await part.getByText('ABCD-1234').waitFor();
  check(
    'the link shows',
    (await part.getByRole('link').getAttribute('href')) ===
      'https://sign-in.example.test/codex/device',
  );
  check('no code field for a device code', (await part.locator('input').count()) === 0);
  check(
    'says how long the code works',
    (await part.innerText()).includes('The code works for 15 minutes'),
  );
  await page.screenshot({ path: path.join(shots, 'codex-sign-in-waiting.png') });

  // Copy: read back by pasting it. The second time without the browser's Clipboard API, as at a plain http:// address.
  for (const plainHttp of [false, true]) {
    if (plainHttp) {
      await page.waitForTimeout(1700);
      await page.evaluate(() =>
        Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }),
      );
    }
    const at = plainHttp ? 'without the Clipboard API' : 'normally';
    await part.getByRole('button', { name: 'Copy code' }).click();
    await part.getByRole('button', { name: 'Copied' }).waitFor();
    await part.evaluate((el) => {
      const field = document.createElement('textarea');
      field.id = 'paste-here';
      el.append(field);
      field.focus();
    });
    const field = page.locator('#paste-here');
    await page.keyboard.press('ControlOrMeta+V');
    const pasted = await field.inputValue();
    check(`Copy code ${at}`, pasted === 'ABCD-1234', pasted);
    // Something else on the clipboard, so the next round can't pass on this one's copy.
    await field.fill('something else');
    await field.press('ControlOrMeta+A');
    await field.press('ControlOrMeta+C');
    await field.evaluate((el) => el.remove());
  }

  await part.getByRole('button', { name: 'Cancel' }).click();
  await part.getByText('Sign-in cancelled.').waitFor();
  check('Cancel hides the code', (await part.getByText('ABCD-1234').count()) === 0);

  await part.getByRole('button', { name: 'Log in' }).click();
  await part.getByText('ABCD-1234').waitFor();
  fs.writeFileSync(path.join(dataDir, 'fake-sign-in-codex-fail'), '');
  await part.getByText('Device code authorization is turned off.').waitFor();
  check('a refused sign-in says why', (await part.getByRole('alert').count()) === 1);

  await part.getByRole('button', { name: 'Log in' }).click();
  await part.getByText('ABCD-1234').waitFor();
  fs.writeFileSync(path.join(dataDir, 'fake-sign-in-codex-ok'), '');
  await part.getByText('Signed in as you@example.com · plus').waitFor();
  check('Signed in.', (await part.innerText()).includes('Signed in.'));
  check('Use own sign-in turned On', (await use.getAttribute('aria-checked')) === 'true');
  await page.waitForFunction(
    async (b) =>
      ((await (await fetch(`${b}/api/harnesses`)).json()).capabilities.codex?.models ?? []).some(
        (m) => m.group === 'Codex',
      ),
    base,
  );
  check(
    'the Codex group has its own models only',
    JSON.stringify(await codexModels()) === JSON.stringify(['sink-signin/gpt-fake-codex']),
    JSON.stringify(await codexModels()),
  );
  const { defaultModel } = (await (await page.request.get(`${base}/api/harnesses`)).json())
    .capabilities.codex;
  check(
    'a new Codex chat starts on the sign-in, not on a server’s first model',
    defaultModel === 'sink-signin/gpt-fake-codex',
    defaultModel,
  );
  await page.screenshot({ path: path.join(shots, 'codex-signed-in.png') });

  await use.click();
  await page.waitForFunction(
    async (b) =>
      !((await (await fetch(`${b}/api/harnesses`)).json()).capabilities.codex?.models ?? []).some(
        (m) => m.group === 'Codex',
      ),
    base,
  );
  check('Use Off hides the group', (await codexModels()).length === 0);
  check('still signed in', (await part.innerText()).includes('Signed in as'));

  await page.reload();
  await main.waitFor();
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Harnesses', exact: true }).first().click();
  await page.getByText('Codex', { exact: true }).first().click();
  await part.waitFor();
  check('Use Off is kept after a reload', (await use.getAttribute('aria-checked')) === 'false');
  await use.click();
  await page.waitForFunction(async () => true);

  await part.getByRole('button', { name: 'Log out' }).click();
  await part.getByText('Logged out.').waitFor();
  check('Log out: not signed in', (await part.innerText()).includes('Not signed in'));
  await page.waitForFunction(
    async (b) =>
      !((await (await fetch(`${b}/api/harnesses`)).json()).capabilities.codex?.models ?? []).some(
        (m) => m.group === 'Codex',
      ),
    base,
  );
  check('Log out hides the group', (await codexModels()).length === 0);

  // Claude Code: a link, then the code that page shows, pasted back.
  const claudeModels = async () =>
    (
      (await (await page.request.get(`${base}/api/harnesses`)).json()).capabilities.claude
        ?.models ?? []
    )
      .filter((m) => m.group === 'Claude Code')
      .map((m) => m.id);
  await page.getByText('Claude Code', { exact: true }).first().click();
  const cc = page.locator('[data-sign-in="claude"]');
  await cc.waitFor();
  await cc.getByRole('button', { name: 'Log in' }).click();
  const field = cc.getByPlaceholder('Paste the code');
  await field.waitFor();
  check(
    'Claude Code: the link shows, no code to type there',
    (await cc.getByRole('link').getAttribute('href')) ===
      'https://sign-in.example.test/claude/device' && !(await cc.innerText()).includes('ABCD'),
  );
  const send = cc.getByRole('button', { name: 'Send code' });
  check('Send code waits for a code', await send.isDisabled());
  // The code field stands out from its box like every other field (one step lighter), also before it is focused.
  {
    const [fieldBg, boxBg] = await field.evaluate((input) => {
      const box = input.closest('.sink-field-box');
      return [
        getComputedStyle(box).backgroundColor,
        getComputedStyle(box.closest('[data-sign-in]')).backgroundColor,
      ];
    });
    check('the code field is lighter than its box', fieldBg !== boxBg, `${fieldBg} ${boxBg}`);
    await page.screenshot({ path: `${shots}/claude-sign-in-empty.png` });
  }
  await field.fill('wrong-code');
  await page.screenshot({ path: path.join(shots, 'claude-sign-in-code.png') });
  await send.click();
  await cc.getByText("That code wasn't accepted", { exact: false }).waitFor();
  check('a wrong code: Claude Code says why', (await cc.getByRole('alert').count()) === 1);
  check('a wrong code: Log in again', await cc.getByRole('button', { name: 'Log in' }).isVisible());
  await cc.getByRole('button', { name: 'Log in' }).click();
  await field.waitFor();
  await field.fill('good-code');
  await cc.getByRole('button', { name: 'Send code' }).click();
  await cc.getByText('Signed in as you@example.com · plus').waitFor();
  check(
    'Claude Code: signed in, Use On',
    (await cc.getByRole('switch').getAttribute('aria-checked')) === 'true',
  );
  await page.waitForFunction(
    async (b) =>
      ((await (await fetch(`${b}/api/harnesses`)).json()).capabilities.claude?.models ?? []).some(
        (m) => m.group === 'Claude Code',
      ),
    base,
  );
  check(
    'the Claude Code group has its own models',
    JSON.stringify(await claudeModels()) ===
      JSON.stringify(['sink-signin/default', 'sink-signin/sonnet', 'sink-signin/claude-haiku-4-5']),
    JSON.stringify(await claudeModels()),
  );
  await cc.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(shots, 'claude-signed-in.png') });
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (err) {
  failed += 1;
  console.log(`FAIL run: ${err.stack ?? err}`, errors.join(' | '));
  await page.screenshot({ path: path.join(shots, 'failure.png') }).catch(() => {});
} finally {
  await browser.close();
}
console.log(`${checks - failed}/${checks} checks passed`);
process.exit(failed ? 1 : 0);
