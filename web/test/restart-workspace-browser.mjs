// Restart Workspace, and the line in Sink while the agents' box starts or doesn't answer (SETTINGS.md "Workspace").
// Needs a fake Sink with it:   SINK_FAKE_PACKAGES=on node --import tsx server/test/fake-server.ts /tmp/box 3091
// SINK_FAKE_DIR is that folder.
import fs from 'node:fs';
import path from 'node:path';
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const box = path.join(process.env.SINK_FAKE_DIR ?? '/tmp/box', 'box');
const shots = process.env.SHOTS_DIR ?? '/tmp/restart-shots';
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
const make = (file) => fs.writeFileSync(path.join(box, file), '');
const remove = (file) => fs.rmSync(path.join(box, file), { force: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const errors = [];

async function open(options) {
  const page = await (await browser.newContext(options)).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  await page.locator('#sink-login-username').fill('admin');
  await page.locator('input[type=password]').fill('test-pass-secret-123');
  await page.locator('button[type=submit]').click();
  await page.locator('#sink-login-username').waitFor({ state: 'detached' });
  return page;
}

try {
  const page = await open({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: 'dark',
  });
  const settings = page.getByRole('button', { name: 'Settings', exact: true }).first();
  const notices = page.getByRole('region', { name: 'Notifications' });
  const says = (text) => notices.getByText(text).waitFor({ timeout: 12_000 });
  const quiet = (text) => notices.getByText(text).waitFor({ state: 'detached', timeout: 12_000 });
  const dialog = page.getByRole('dialog', { name: 'Restart Workspace?' });
  await settings.waitFor();
  check('no line while all is well', (await notices.count()) === 0);

  // Starting: seen by who has Sink open, and by who opens it then.
  make('gone');
  await says('The agents’ box is starting');
  await page.screenshot({ path: `${shots}/starting.png` });
  await page.reload();
  await says('The agents’ box is starting');
  await notices.getByRole('button', { name: 'Dismiss notification' }).click();
  await page.waitForTimeout(700);
  check('dismissed, it stays away', (await notices.count()) === 0);
  remove('gone');

  // Frozen: the line has the button.
  make('frozen');
  await says('The agents’ box doesn’t answer');
  await page.screenshot({ path: `${shots}/no-answer.png` });
  await notices.getByRole('button', { name: 'Restart Workspace' }).click();
  await dialog.waitFor();
  await page.screenshot({ path: `${shots}/dialog.png` });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await dialog.waitFor({ state: 'detached' });
  check('Cancel restarts nothing', fs.existsSync(path.join(box, 'frozen')));

  // Settings says the same, and has the button at all times.
  await settings.click();
  await page.getByRole('button', { name: 'Workspace', exact: true }).first().click();
  const row = page.locator('#setting-workspace-box');
  await row.getByText('It doesn’t answer.').waitFor();
  await page.screenshot({ path: `${shots}/settings.png` });
  const guide = page.locator('#setting-workspace-trouble').getByRole('link');
  check(
    'the guide for when an agent did something is linked',
    /KEEP-RUNNING\.md#when-an-agent-did-something/.test((await guide.getAttribute('href')) ?? ''),
  );
  await row.getByRole('button', { name: 'Restart Workspace' }).click();
  await dialog.getByRole('button', { name: 'Restart Workspace' }).click();
  await says(/The agents’ box is (re)?starting/);
  await dialog.waitFor({ state: 'detached' });
  await quiet(/The agents’ box/);
  check('it answers again', !fs.existsSync(path.join(box, 'frozen')));

  // With work going on: the question names it.
  await page.evaluate(async () => {
    const post = (url, body) =>
      fetch(`/api${url}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => r.json());
    const { project } = await post('/projects', { mode: 'new', name: `box-${Date.now()}` });
    await post('/run/start', { projectId: project.id, command: 'sleep 300' });
  });
  await settings.click();
  await page
    .getByPlaceholder(/Search/)
    .first()
    .fill('frozen');
  await page.getByText('Restart Workspace').first().click();
  await row.getByRole('button', { name: 'Restart Workspace' }).click();
  await dialog.getByText('Programs Sink started (1)').waitFor({ timeout: 12_000 });
  check('it names what runs', await dialog.getByText('sleep 300').isVisible());
  check(
    'and says it stops',
    await dialog.getByText('Everything that runs in it stops').isVisible(),
  );
  await page.screenshot({ path: `${shots}/dialog-work.png` });
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // The phone says it too, and restarts it (owner, 2026-12-25).
  make('frozen');
  const phone = await open({ ...devices['iPhone 15'], colorScheme: 'light' });
  const line = phone.getByRole('region', { name: 'Notifications' });
  await line.getByText('The agents’ box doesn’t answer').waitFor({ timeout: 15_000 });
  await phone.screenshot({ path: `${shots}/phone.png` });
  await line.getByRole('button', { name: 'Restart Workspace' }).click();
  const question = phone.getByRole('dialog', { name: 'Restart Workspace?' });
  await question.getByText('Programs Sink started').waitFor({ timeout: 12_000 });
  await phone.screenshot({ path: `${shots}/phone-dialog.png` });
  await question.getByRole('button', { name: 'Restart Workspace' }).click();
  await question.waitFor({ state: 'detached', timeout: 15_000 });
  await line.getByText(/The agents’ box/).waitFor({ state: 'detached', timeout: 20_000 });
  check('the phone restarts it', !fs.existsSync(path.join(box, 'frozen')));
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (err) {
  failed += 1;
  console.log('FAIL crashed', err?.message ?? err);
} finally {
  remove('gone');
  remove('frozen');
  await browser.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
