// The owner's VPS test (2026-12-19): the Usage Panel kept the 5-hour and weekly numbers Sink heard in its first Claude
// reply, while the Claude app on the same account showed both going up. Now the panel's refresh asks the Claude chat
// that is already running when it opens and when its Refresh is pressed (never on a timer), so it shows the plan's use
// made outside Sink too, without a new message.
// Run against a fresh fake Sink started with SINK_FAKE_PLAN_USAGE=47,39 (what Claude Code answers when asked):
// SINK_URL=http://127.0.0.1:3091 node web/test/plan-usage-refresh-browser.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const shared = await import(pathToFileURL(path.join(here, '../../shared/dist/index.js')).href);
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/plan-usage-refresh-shots';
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
  const model = (await (await page.request.get(`${base}/api/harnesses`)).json()).capabilities.claude
    ?.models?.[0]?.id;
  // A Claude chat whose reply says 43% of the 5 hours and 38% of the week.
  await page.request.post(`${base}/api/sessions`, {
    data: { projectId, harnessId: 'claude', text: 'plan limits refresh', model },
  });
  await page.waitForTimeout(2000);
  // Then the Claude app uses more: Claude Code now answers 47% and 39%. The Usage Panel opens next to the Chat.
  const tiled = shared.dropPanelOnTile(boot.layout, 'usage', 'tile-chat', 'right');
  const saved = await page.request.put(`${base}/api/layout`, {
    data: { layout: { ...tiled, activeProjectId: boot.layout.activeProjectId } },
  });
  check('the layout with the Usage Panel saves', saved.ok(), await saved.text());
  await page.waitForTimeout(1500);
  await page.reload();
  await main.waitFor();
  await page
    .getByText('Weekly limit', { exact: true })
    .waitFor({ timeout: 10000 })
    .catch(() => {});
  const body = await page.locator('body').innerText();
  check('the 5-hour bar shows 47%, as the Claude app does', /5-hour limit\s*47%/.test(body), '');
  check('the weekly bar shows 39%, as the Claude app does', /Weekly limit\s*39%/.test(body), '');
  check('not the numbers of the earlier reply', !/5-hour limit\s*43%/.test(body), '');
  const session = (await (await page.request.get(`${base}/api/bootstrap`)).json()).sessions.find(
    (s) => s.projectId === projectId && s.harnessId === 'claude',
  );
  const transcript = session
    ? await (await page.request.get(`${base}/api/sessions/${session.id}`)).json()
    : null;
  check(
    'asking sent no new message',
    transcript?.turns?.length === 1,
    String(transcript?.turns?.length),
  );
  check('no "no chat" note when the chat answered', !/chat is open/.test(body), '');
  const refresh = page.getByRole('button', { name: 'Refresh' });
  check('the Usage Panel has a Refresh button', (await refresh.count()) === 1, '');
  const asked = page.waitForResponse((r) => r.url().endsWith('/api/usage/refresh'));
  await refresh.click();
  check('Refresh asks again', (await asked).ok(), '');
  await page.screenshot({ path: `${shots}/usage.png` });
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
