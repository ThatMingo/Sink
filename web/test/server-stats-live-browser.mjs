// Server Stats with live numbers from standard addresses (LOCAL-MODELS.md; going public, step 12): an Activity row the
// user makes goes round the server's states (with a progress bar and values), a Graph row keeps moving, Prometheus
// fields with labels are listed by name, a server that refuses the key or whose numbers address gives no numbers says
// so in plain words, the Activity row is a normal row (edit its states, reorder, hide, saved after reload), and repeat
// cycles go round every state.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/server-stats-live-browser.mjs
// Starts the stand-in own servers (server/test/fake-model-servers.mjs) on 127.0.0.1:${FAKE_MODEL_PORT:-3097}.
// Screenshots go to ${SHOTS:-/tmp/stats-live}.
import fs from 'node:fs';
import { JSON_STATES, startFakeModelServers } from '../../server/test/fake-model-servers.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS ?? '/tmp/stats-live';
fs.mkdirSync(shots, { recursive: true });
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  } else if (process.env.VERBOSE) console.log(`ok   ${name}`);
};

const phaseMs = 1500;
const fake = await startFakeModelServers({
  port: Number(process.env.FAKE_MODEL_PORT ?? 3097),
  phaseMs,
});
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
const panel = () => page.locator('[data-section-id="sec-tile-server-stats"]').first();
const json = async (r) => (await r).json();
const providers = async () => (await json(page.request.get(base + '/api/providers'))).providers;
const add = async (data) =>
  (await json(page.request.post(base + '/api/providers', { data: { formats: [], ...data } })))
    .provider;
const pick = async (name) => {
  await panel().getByLabel('Server', { exact: true }).click();
  await page.getByRole('listbox', { name: 'Server' }).getByText(name, { exact: true }).click();
  await page.waitForTimeout(2000);
};
const openStatsSettings = async () => {
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Server Stats', exact: true }).first().click();
};
const shotPanel = (name) =>
  panel()
    .screenshot({ path: `${shots}/${name}.png` })
    .catch(() => {});

