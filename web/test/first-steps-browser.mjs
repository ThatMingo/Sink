// Four small things that save a new person a click or a search (docs/WORK/EASE-OF-USE.md, "Ideas, not faults", 4, 7, 9
// and 10): the Add provider card is there while Sink has no provider, Compare capabilities scrolls to its table, the
// model button opens the list itself when the model has no levels, and a folded project on the phone has an arrow.
//   node --import tsx server/test/fake-server.ts /tmp/steps 3091   (fresh folder)
//   SINK_URL=http://127.0.0.1:3091 node web/test/first-steps-browser.mjs
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SINK_SCREENSHOTS ?? '/tmp/first-steps';
await mkdir(shots, { recursive: true });
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);
const open = async (options) => {
  const context = await browser.newContext({ deviceScaleFactor: 2, ...options });
  context.setDefaultTimeout(8000);
  await context.request.post(`${base}/api/auth/login`, {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => assert.fail(error.message));
  return page;
};
const page = await open({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
const api = async (address, method = 'GET', data) => {
  const answer = await page.request.fetch(`${base}/api${address}`, { method, data });
  assert.ok(answer.ok(), `${address}: ${await answer.text()}`);
  return answer.json();
};
const button = (p, name) => p.getByRole('button', { name, exact: true });
const { projects } = await api('/bootstrap');
const chat = async (harnessId, text) =>
  (await api('/sessions', 'POST', { projectId: projects[0].id, harnessId, text })).session;
await chat('pi', 'no levels here');
// Claude Code's own default model is one with levels.
await api('/harnesses/claude/sign-in', 'POST', { action: 'start' });
await api('/harnesses/claude/sign-in', 'POST', { action: 'code', code: 'good-code' });
for (let i = 0; ; i += 1) {
  const { capabilities } = await api('/harnesses');
  if (capabilities.claude?.models?.some((m) => m.effortLevels?.length)) break;
  assert.ok(i < 80, "Claude Code's own models never came");
  await new Promise((resolve) => setTimeout(resolve, 100));
}
await api('/sessions', 'POST', {
  projectId: projects[0].id,
  harnessId: 'claude',
  model: 'sink-signin/default',
  text: 'with steps',
});
await page.goto(base);
await page.locator('[data-sink-main-area]').waitFor();
await page.waitForTimeout(800);

// 9: a model without levels has nothing to show in the first step, so the button opens the list.
const pill = page.locator('.sink-pill[data-kind="picker"]').last();
const list = (p) => p.locator('[data-sink-model-list]');
const slider = (p) => p.getByRole('slider', { name: 'Effort' });
const row = (text) =>
  page.locator('[aria-label="Projects and sessions"] [role=button]', { hasText: text }).last();
if (!(await row('no levels here').isVisible())) await row(projects[0].name).click();
await row('no levels here').click();
await pill.click();
await list(page).waitFor();
assert.equal(await slider(page).count(), 0);
await page.screenshot({ path: `${shots}/model-list.png` });
await pill.click();
await list(page).waitFor({ state: 'detached' });
// With levels it still opens the model and its level first.
await row('with steps').click();
await page.getByPlaceholder('Message Claude Code…').waitFor();
await pill.click();
await slider(page).waitFor();
assert.equal(await list(page).count(), 0);
await page.keyboard.press('Escape');

// 7: the table opens below the edge, and the window goes there.
await button(page, 'Settings').first().click();
await button(page, 'Harnesses').first().click();
const compare = button(page, 'Compare capabilities');
await compare.scrollIntoViewIfNeeded();
await compare.click();
const table = page.locator('#setting-capabilities table');
await table.waitFor();
await page.waitForFunction(() => {
  const part = document.querySelector('#setting-capabilities');
  const box = part.closest('.sink-soft-edges').getBoundingClientRect();
  const { top, bottom } = part.getBoundingClientRect();
  // All of it shows, or it starts at the top, clear of the soft edge (20).
  return bottom <= box.bottom + 1 || top <= box.top + 21;
});
await page.waitForTimeout(400);
await page.screenshot({ path: `${shots}/compare.png` });

// 10: the arrow points right on a folded project and down on an open one.
const phone = await open({
  ...devices['iPhone 15'],
  defaultBrowserType: undefined,
  colorScheme: 'dark',
});
await phone.goto(base);
const project = phone.locator('.sink-phone-tree-button[aria-expanded]').first();
await project.waitFor();
const arrow = () => project.locator('svg').first().innerHTML();
const shown = { [await project.getAttribute('aria-expanded')]: await arrow() };
await phone.screenshot({
  path: `${shots}/phone-${await project.getAttribute('aria-expanded')}.png`,
});
await project.click();
shown[await project.getAttribute('aria-expanded')] = await arrow();
await phone.screenshot({
  path: `${shots}/phone-${await project.getAttribute('aria-expanded')}.png`,
});
assert.deepEqual(Object.keys(shown).sort(), ['false', 'true']);
assert.notEqual(shown.true, shown.false, 'the arrow turns');
// On the phone the list fills the picker, and its arrow goes straight back when there is no first step.
if ((await project.getAttribute('aria-expanded')) === 'false') await project.click();
await phone.locator('.sink-phone-tree-session', { hasText: 'no levels here' }).click();
await button(phone, 'Model and effort').click();
await list(phone).waitFor();
await phone.screenshot({ path: `${shots}/phone-models.png` });
await button(phone, 'Back to message box').click();
await list(phone).waitFor({ state: 'detached' });
assert.equal(await phone.locator('[data-phone-dock="model"]').count(), 0);
// With levels it goes back to the model and its level.
await phone.goto(base);
const withLevels = phone.locator('.sink-phone-tree-session', { hasText: 'with steps' });
await project.waitFor();
if ((await project.getAttribute('aria-expanded')) === 'false') await project.click();
await withLevels.click();
await button(phone, 'Model and effort').click();
await slider(phone).waitFor();
await phone.locator('[data-phone-dock="model"] [data-kind="dropdown"]').click();
await list(phone).waitFor();
await button(phone, 'Back to model and effort').click();
await list(phone).waitFor({ state: 'detached' });
await slider(phone).waitFor();

// 4: no provider, so the card to add one is there.
const card = page.locator('[data-sink-provider-new]');
const removeAll = async () => {
  for (const { id } of (await api('/providers')).providers) await api(`/providers/${id}`, 'DELETE');
};
await button(page, 'Providers').first().click();
await page.locator('[data-sink-provider]').first().waitFor();
assert.equal(await card.count(), 0, 'with a provider the card waits for the +');
await removeAll();
await card.waitFor();
await page.screenshot({ path: `${shots}/add-provider.png` });
await button(card, 'Cancel').click();
await page.getByText('No providers yet. Add one with +.').waitFor();
await button(page, 'Add provider').first().click();
await card.waitFor();
// A provider that arrives from another window doesn't take away what was typed.
const key = card.getByLabel('Key', { exact: true });
await key.fill('typed-before');
await api('/providers', 'POST', {
  name: 'Other window',
  type: 'own',
  formats: ['openai'],
  address: 'http://127.0.0.1:9/v1',
});
await page.locator('[data-sink-provider="Other window"]').waitFor();
assert.equal(await key.inputValue(), 'typed-before');
await removeAll();
// Settings opened anew shows it again, without a click.
await page.reload();
await button(page, 'Settings').first().click();
await button(page, 'Providers').first().click();
await card.waitFor();

await browser.close();
console.log('first-steps: ok');
