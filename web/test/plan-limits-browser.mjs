// The owner's M3 test (2026-12-19): a weekly "close to the limit" note from Claude Code showed as a red
// "Limit reached · resets at 03:00 PM", and the Usage Panel never showed the plan's limits. Now the reply says it is a
// warning, with the limit, how much is used and the reset day, and the Usage Panel shows the 5-hour and weekly bars.
// Run against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/plan-limits-browser.mjs
// ("limits" in a message makes the fake report limits with the real connector's reader).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const shared = await import(pathToFileURL(path.join(here, '../../shared/dist/index.js')).href);
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/plan-limits-shots';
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
  const boot = await (await page.request.get(`${base}/api/bootstrap`)).json();
  const projectId = boot.projects.find((p) => p.name === 'demo-project')?.id;
  // The Usage Panel shows a card for a sign-in only (owner, 2026-12-20). The fake takes this code.
  for (const data of [{ action: 'start' }, { action: 'code', code: 'good-code' }])
    await page.request.post(`${base}/api/harnesses/claude/sign-in`, { data });
  // The plan's own numbers come from a chat on the sign-in, never from one on a provider's model.
  const ownModel = async () =>
    (
      await (await page.request.get(`${base}/api/harnesses`)).json()
    ).capabilities.claude.models.find((m) => m.id.startsWith('sink-signin/'))?.id;
  let model;
  for (let i = 0; i < 40 && !model; i += 1) {
    model = await ownModel();
    if (!model) await page.waitForTimeout(250);
  }
  check('a model of the sign-in is offered', Boolean(model));
  await page.request.post(`${base}/api/sessions`, {
    data: { projectId, harnessId: 'claude', text: 'plan limits hello', model },
  });
  // The Usage Panel next to the Chat, placed the way Edit Layout places it.
  const tiled = shared.dropPanelOnTile(boot.layout, 'usage', 'tile-chat', 'right');
  const saved = await page.request.put(`${base}/api/layout`, {
    data: { layout: { ...tiled, activeProjectId: boot.layout.activeProjectId } },
  });
  check('the layout with the Usage Panel saves', saved.ok(), await saved.text());
  await page.waitForTimeout(1500);
  await page.reload();
  await main.waitFor();
  await page
    .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: 'demo-project' })
    .first()
    .click();
  await page
    .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: 'plan limits' })
    .first()
    .click();
  const line = page.getByText('Close to your weekly limit', { exact: false });
  await line.waitFor({ timeout: 8000 }).catch(() => {});
  const text = (await line.count()) ? await line.first().innerText() : '';
  check(
    'the reply says it is a weekly warning, how much is used, and the reset day',
    /^Close to your weekly limit · 38% used · resets (Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday) /.test(
      text,
    ),
    JSON.stringify(text),
  );
  check(
    'no "Limit reached" in the Chat',
    !(await page.locator('[data-sink-main-area]').innerText()).includes('Limit reached'),
  );
  const color = (await line.count())
    ? await line.first().evaluate((el) => getComputedStyle(el.parentElement).color)
    : '';
  const warning = await page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--warning)';
    document.body.appendChild(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  });
  check('the warning is amber, not red', color === warning, `${color} vs ${warning}`);
  await page.screenshot({ path: `${shots}/1-chat-and-usage.png` });

  // The panel asks again every 30 seconds; a reload shows what was reported during the turn at once.
  await page.waitForTimeout(3000);
  await page.reload();
  await main.waitFor();
  const usage = page.getByText('Weekly limit', { exact: true });
  await usage.waitFor({ timeout: 8000 }).catch(() => {});
  const body = await page.locator('body').innerText();
  check('the Usage Panel shows the 5-hour limit at 43%', /5-hour limit\s*43%/.test(body), '');
  check('the Usage Panel shows the weekly limit at 38%', /Weekly limit\s*38%/.test(body), '');
  check('the 5-hour limit resets today', /Resets at /.test(body), '');
  await page.screenshot({ path: `${shots}/2-usage.png` });
  check('no page errors', errors.length === 0, errors.join(' | '));
  await page.request.post(`${base}/api/layout/reset`, { data: {} }).catch(() => {});
} catch (err) {
  failed += 1;
  console.log('FAIL crashed', err?.message ?? err);
  await page.screenshot({ path: `${shots}/crash.png` }).catch(() => {});
} finally {
  await browser.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
