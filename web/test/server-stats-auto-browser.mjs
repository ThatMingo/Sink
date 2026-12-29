// Server Stats' Auto (owner, 2026-12-28): a working server wins over one that only answers, and two servers that work in
// turns never make the Panel jump. The 5 quiet minutes are checked in shared/test/auto-server.test.ts.
// Needs a fresh fake server: SINK_URL (default http://127.0.0.1:3091), FAKE_MODEL_PORT (default 3097), CHROME_PATH.
import { startFakeModelServers } from '../../server/test/fake-model-servers.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
let checks = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  checks += 1;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${detail}`}`);
};
const fake = await startFakeModelServers({ port: Number(process.env.FAKE_MODEL_PORT ?? 3097) });
const omlx = (running, models = 1) =>
  fetch(`${fake.url}/__fake/omlx?running=${running}&models=${models}`);
const basalt = (running, up = 1) => fetch(`${fake.url}/__fake/basalt?running=${running}&up=${up}`);
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(base);
  await page.locator('#sink-login-username').fill('admin');
  await page.locator('input[type=password]').fill('test-pass-secret-123');
  await page.locator('button[type=submit]').click();
  await page.locator('#sink-login-username').waitFor({ state: 'detached' });
  // oMLX comes first in the list, as on the owner's Sink.
  for (const [name, path] of [
    ['Mac', '/omlx'],
    ['Card', '/basalt'],
  ])
    await page.request.post(base + '/api/providers', {
      data: { name, type: 'own', formats: [], address: fake.url + path, stats: {} },
    });
  await page.request.patch(base + '/api/settings', {
    data: { modules: { enabled: { 'server-stats': true } }, serverStats: { rows: {} } },
  });
  await page.request.post(base + '/api/layout/reset', { data: {} });
  const { layout } = await (await page.request.get(base + '/api/bootstrap')).json();
  const tile = (id) => ({
    kind: 'tile',
    id: 'tile-' + id,
    visible: true,
    section: { id: 'sec-tile-' + id, items: [id], activeItemId: id, weight: 1 },
  });
  layout.mainTiles = {
    kind: 'split',
    id: 'split-main-row',
    direction: 'row',
    weights: [0.5, 0.5],
    children: [tile('chat'), tile('server-stats')],
  };
  await page.request.put(base + '/api/layout', {
    data: { layout: { ...layout, activeSessionId: null } },
  });

  const picker = page
    .locator('[data-section-id="sec-tile-server-stats"]')
    .first()
    .getByLabel('Server', { exact: true });
  const shows = async (name, ms = 15000) => {
    await picker
      .filter({ hasText: `Auto · ${name}` })
      .waitFor({ timeout: ms })
      .catch(() => {});
    const text = await picker.innerText().catch(() => '');
    return [text.includes(`Auto · ${name}`), text];
  };
  /** What Auto showed, looked at 4 times a second. */
  const watch = async (ms) => {
    const names = new Set();
    for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(250))
      names.add((await picker.innerText()).trim());
    return [...names];
  };

  await omlx(0, 0);
  await basalt(1);
  await page.reload();
  check('the working server wins over one with no model loaded', ...(await shows('Card')));
  await picker.click();
  const list = await page.getByRole('listbox', { name: 'Server' }).innerText();
  check('the picker says which one Auto shows', list.includes('Showing Card'), list);
  await page.screenshot({ path: '/tmp/server-stats-auto.png' });
  await page.keyboard.press('Escape');

  const turns = watch(48_000);
  for (let i = 0; i < 4; i += 1) {
    await Promise.all([omlx(1), basalt(0)]);
    await page.waitForTimeout(6000);
    await Promise.all([omlx(0), basalt(1)]);
    await page.waitForTimeout(6000);
  }
  let seen = await turns;
  check('two servers that take turns: it never jumps', seen.length === 1, seen.join(' | '));

  await Promise.all([omlx(1), basalt(1)]);
  seen = await watch(12_000);
  check('two servers that work at once: it never jumps', seen.length === 1, seen.join(' | '));

  await basalt(1, 0);
  check('it moves on when its server stops', ...(await shows('Mac', 40_000)));
  await basalt(0);
  seen = await watch(12_000);
  check('and stays there when the other one is back', seen.length === 1, seen.join(' | '));

  await Promise.all([omlx(0, 0), basalt(0)]);
  check(
    'nobody works: one with a model loaded wins over one without',
    ...(await shows('Card', 40_000)),
  );
  // In a low window its rows scroll with soft edges (soft-edges.css).
  await page.setViewportSize({ width: 1280, height: 300 });
  await page.waitForTimeout(500);
  const rows = page.locator('[data-section-id="sec-tile-server-stats"] .sink-soft-edges').first();
  const edges = () =>
    rows.evaluate((el) => {
      const c = getComputedStyle(el);
      return {
        room: el.scrollHeight - el.clientHeight,
        top: c.getPropertyValue('--soft-edge-top'),
        bottom: c.getPropertyValue('--soft-edge-bottom'),
      };
    });
  await rows.evaluate((el) => (el.scrollTop = 30));
  await page.waitForTimeout(500);
  const low = await edges();
  check(
    'low: both edges fade',
    low.room > 50 && low.top === '20px' && low.bottom === '20px',
    JSON.stringify(low),
  );
  await page.screenshot({ path: `${process.env.SHOTS_DIR ?? '/tmp'}/server-stats-soft-edges.png` });
  await Promise.all([omlx(1), basalt(0, 0)]);
  check('low: Auto still moves on when its server stops', ...(await shows('Mac', 40_000)));
  check('no page errors', errors.length === 0, errors.join('\n'));
} finally {
  await browser.close();
  await fake.close();
}
console.log(`${checks - failed}/${checks} checks passed`);
process.exit(failed ? 1 : 0);
