// `sink-install` (CHAT.md "Approvals", SETTINGS.md "Workspace"): an agent asks for a program and its chat shows the card,
// with Debian's own page; asked outside a chat it is a notice, and a row in Settings when the notice was put away.
// Needs a fresh fake Sink with an agents' box:
//   SINK_FAKE_PACKAGES=on node --import tsx server/test/fake-server.ts /tmp/ask 3091
// (its door for the command is at the port + 6).
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const door = `127.0.0.1:${Number(new URL(base).port) + 6}`;
const shots = process.env.SHOTS_DIR ?? '/tmp/sink-install-shots';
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

/** The command as it runs in the Terminal: its code and what it printed. */
const command = fileURLToPath(new URL('../../docker/sink-install', import.meta.url));
const inTerminal = (name) =>
  new Promise((resolve) =>
    execFile(
      command,
      [name],
      { env: { ...process.env, SINK_INSTALL_DOOR: door } },
      (err, out, more) => resolve({ code: err ? err.code : 0, out: out + more }),
    ),
  );

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const errors = [];
async function signIn(options) {
  const page = await (await browser.newContext(options)).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  await page.locator('#sink-login-username').fill('admin');
  await page.locator('input[type=password]').fill('test-pass-secret-123');
  await page.locator('button[type=submit]').click();
  return page;
}
const notices = (page) => page.getByRole('region', { name: 'Notifications' });
const debian = (within, name) =>
  within.locator(`a[href="https://packages.debian.org/trixie/${name}"][target=_blank]`);

try {
  const page = await signIn({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const api = async (method, path, data) => {
    const res = await page.request.fetch(`${base}/api${path}`, {
      method,
      data,
      headers: { origin: base },
    });
    if (!res.ok()) throw new Error(`${method} ${path}: ${res.status()} ${await res.text()}`);
    return res.json();
  };
  await page.getByRole('button', { name: 'Settings', exact: true }).first().waitFor();
  const { project } = await api('POST', '/projects', { name: 'films' });
  const { session } = await api('POST', '/sessions', {
    projectId: project.id,
    harnessId: 'claude',
    text: 'sink-install bash',
  });
  const { layout } = await api('GET', '/bootstrap');
  await api('PUT', '/layout', {
    layout: { ...layout, activeProjectId: project.id, activeSessionId: session.id },
  });
  await page.reload();

  /** Allow stands left of Deny, as on the approvals of the harnesses. */
  const allowFirst = async (where, place) => {
    const left = async (name) =>
      (await place.getByRole('button', { name, exact: true }).boundingBox()).x;
    check(`${where}: Allow is left of Deny`, (await left('Allow')) < (await left('Deny')));
  };

  // In a chat.
  const card = page.locator('.sink-approval-card').first();
  await card.waitFor();
  check('the card names the program', await card.getByText('Install a program: bash').isVisible());
  check('and links to Debian’s own page', await debian(card, 'bash').isVisible());
  check('no notice with buttons beside it', !(await notices(page).getByText('Allow').count()));
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${shots}/chat.png` });
  await allowFirst('the card', card);
  await card.getByRole('button', { name: 'Allow', exact: true }).click();
  await page.getByText('bash is installed, and stays after updates of Sink.').first().waitFor();
  check('the card is gone', (await page.locator('.sink-approval-card').count()) === 0);
  check('it is on the list', (await api('GET', '/system-packages')).packages[0].name === 'bash');

  await api('POST', `/sessions/${session.id}/turns`, { text: 'sink-install tar' });
  await card.waitFor();
  await card.getByRole('button', { name: 'Deny', exact: true }).click();
  await page.getByText('The owner said no to tar.').first().waitFor();

  // Outside a chat.
  const first = inTerminal('grep');
  const notice = notices(page).locator('[role=alert]', { hasText: 'Install a program: grep' });
  await notice.waitFor();
  check('the notice links to Debian’s own page', await debian(notice, 'grep').isVisible());
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${shots}/terminal.png` });
  await allowFirst('the notice', notice);
  await notice.getByRole('button', { name: 'Allow', exact: true }).click();
  const done = await first;
  check('the command says it is installed', done.code === 0, JSON.stringify(done));
  check('the notice is gone', (await notice.count()) === 0);

  const second = inTerminal('sed');
  const other = notices(page).locator('[role=alert]', { hasText: 'Install a program: sed' });
  await other.getByRole('button', { name: 'Dismiss notification' }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Workspace', exact: true }).first().click();
  const row = page.locator('[data-sink-package-question="sed"]');
  await row.getByText('Asked for outside a chat').waitFor();
  check('put away, it is still in Settings', await debian(row, 'sed').isVisible());
  check('and nowhere else', (await other.count()) === 0);
  await page.screenshot({ path: `${shots}/settings.png` });
  await allowFirst('the row in Settings', row);
  await row.getByRole('button', { name: 'Deny', exact: true }).click();
  const no = await second;
  check('Deny in Settings', no.code === 1 && /said no to sed/.test(no.out), JSON.stringify(no));
  await row.waitFor({ state: 'detached' });

  // On a phone, one asked before Sink was opened there.
  const third = inTerminal('gzip');
  await page.waitForTimeout(1000);
  const phone = await signIn({ ...devices['iPhone 15'], defaultBrowserType: undefined });
  const small = notices(phone).locator('[role=alert]', { hasText: 'Install a program: gzip' });
  await small.waitFor();
  await phone.waitForTimeout(400);
  await phone.screenshot({ path: `${shots}/phone.png` });
  await allowFirst('the phone’s notice', small);
  const allow = await small.getByRole('button', { name: 'Allow', exact: true }).boundingBox();
  check('the phone’s buttons are big enough', allow.height >= 32, JSON.stringify(allow));
  await small.getByRole('button', { name: 'Allow', exact: true }).click();
  check('Allow on the phone', (await third).code === 0);
  await page.waitForTimeout(300);
  check(
    'and the computer’s notice goes too',
    (await notices(page).getByText('gzip').count()) === 0,
  );
  check('no errors on the page', errors.length === 0, errors.join('; '));
} catch (err) {
  failed += 1;
  console.log(`FAIL stopped: ${err.stack}`);
} finally {
  await browser.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
