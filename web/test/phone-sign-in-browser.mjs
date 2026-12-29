// Phone Settings → Harnesses and models → a harness → Sign-in: the same sign-in as in Settings → Harnesses on the
// computer, at the phone's sizes. Codex: a link and a code, Cancel, a login that worked, Log out. Claude Code: a wrong
// code refused, the right one signs in. A harness without its own sign-in shows none.
// Run against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 SINK_DATA_DIR=<fake folder>/data \
//   node web/test/phone-sign-in-browser.mjs
// Screenshots go to SINK_SCREENSHOTS (default /tmp/phone-sign-in).
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const dataDir = process.env.SINK_DATA_DIR;
if (!dataDir) throw new Error('Give SINK_DATA_DIR: the fake Sink data folder.');
const shots = process.env.SINK_SCREENSHOTS ?? '/tmp/phone-sign-in';
await mkdir(shots, { recursive: true });
const failures = [];
let checks = 0;
const check = (name, ok, what = '') => {
  checks += 1;
  if (!ok) {
    failures.push(name);
    console.log(`FAIL ${name}: ${JSON.stringify(what)}`);
  }
};
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);

try {
  for (const [model, colorScheme] of [
    ['iPhone SE', 'light'],
    ['iPhone 15', 'dark'],
    ['iPhone 15 landscape', 'light'],
  ]) {
    const at = `${model}, ${colorScheme}`;
    const okFile = path.join(dataDir, 'fake-sign-in-codex-ok');
    await rm(okFile, { force: true });
    const context = await browser.newContext({
      ...devices[model],
      colorScheme,
      reducedMotion: 'reduce',
    });
    context.setDefaultTimeout(10_000);
    await context.request.post(base + '/api/auth/login', {
      data: {
        username: 'admin',
        password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123',
      },
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(base);
    const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' });
    // Everything a finger touches is 44 tall or has a touch area that is, nothing is cut off, no text is under 13.
    const looksRight = async (name) => {
      const found = await page.locator('[data-sign-in]').evaluate((part) => {
        const wrong = [];
        const box = part.getBoundingClientRect();
        for (const el of part.querySelectorAll('button:not([role=switch]), input, a')) {
          const r = el.getBoundingClientRect();
          const field = el.tagName === 'INPUT' ? el.parentElement.getBoundingClientRect() : r;
          if (field.height < 44) wrong.push([el.textContent || el.tagName, field.height]);
        }
        for (const el of part.querySelectorAll('*')) {
          const r = el.getBoundingClientRect();
          if (r.right > box.right + 1 || r.left < box.left - 1) wrong.push(['outside', el.tagName]);
          const words = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
          if (words && parseFloat(getComputedStyle(el).fontSize) < 13) {
            wrong.push([el.textContent, getComputedStyle(el).fontSize]);
          }
        }
        return wrong;
      });
      check(`${at}: ${name} has the phone's sizes`, found.length === 0, found);
      check(
        `${at}: ${name} doesn't scroll sideways`,
        await page
          .locator('.sink-phone-settings-content')
          .evaluate((el) => el.scrollWidth <= el.clientWidth),
      );
      await page.locator('[data-sign-in]').scrollIntoViewIfNeeded();
      await page.screenshot({
        path: `${shots}/${model.toLowerCase().replaceAll(' ', '-')}-${colorScheme}-${name.toLowerCase().replaceAll(' ', '-')}.png`,
      });
    };

    await button('Phone Settings').click();
    await button('Harnesses and models').click();
    await button(/^Pi/).click();
    await page.getByText('Applies to new sessions started on this phone.').waitFor();
    check(`${at}: Pi has no sign-in`, (await page.locator('[data-sign-in]').count()) === 0);
    await button('Back').click();

    await button(/^Codex/).click();
    const codex = page.locator('[data-sign-in="codex"]');
    await codex.getByText('Not signed in').waitFor();
    await looksRight('Codex signed out');
    await codex.getByRole('button', { name: 'Log in' }).click();
    await codex.getByText('ABCD-1234').waitFor();
    check(
      `${at}: the link opens Codex's page`,
      (await codex.getByRole('link').getAttribute('href')) ===
        'https://sign-in.example.test/codex/device',
    );
    await looksRight('Codex waiting');
    await codex.getByRole('button', { name: 'Copy code' }).tap();
    await codex.getByRole('button', { name: 'Copied' }).waitFor();
    // Read back by pasting it into a field of the page's own.
    await page.evaluate(() => {
      const field = document.createElement('textarea');
      field.id = 'paste-here';
      document.body.append(field);
      field.focus();
    });
    await page.keyboard.press('ControlOrMeta+V');
    const code = await page.locator('#paste-here').inputValue();
    check(`${at}: Copy code`, code === 'ABCD-1234', code);
    await page.locator('#paste-here').evaluate((el) => el.remove());
    await codex.getByRole('button', { name: 'Cancel' }).click();
    await codex.getByText('Sign-in cancelled.').waitFor();
    await codex.getByRole('button', { name: 'Log in' }).click();
    await codex.getByText('ABCD-1234').waitFor();
    await writeFile(okFile, '');
    await codex.getByText('Signed in as you@example.com · plus').waitFor();
    check(
      `${at}: Use own sign-in turned On`,
      (await codex.getByRole('switch').getAttribute('aria-checked')) === 'true',
    );
    await looksRight('Codex signed in');
    await codex.getByRole('button', { name: 'Log out' }).click();
    await codex.getByText('Not signed in').waitFor();
    await button('Back').click();

    await button(/^Claude Code/).click();
    const claude = page.locator('[data-sign-in="claude"]');
    await claude.getByRole('button', { name: 'Log in' }).click();
    const field = claude.getByPlaceholder('Paste the code');
    await field.fill('wrong');
    await looksRight('Claude Code waiting');
    await claude.getByRole('button', { name: 'Send code' }).click();
    await claude.getByRole('alert').waitFor();
    if (!(await field.isVisible())) await claude.getByRole('button', { name: 'Log in' }).click();
    await field.fill('good-code');
    await claude.getByRole('button', { name: 'Send code' }).click();
    await claude.getByText(/^Signed in as/).waitFor();
    check(`${at}: Claude Code signed in`, true);
    await claude.getByRole('button', { name: 'Log out' }).click();
    await claude.getByText('Not signed in').waitFor();
    // The list says it where a login is wanted but gone, so nobody has to open each harness.
    if ((await claude.getByRole('switch').getAttribute('aria-checked')) === 'false') {
      await claude.getByRole('switch').click();
    }
    await page.locator('[data-sign-in="claude"] [role=switch][aria-checked=true]').waitFor();
    await button('Back').click();
    await button(/^Claude Code.*Not signed in/).waitFor();
    check(`${at}: the list says Not signed in`, true);
    await button(/^Claude Code/).click();
    await claude.getByRole('switch').click();
    await page.locator('[data-sign-in="claude"] [role=switch][aria-checked=false]').waitFor();
    check(`${at}: no page errors`, errors.length === 0, errors);
    await context.close();
  }
} finally {
  await browser.close();
}
console.log(`${checks} checks, ${failures.length} failed`);
if (failures.length) process.exitCode = 1;
