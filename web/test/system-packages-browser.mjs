// Settings → Workspace (SETTINGS.md "Workspace"): there only where agents have a box of their own; install, a name that
// doesn't exist, remove, one that can't be removed, installed by hand, and a box that doesn't answer.
// Needs a fake Sink with it:   SINK_FAKE_PACKAGES=on node --import tsx server/test/fake-server.ts /tmp/pkg 3091
// SINK_FAKE_DIR is that folder. For the last check, one without: SINK_PLAIN_URL (left out: that check is skipped).
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const plain = process.env.SINK_PLAIN_URL;
const down = path.join(process.env.SINK_FAKE_DIR ?? '/tmp/pkg', 'box', 'down');
const shots = process.env.SHOTS_DIR ?? '/tmp/package-shots';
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
const errors = [];

async function openSettings(url, viewport = { width: 1440, height: 900 }, colorScheme = 'dark') {
  const page = await (await browser.newContext({ viewport, deviceScaleFactor: 2 })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.emulateMedia({ colorScheme });
  await page.goto(url);
  await page.locator('#sink-login-username').fill('admin');
  await page.locator('input[type=password]').fill('test-pass-secret-123');
  await page.locator('button[type=submit]').click();
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Storage', exact: true }).first().waitFor();
  return page;
}
/**
 * How many pixels the text of a row's name and of its state are apart in height. Looked at with a zoom of 125%: at 100%
 * Chrome on Linux rounds the difference away that the owner saw on a Mac.
 */
const linesApart = (page, name) =>
  page.locator(`[data-sink-package="${name}"]`).evaluate((row) => {
    document.documentElement.style.zoom = '1.25';
    const [label, state] = [...row.querySelectorAll('span')].map((span) => {
      // A box without size stands on the line of the text.
      const mark = document.createElement('i');
      mark.style.cssText = 'display:inline-block;width:0;height:0';
      span.append(mark);
      const line = mark.getBoundingClientRect().bottom;
      mark.remove();
      return line;
    });
    document.documentElement.style.zoom = '';
    return Math.abs(label - state);
  });
const section = (page) => page.getByRole('button', { name: 'Workspace', exact: true });

try {
  const page = await openSettings(base);
  await section(page).first().click();
  const field = page.getByLabel('Package to install');
  const install = page.getByRole('button', { name: 'Install', exact: true });
  const row = (name) => page.locator(`[data-sink-package="${name}"]`);
  const byHand = (name) => page.locator(`[data-sink-by-hand="${name}"]`);
  const says = (name, text) => row(name).getByText(text).waitFor({ timeout: 8000 });
  const inLine = async (name, state, on = page) => {
    const apart = await linesApart(on, name);
    check(`"${state}" is in line with the name`, apart < 0.1, `${apart} px apart`);
  };
  await page.getByText('None yet.').waitFor();
  check('Install waits for a name', await install.isDisabled());

  await field.fill('two names');
  await install.click();
  check('two names are refused', await page.getByText('One name at a time').isVisible());
  await field.fill('--purge');
  await field.press('Enter');
  check('no name is refused', await page.getByText('has only small letters').isVisible());

  await field.fill('FFmpeg');
  await field.press('Enter');
  await says('ffmpeg', 'Installing…');
  await inLine('ffmpeg', 'Installing…');
  check('the field is empty again', (await field.inputValue()) === '');
  await says('ffmpeg', 'Installed');
  await inLine('ffmpeg', 'Installed');
  await field.fill('ffmpeg');
  await install.click();
  check('the same one twice is refused', await page.getByText('on the list already').isVisible());

  for (const name of ['nosuch-thing', 'git', 'stuck-lib']) {
    await field.fill(name);
    await field.press('Enter');
    await row(name).waitFor();
  }
  await says('nosuch-thing', 'Not installed');
  await says('nosuch-thing', 'Debian has no package');
  await inLine('nosuch-thing', 'Not installed');
  await says('git', 'Comes with Sink');
  await inLine('git', 'Comes with Sink');
  await says('stuck-lib', 'Installed');
  await page.screenshot({ path: `${shots}/packages.png` });

  await byHand('blender').getByRole('button', { name: 'Add to list' }).click();
  await says('blender', 'Installed');
  check('it is no longer among those by hand', (await byHand('blender').count()) === 0);

  await row('nosuch-thing').getByRole('button', { name: 'Try again' }).click();
  await says('nosuch-thing', 'Installing…');
  await says('nosuch-thing', 'Not installed');

  await row('ffmpeg').getByRole('button', { name: 'Remove' }).click();
  await says('ffmpeg', 'Removing…');
  await inLine('ffmpeg', 'Removing…');
  await row('ffmpeg').waitFor({ state: 'detached', timeout: 8000 });
  await row('stuck-lib').getByRole('button', { name: 'Remove' }).click();
  await byHand('stuck-lib').getByText('because blender needs it').waitFor({ timeout: 8000 });
  check('and it is off the list', (await row('stuck-lib').count()) === 0);

  await page.reload();
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await section(page).first().click();
  await says('blender', 'Installed');

  fs.writeFileSync(down, '');
  await page.getByText('No answer: Workspace not reachable').waitFor({ timeout: 15_000 });
  await field.fill('jq');
  await field.press('Enter');
  await says('jq', 'Waiting');
  await inLine('jq', 'Waiting');
  fs.rmSync(down);
  await says('jq', 'Installed');
  check('the note is gone once it answers', (await page.getByText('No answer:').count()) === 0);

  await page
    .getByPlaceholder(/Search/)
    .first()
    .fill('apt');
  check('search finds it', await page.getByText('System packages').first().isVisible());

  if (plain) {
    const other = await openSettings(plain);
    check('not there without a box of their own', (await section(other).count()) === 0);
  }

  // A small window, light. (The phone has its own few settings; this section isn't among them.)
  const small = await openSettings(base, { width: 900, height: 700 }, 'light');
  await section(small).first().click();
  await small.locator('[data-sink-package="nosuch-thing"]').scrollIntoViewIfNeeded();
  const cut = await small.evaluate(
    () =>
      [...document.querySelectorAll('[data-sink-package] button, [data-sink-by-hand] button')]
        .map((b) => b.getBoundingClientRect())
        .filter((r) => r.left < 0 || r.right > document.documentElement.clientWidth).length,
  );
  check('no button is cut off in a small window', cut === 0, String(cut));
  await inLine('nosuch-thing', 'Not installed', small);
  await small.screenshot({ path: `${shots}/packages-small-light.png` });
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (err) {
  failed += 1;
  console.log('FAIL crashed', err?.message ?? err);
} finally {
  fs.rmSync(down, { force: true });
  await browser.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
