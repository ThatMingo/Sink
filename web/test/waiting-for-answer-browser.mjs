// While Sink waits for the owner's answer, nothing turns (PROJECTS-SESSIONS.md "Session signs"; the stranger's look, 7):
// the approval sign says it alone, and the reply's line says "Waiting for your answer". After the answer it goes on.
//   node --import tsx server/test/fake-server.ts /tmp/wa 3091   (fresh folder)
//   SINK_URL=http://127.0.0.1:3091 node web/test/waiting-for-answer-browser.mjs
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SINK_SCREENSHOTS ?? '/tmp/waiting-for-answer';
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
const turning = (page) => page.locator('.sink-spin:visible').count();

const page = await open({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
const box = page.getByRole('textbox', { name: /Message/ }).first();
await box.fill('please approve this');
await box.press('Enter');
await page.getByText('Waiting for your answer').first().waitFor();
await page.locator('.sink-approval-card').first().waitFor();
await page.waitForTimeout(500);
await page.screenshot({ path: `${shots}/waiting.png` });
assert.equal(await turning(page), 0, 'nothing turns');

const phone = await open({ ...devices['iPhone 15'], defaultBrowserType: undefined });
await phone
  .getByText(/^Waiting for you/)
  .first()
  .waitFor();
await phone.screenshot({ path: `${shots}/phone.png` });
assert.equal(await turning(phone), 0, 'nothing turns on the phone');

await page
  .locator('.sink-approval-card')
  .getByRole('button', { name: /^(Allow|Approve)/ })
  .first()
  .click();
await page.getByText('Waiting for your answer').first().waitFor({ state: 'detached' });
await browser.close();
console.log('waiting-for-answer: ok');
