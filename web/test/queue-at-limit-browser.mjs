// GPT's review of Stop and M3, finding 8: a message queued while Claude Code is refused by its weekly limit stayed
// queued for good (Sink waited at most one day), while the Composer promised to send it when the limit resets. Now the
// promise and the server's wait come from one rule; this checks the Composer's side: the queued message's line names
// the reset day of a weekly limit two days away.
// Run against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/queue-at-limit-browser.mjs
// ("refused" in a message makes the fake Claude Code be refused by the weekly limit after 3 seconds).
import fs from 'node:fs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/queue-at-limit-shots';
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
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

try {
  await page.goto(base);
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
  const boot = await (await page.request.get(`${base}/api/bootstrap`)).json();
  const projectId = boot.projects.find((p) => p.name === 'demo-project')?.id;
  const created = await (
    await page.request.post(`${base}/api/sessions`, {
      data: { projectId, harnessId: 'claude', text: 'refused hello' },
    })
  ).json();
  const sessionId = created.session?.id ?? created.id;
  const queued = await page.request.post(
    `${base}/api/sessions/${encodeURIComponent(sessionId)}/turns`,
    { data: { text: 'send me after the reset', attachments: [], mode: 'queue' } },
  );
  check('a message queues while the turn runs', queued.ok(), await queued.text());
  await page
    .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: 'demo-project' })
    .first()
    .click();
  await page
    .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: 'refused' })
    .first()
    .click();
  const line = page.getByText('sends when the limit resets', { exact: false });
  await line.waitFor({ timeout: 10_000 }).catch(() => {});
  const text = (await line.count()) ? await line.first().innerText() : '';
  check(
    'the queue says it is sent when the weekly limit resets, with the day',
    /^Queued · sends when the limit resets (Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday) /.test(
      text,
    ),
    JSON.stringify(text),
  );
  check(
    'the reply says the weekly limit is reached',
    (await main.innerText()).includes('Weekly limit reached'),
  );
  await page.screenshot({ path: `${shots}/queued-at-limit.png` });
  const session = (await (await page.request.get(`${base}/api/bootstrap`)).json()).sessions?.find(
    (s) => s.id === sessionId,
  );
  check('the message is still queued', session?.queuedMessages?.length === 1, '');

  // GPT's re-check: once the refused turn has ended and nothing works, the Composer still offers Queue (not Send), and
  // the message waits for the reset instead of being refused again at once.
  const second = await (
    await page.request.post(`${base}/api/sessions`, {
      data: { projectId, harnessId: 'claude', text: 'refused again' },
    })
  ).json();
  const secondId = second.session?.id ?? second.id;
  await page
    .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: 'refused again' })
    .first()
    .click();
  await page.getByText('Weekly limit reached').first().waitFor({ timeout: 15_000 });
  const box = page.locator('textarea').last();
  await box.fill('wait for the reset please');
  const queueButton = page.getByRole('button', { name: 'Queue', exact: true });
  check(
    'the Composer offers Queue at the limit while nothing works',
    await queueButton.isVisible(),
  );
  await page.screenshot({ path: `${shots}/queue-button-at-limit.png` });
  await queueButton.click();
  await page.getByText('wait for the reset please').first().waitFor({ timeout: 5_000 });
  const after = (await (await page.request.get(`${base}/api/bootstrap`)).json()).sessions?.find(
    (s) => s.id === secondId,
  );
  check('the message waits in the queue', after?.queuedMessages?.length === 1);
  const { turns } = await (
    await page.request.get(`${base}/api/sessions/${encodeURIComponent(secondId)}`)
  ).json();
  check('no new turn was started', turns?.length === 1, String(turns?.length));

  // A limit that gives no time (owner, 2026-12-27): the queue says when Sink tries again, and it does so by itself.
  const third = await (
    await page.request.post(`${base}/api/sessions`, {
      data: { projectId, harnessId: 'claude', text: 'too many of them' },
    })
  ).json();
  const thirdId = third.session?.id ?? third.id;
  await page
    .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: 'too many of them' })
    .first()
    .click();
  await queueButton.or(page.getByText('Limit reached')).first().waitFor({ timeout: 15_000 });
  await page.waitForTimeout(1500);
  await page.locator('textarea').last().fill('goes by itself');
  await queueButton.click();
  await page
    .getByText(/^Queued · tries again at /)
    .first()
    .waitFor({ timeout: 5_000 })
    .catch(() => {});
  check(
    'the queue says when Sink tries again',
    (await page.getByText(/^Queued · tries again at /).count()) === 1,
  );
  await page.screenshot({ path: `${shots}/tries-again.png` });
  await page
    .getByText('Fake answer to: goes by itself')
    .first()
    .waitFor({ timeout: 80_000 })
    .catch(() => {});
  const sent = (await (await page.request.get(`${base}/api/bootstrap`)).json()).sessions?.find(
    (s) => s.id === thirdId,
  );
  check(
    'the message was sent by itself and answered',
    sent?.queuedMessages?.length === 0 &&
      (await page.getByText('Fake answer to: goes by itself').count()) > 0,
  );
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (err) {
  failed += 1;
  console.log('FAIL crashed', err?.message ?? err);
  await page.screenshot({ path: `${shots}/crash.png` }).catch(() => {});
} finally {
  await browser.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
