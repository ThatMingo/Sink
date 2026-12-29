// The way from a fresh Sink to the first chat (the stranger's look, docs/WORK/STRANGER-LOOK.md, 1, 2, 3 and 8): the
// empty places offer New project, Open folder can't open the folder of all projects, the Chat names the next missing
// step, a harness that works is taken when the default one can't, and the phone says early that it needs a computer.
//   Needs a fresh folder, and a start for each part:
//   SINK_FAKE_NOT_INSTALLED=pi,codex,claude,dsh node --import tsx server/test/fake-server.ts /tmp/fs1 3091 -> PART=none
//   SINK_FAKE_NOT_INSTALLED=codex,claude,dsh SINK_FAKE_NO_MODELS=pi ... /tmp/fs2 3101                      -> PART=models
//   SINK_FAKE_NOT_INSTALLED=codex,dsh SINK_FAKE_NO_MODELS=claude ... /tmp/fs3 3111                         -> PART=default
//   PART=none SINK_URL=http://127.0.0.1:3091 node web/test/first-start-browser.mjs
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const part = process.env.PART ?? 'none';
const shots = process.env.SINK_SCREENSHOTS ?? '/tmp/first-start';
await mkdir(shots, { recursive: true });
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);
const login = { username: 'admin', password: 'test-pass-secret-123' };
const open = async (options) => {
  const context = await browser.newContext({ deviceScaleFactor: 2, ...options });
  context.setDefaultTimeout(8000);
  await context.request.post(`${base}/api/auth/login`, { data: login });
  const page = await context.newPage();
  page.on('pageerror', (error) => assert.fail(error.message));
  await page.goto(base);
  return page;
};
const shot = (page, name) => page.screenshot({ path: `${shots}/${part}-${name}.png` });
const page = await open({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
const text = (name) => page.getByText(name, { exact: true });
const button = (name) => page.getByRole('button', { name, exact: true });
const phone = await open({ ...devices['iPhone 15'], defaultBrowserType: undefined });
const phoneText = (name) => phone.getByText(name, { exact: true });

if (part === 'none') {
  for (const { id } of (await (await page.request.get(`${base}/api/bootstrap`)).json()).projects)
    await page.request.delete(`${base}/api/projects/${id}`);
  await page.reload();
  await phone.reload();
  await text('No project open').first().waitFor();
  await shot(page, 'first-screen');
  await phoneText('No harness is installed').waitFor();
  await phoneText('No projects').waitFor();
  await shot(phone, 'phone');

  const addMenu = button('New project or open folder');
  await addMenu.click();
  await text('Open folder…').click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  const openIt = dialog.getByRole('button', { name: 'Open folder', exact: true });
  await page.waitForTimeout(400);
  assert.equal(await openIt.isDisabled(), true, 'the folder of all projects cannot be opened');
  await shot(page, 'open-folder');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  const refused = await page.request.post(`${base}/api/projects`, {
    data: { mode: 'open', path: '' },
  });
  assert.equal(refused.status(), 400);

  const offers = button('New project');
  assert.ok((await offers.count()) >= 2, 'the Projects Panel and the Chat both offer it');
  await offers.last().click();
  await page.getByRole('dialog').getByRole('textbox').fill('my-first');
  await button('Create project').click();
  await text('No harness is installed').first().waitFor();
  await shot(page, 'project-made');
  await button('Open Harness Settings').click();
  await text('Available to install').first().waitFor();
} else {
  await page.waitForTimeout(500);
  if (part === 'models') {
    await text('Pi has no models yet').waitFor();
    await shot(page, 'no-models');
    await phoneText('Pi has no models yet').waitFor();
    await shot(phone, 'phone');
    await button('Open Provider Settings').click();
    await button('Add provider').first().waitFor();
    await shot(page, 'providers');
  } else {
    const set = (defaultHarness) =>
      page.request.patch(`${base}/api/settings`, { data: { harnesses: { defaultHarness } } });
    await set('claude');
    await page.reload();
    await page.getByPlaceholder('Message Pi…').waitFor();
    await shot(page, 'pi-taken');
    // Picked by hand, the one without a model stays and says what it needs.
    const row = page.locator('[data-container-id="sidebar"]').getByText('demo-project').first();
    await row.hover();
    await button('New session in demo-project').click();
    await page.getByText('Claude Code', { exact: true }).last().click();
    await text('Claude Code has no models yet').waitFor();
    await shot(page, 'claude-picked');
  }
}
await browser.close();
console.log(`first-start ${part}: ok`);