const activityRow = {
  id: 'activity',
  name: 'Activity',
  value: { field: 'state' },
  extras: [],
  format: 'text',
  style: 'activity',
  scale: {},
  activity: {
    states: [
      { text: 'idle', label: 'Idle', color: 'text-3', icon: 'dot', extras: [] },
      {
        text: 'loading',
        label: 'Loading',
        color: 'warning',
        icon: 'spin',
        progress: { field: 'progress', maxField: 'progress_total' },
        extras: [],
      },
      {
        text: 'generating',
        label: 'Generating',
        color: 'connected',
        icon: 'pulse',
        extras: [{ field: 'queue', format: 'num', suffix: ' waiting' }],
      },
    ],
  },
};
const graphRow = {
  id: 'gpu',
  name: 'GPU',
  value: { field: 'gpu.busy_percent' },
  extras: [],
  format: 'percent',
  style: 'graph',
  scale: { max: 100 },
};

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
  for (const p of await providers())
    if (p.name !== 'LiteLLM') await page.request.delete(`${base}/api/providers/${p.id}`);
  await page.request.patch(base + '/api/settings', {
    data: { modules: { enabled: { 'server-stats': true } } },
  });
  await page.request.post(base + '/api/layout/reset', { data: {} });
  const layout = (await json(page.request.get(base + '/api/bootstrap'))).layout;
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
    weights: [0.62, 0.38],
    children: [tile('chat'), tile('server-stats')],
  };
  await page.request.put(base + '/api/layout', {
    data: { layout: { ...layout, activeSessionId: null } },
  });

  const data = await add({
    name: 'Data',
    type: 'own',
    address: fake.url + '/json',
    stats: { numbersAddress: fake.url + '/json/stats' },
  });
  const prom = await add({
    name: 'Prom',
    type: 'own',
    address: fake.url + '/prom',
    key: 'prom-key',
    stats: {},
  });
  await add({ name: 'Locked', type: 'own', address: fake.url + '/prom', stats: {} });
  await add({
    name: 'Ollama',
    type: 'own',
    address: fake.url + '/ollama',
    stats: { numbersAddress: fake.url + '/words/metrics' },
  });
  await page.request.patch(base + '/api/settings', {
    data: { serverStats: { rows: { [data.id]: [activityRow, graphRow] } } },
  });
  await page.reload();
  await main.waitFor();

  // ---------------------------------------------------------------- The Activity row goes round the states
  await panel()
    .locator('[data-sink-activity]')
    .first()
    .waitFor({ timeout: 15000 })
    .catch(() => {});
  check('Auto shows Data', (await panel().innerText()).includes('Auto · Data'));
  const seen = Object.fromEntries(JSON_STATES.map((s) => [s, 0]));
  let last = null;
  let progressSeen = false;
  let waitingSeen = false;
  const graphPaths = new Set();
  const until = Date.now() + phaseMs * JSON_STATES.length * 2 + 4000;
  while (Date.now() < until) {
    const a = panel().locator('[data-sink-activity]').first();
    const state = await a.getAttribute('data-sink-activity').catch(() => null);
    if (state && state !== last) {
      seen[state] = (seen[state] ?? 0) + 1;
      last = state;
      if (state === 'loading') {
        await shotPanel('activity-loading');
      }
    }
    if (state === 'loading' && (await a.locator('[data-sink-activity-progress]').count()) === 1)
      progressSeen = true;
    if (state === 'generating' && /\d+ waiting/.test(await a.innerText().catch(() => '')))
      waitingSeen = true;
    const d = await panel()
      .locator('[data-sink-stats-row="gpu"] svg polyline')
      .first()
      .getAttribute('points')
      .catch(() => null);
    if (d) graphPaths.add(d);
    await page.waitForTimeout(250);
  }
  check(
    'repeat cycles: every state seen at least twice',
    JSON_STATES.every((s) => seen[s] >= 2),
    JSON.stringify(seen),
  );
  check('Loading shows a progress bar from the two fields', progressSeen);
  check('Generating shows its value ("N waiting")', waitingSeen);
  check('the Graph row keeps moving', graphPaths.size >= 3, String(graphPaths.size));
  await shotPanel('activity');

  // ---------------------------------------------------------------- Plain words for what goes wrong
  await panel().getByLabel('Server', { exact: true }).click();
  const list = page.getByRole('listbox', { name: 'Server' });
  await list.waitFor();
  await page.waitForTimeout(2500);
  const listText = await list.innerText();
  check(
    'the picker says a server needs a key',
    /Locked[\s\S]*Key needed/.test(listText),
    JSON.stringify(listText),
  );
  await page.keyboard.press('Escape');
  await pick('Locked');
  let text = await panel().innerText();
  check(
    'a server that needs a key says so, and where to add it',
    text.includes('No numbers from Locked') &&
      text.includes('Locked needs a key') &&
      text.includes('Settings → Providers'),
    JSON.stringify(text.slice(0, 300)),
  );
  await shotPanel('key-refused');
  await pick('Ollama');
  text = await panel().innerText();
  const notice = await panel()
    .locator('[data-sink-stats-notice]')
    .innerText()
    .catch(() => '');
  check(
    'a numbers address that gives none is a plain note; the loaded models still show',
    notice.includes('/words/metrics') && !text.includes("isn't running"),
    JSON.stringify(notice),
  );
  await shotPanel('notice');

  // ---------------------------------------------------------------- Prometheus fields by name
  await pick('Prom');
  await openStatsSettings();
  const tabs = page.getByRole('tablist', { name: 'Server' });
  await tabs.getByText('Prom', { exact: true }).click();
  const preview = page.locator('[data-sink-stats-preview]');
  const editor = page.locator('[data-sink-row-editor]');
  await page.waitForTimeout(1500);
  await preview.getByRole('button', { name: 'Add row' }).click();
  await editor.getByRole('button', { name: 'Fields' }).first().click();
  const fieldsList = page.getByRole('listbox', { name: 'Fields for Value field' });
  const fieldsText = await fieldsList.innerText().catch(() => '');
  check(
    'Prometheus fields: a labelled number by its labels, and the family total',
    fieldsText.includes('requests_running{model="qwen3-8b"}') &&
      /requests_running\s/.test(fieldsText),
    JSON.stringify(fieldsText.slice(0, 400)),
  );
  check(
    'Prometheus fields: histogram buckets are left out',
    !fieldsText.includes('request_seconds_bucket') && fieldsText.includes('request_seconds_sum'),
  );
  await fieldsList.getByText('requests_running', { exact: true }).click();
  await editor.getByLabel('Name', { exact: true }).fill('Running');
  await page.waitForTimeout(800);
  check(
    'a Prometheus row shows its value in the preview',
    /Running\s*\d/.test(await preview.innerText()),
    JSON.stringify((await preview.innerText()).slice(-80)),
  );
  await page.screenshot({ path: `${shots}/settings-prometheus.png` });

  // ---------------------------------------------------------------- The Activity row is a normal row
  await tabs.getByText('Data', { exact: true }).click();
  await page.waitForTimeout(1500);
  check(
    'Settings preview: the Activity row live',
    (await preview.locator('[data-sink-activity]').count()) === 1,
  );
  await preview.locator('[data-sink-stats-row="activity"]').click();
  check(
    'Settings: Style shows Activity chosen',
    (await editor.locator('[data-sink-style-choice="activity"]').getAttribute('aria-pressed')) ===
      'true',
  );
  check(
    'Settings: each state can be edited',
    (await editor.locator('[data-sink-activity-state]').count()) === 3,
  );
  const gen = editor.locator('[data-sink-activity-state="generating"]');
  await gen.getByLabel('State 3 words', { exact: true }).fill('Writing');
  await page.waitForTimeout(300);
  // A fourth state, added by hand.
  await editor.getByRole('button', { name: 'Add state' }).click();
  await editor.getByLabel('State 4 text', { exact: true }).fill('sleeping');
  await editor.getByLabel('State 4 words', { exact: true }).fill('Asleep');
  await page.waitForTimeout(400);
  await preview
    .locator('[data-sink-activity="generating"]')
    .waitFor({ timeout: phaseMs * 4 })
    .catch(() => {});
  check(
    'Settings: a changed state shows in the preview at once',
    (
      await preview
        .locator('[data-sink-activity="generating"]')
        .innerText()
        .catch(() => '')
    ).includes('Writing'),
  );
  await page.screenshot({ path: `${shots}/settings-activity-editor.png` });
  await preview
    .locator('[data-sink-stats-row="gpu"]')
    .dragTo(preview.locator('[data-sink-stats-row="activity"]'));
  await page.waitForTimeout(600);
  const order = await preview
    .locator('[data-sink-stats-row]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-sink-stats-row')));
  check(
    'Settings: the Activity row reorders like any row',
    order[0] === 'gpu',
    JSON.stringify(order),
  );
  await page.waitForTimeout(600);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await page.reload();
  await main.waitFor();
  await pick('Data');
  const saved = (await json(page.request.get(base + '/api/settings'))).serverStats.rows[data.id];
  const states = saved?.find((r) => r.id === 'activity')?.activity?.states ?? [];
  check(
    'after reload: the changed and added states are kept',
    states.some((s) => s.label === 'Writing') && states.some((s) => s.text === 'sleeping'),
    JSON.stringify(states.map((s) => s.label)),
  );
  const firstRow = await panel()
    .locator('[data-sink-stats-row]')
    .first()
    .getAttribute('data-sink-stats-row');
  check('after reload: the order is kept', firstRow === 'gpu', firstRow);
  check(
    'the other servers’ rows are their own',
    ((await json(page.request.get(base + '/api/settings'))).serverStats.rows[prom.id] ?? []).some(
      (r) => r.name === 'Running',
    ),
  );
  // Hide and show it again.
  await openStatsSettings();
  await tabs.getByText('Data', { exact: true }).click();
  await page.waitForTimeout(800);
  await preview.locator('[data-sink-stats-row="activity"]').click();
  await editor.getByRole('button', { name: 'Hide row' }).click();
  await page.waitForTimeout(300);
  check(
    'Settings: the Activity row hides like any row',
    (await preview.locator('[data-sink-stats-row="activity"]').count()) === 0,
  );
  await page.locator('[data-sink-hidden-rows]').getByRole('button', { name: 'Activity' }).click();
  await page.waitForTimeout(300);
  check(
    'Settings: and shows again',
    (await preview.locator('[data-sink-stats-row="activity"]').count()) === 1,
  );
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (err) {
  failed += 1;
  console.log('FAIL crashed', err?.stack ?? err);
  await page.screenshot({ path: `${shots}/crash.png` }).catch(() => {});
} finally {
  const left = await page.request
    .get(base + '/api/providers')
    .then((r) => r.json())
    .catch(() => ({ providers: [] }));
  for (const p of left.providers ?? [])
    if (p.name !== 'LiteLLM')
      await page.request.delete(`${base}/api/providers/${p.id}`).catch(() => {});
  await page.request
    .patch(base + '/api/settings', { data: { modules: { enabled: { 'server-stats': false } } } })
    .catch(() => {});
  await page.request.post(base + '/api/layout/reset', { data: {} }).catch(() => {});
  await browser.close();
  await fake.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
