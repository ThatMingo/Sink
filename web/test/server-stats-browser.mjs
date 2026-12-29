// Server Stats (LOCAL-MODELS.md "Server Stats" and "Rows"; going public, step 12): Server Stats On/Off per own server in
// Settings → Providers; the Panel shows one server at a time with Auto and a server picker; numbers come only from
// standard addresses (Prometheus /metrics, Ollama's /api/ps, or a JSON address the user types); every server has its
// own rows, edited in Settings → Server Stats next to a live preview. While the Module is Off, Server Stats sends no
// requests.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/server-stats-browser.mjs
// Starts the stand-in own servers (server/test/fake-model-servers.mjs) on 127.0.0.1:${FAKE_MODEL_PORT:-3097}.
import { startFakeModelServers } from '../../server/test/fake-model-servers.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const modelPort = Number(process.env.FAKE_MODEL_PORT ?? 3097);
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};

const fake = await startFakeModelServers({ port: modelPort });
const modelBase = fake.url;

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const panel = () => page.locator('[data-section-id="sec-tile-server-stats"]').first();
const rowIds = (scope) =>
  scope
    .locator('[data-sink-stats-row]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-sink-stats-row')));
const json = async (r) => (await r).json();
const providers = async () => (await json(page.request.get(base + '/api/providers'))).providers;
const add = async (data) =>
  (await json(page.request.post(base + '/api/providers', { data: { formats: [], ...data } })))
    .provider;
const openSettings = async (section) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: section, exact: true }).first().click();
};
const closeSettings = async () => {
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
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
    data: { modules: { enabled: { 'server-stats': true } }, serverStats: { rows: {} } },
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
    weights: [0.5, 0.5],
    children: [tile('chat'), tile('server-stats')],
  };
  await page.request.put(base + '/api/layout', {
    data: { layout: { ...layout, activeSessionId: null } },
  });
  await page.reload();
  await main.waitFor();
  await page.waitForTimeout(800);

  // No server has Server Stats on yet.
  check(
    'with no server the Panel says where to turn Server Stats on',
    (await panel().innerText()).includes('Settings → Providers'),
  );

  const lonely = await add({ name: 'Lonely', type: 'own', address: modelBase + '/prom' });
  await openSettings('Server Stats');
  const allOff = page.locator('[data-sink-stats-off]');
  await allOff
    .getByText('Lonely')
    .waitFor({ timeout: 5000 })
    .catch(() => {});
  check(
    'with every server off, Settings → Server Stats names them and opens Providers',
    (await allOff.innerText()).includes('off for all your servers') &&
      (await allOff.innerText()).includes('Lonely') &&
      (await allOff.getByRole('button', { name: 'Open Providers' }).isVisible()),
    await allOff.innerText(),
  );
  await page.screenshot({ path: '/tmp/server-stats-all-off.png' });
  await closeSettings();
  await page.request.delete(`${base}/api/providers/${lonely.id}`);

  // Own servers: one that is off comes first; Auto shows the first running one. A server with Server Stats Off and
  // a cloud provider never show.
  await add({ name: 'Off', type: 'own', address: 'http://127.0.0.1:9', stats: {} });
  const prom = await add({
    name: 'Prom',
    type: 'own',
    address: modelBase + '/prom',
    key: 'prom-key',
    stats: { dashboardAddress: modelBase + '/dash' },
  });
  const ollama = await add({ name: 'Ollama', type: 'own', address: modelBase + '/ollama/v1' });
  await add({
    name: 'Data',
    type: 'own',
    address: modelBase + '/json',
    stats: { numbersAddress: modelBase + '/json/stats' },
  });
  await add({ name: 'Words', type: 'own', address: modelBase + '/words', stats: {} });

  // Settings → Providers: Server Stats On for Ollama, with its two address fields.
  await openSettings('Providers');
  const card = page.locator('[data-sink-provider="Ollama"]');
  await card.getByRole('button', { name: 'Expand Ollama' }).click();
  await page.waitForTimeout(300);
  const toggle = card.getByRole('switch', { name: 'Server Stats' });
  check('an own server has Server Stats, Off at first', !(await toggle.isChecked()));
  check(
    'the Numbers field shows only while Server Stats is On',
    (await card.getByLabel('Numbers address (optional)').count()) === 0,
  );
  await toggle.click();
  await page.waitForTimeout(800);
  check('Server Stats turns On', await toggle.isChecked());
  check(
    'the Numbers field shows the standard address it asks when left empty',
    (await card.getByLabel('Numbers address (optional)').getAttribute('placeholder')) ===
      modelBase + '/ollama/metrics',
  );
  check(
    'Server Stats On is saved with the provider',
    (await providers()).find((p) => p.id === ollama.id)?.stats !== undefined,
  );
  await closeSettings();

  // Rows belong to a server: give Prom two rows, Ollama one.
  const row = (id, name, field, more = {}) => ({
    id,
    name,
    value: { field },
    extras: [],
    format: 'num',
    style: 'number',
    scale: {},
    ...more,
  });
  await page.request.patch(base + '/api/settings', {
    data: {
      serverStats: {
        rows: {
          [prom.id]: [
            row('waiting', 'Waiting', 'requests_waiting'),
            row('memory', 'Memory', 'memory_used_bytes', {
              format: 'gb',
              style: 'bar',
              scale: { maxField: 'memory_total_bytes' },
            }),
            row('missing', 'Missing', 'no_such_field'),
          ],
          [ollama.id]: [row('loaded', 'Loaded', 'ps.models.0.name', { format: 'text' })],
        },
      },
    },
  });
  await page.waitForTimeout(400);
  await panel()
    .getByText('Auto · Prom')
    .waitFor({ timeout: 15000 })
    .catch(() => {});
  let text = await panel().innerText();
  check(
    'Auto shows the first running server',
    text.includes('Auto · Prom'),
    JSON.stringify(text.slice(0, 120)),
  );
  check(
    'the rows are the shown server’s own',
    text.includes('Waiting') && !text.includes('Loaded'),
  );
  check(
    'a Prometheus number shows (key sent to the server’s own address)',
    /Memory[\s\S]*GB/.test(text),
    JSON.stringify(text.slice(0, 300)),
  );
  check('a number the server does not report is not available', text.includes('not available'));
  check(
    'Open dashboard shows for a server with a dashboard',
    await panel().getByRole('button', { name: 'Open dashboard' }).isVisible(),
  );
  check(
    'it is only an icon, with its words as the tooltip',
    await panel()
      .getByRole('button', { name: 'Open dashboard' })
      .evaluate((b) => b.title === 'Open dashboard' && b.innerText.trim() === ''),
  );
  check(
    'the key went only with Prom’s own requests',
    fake.log
      .filter((r) => r.auth === 'Bearer prom-key')
      .every((r) => r.path === '/prom' || r.path.startsWith('/prom/')) &&
      fake.log.some((r) => r.path === '/prom/metrics' && r.auth === 'Bearer prom-key'),
    JSON.stringify(
      fake.log.filter(
        (r) => r.auth === 'Bearer prom-key' && !(r.path === '/prom' || r.path.startsWith('/prom/')),
      ),
    ),
  );
  await page.screenshot({ path: '/tmp/server-stats-panel.png' });

  // The server picker lists Auto and every server with Server Stats on, with its state.
  await panel().getByLabel('Server', { exact: true }).click();
  const list = page.getByRole('listbox', { name: 'Server' });
  await list.waitFor();
  await page.waitForTimeout(1500);
  const listText = await list.innerText();
  check(
    'the picker lists Auto and each server, with its state',
    listText.includes('Auto') &&
      /Off[\s\S]*Not running/.test(listText) &&
      /Prom[\s\S]*Running/.test(listText) &&
      /Ollama[\s\S]*Running/.test(listText) &&
      /Data[\s\S]*Running/.test(listText) &&
      /Words[\s\S]*No numbers/.test(listText),
    JSON.stringify(listText),
  );
  await list.getByText('Ollama', { exact: true }).click();
  await page.waitForTimeout(2500);
  text = await panel().innerText();
  check(
    "Ollama's loaded model shows from /api/ps",
    /Loaded\s*qwen3:8b/.test(text),
    JSON.stringify(text.slice(0, 200)),
  );
  check(
    'a server with no /metrics but /api/ps shows no warning',
    (await panel().locator('[data-sink-stats-notice]').count()) === 0,
  );
  fake.setOllamaLoaded(false);
  await page.waitForTimeout(2500);
  check('an unloaded model leaves the row', !(await panel().innerText()).includes('qwen3:8b'));
  fake.setOllamaLoaded(true);
  await panel().getByLabel('Server', { exact: true }).click();
  await list.getByText('Words', { exact: true }).click();
  await page.waitForTimeout(2500);
  text = await panel().innerText();
  check(
    'a server that gives no numbers says so in plain words',
    text.includes('No numbers from Words') && text.includes('/words/metrics'),
    JSON.stringify(text.slice(0, 300)),
  );
  await panel().getByLabel('Server', { exact: true }).click();
  await list.getByText('Off', { exact: true }).click();
  await page.waitForTimeout(2000);
  check(
    'a chosen server that is off says so, with no error',
    (await panel().innerText()).includes("Off isn't running"),
  );
  await panel().getByLabel('Server', { exact: true }).click();
  await list.getByText('Data', { exact: true }).click();
  await page.waitForTimeout(2000);
  check(
    'a server with no rows says where to add them',
    (await panel().innerText()).includes('Data has no rows yet'),
  );
  await panel().getByLabel('Server', { exact: true }).click();
  await list.getByText('Auto', { exact: true }).click();
  await page.waitForTimeout(2500);
  check('Auto again shows the running server', (await panel().innerText()).includes('Auto · Prom'));

  // Settings → Server Stats: one line for the servers that are off, and why a server shows no numbers.
  await add({ name: 'Extra', type: 'own', address: modelBase + '/prom', key: 'prom-key' });
  await add({
    name: 'Cloudy',
    type: 'cloud',
    address: 'https://example.invalid/v1',
    formats: ['openai'],
    key: 'cloud-key-000',
  });
  await openSettings('Server Stats');
  const offLine = page.locator('[data-sink-stats-off]');
  const statsTabs = page.getByRole('tablist', { name: 'Server' });
  const statsState = page.locator('[data-sink-stats-preview-state]');
  await offLine.waitFor();
  check(
    'a server just added is named in the one line of servers that are off, and a cloud provider is not',
    /^Off: .*Extra.*Turn on in Providers$/s.test((await offLine.innerText()).trim()) &&
      !(await offLine.innerText()).includes('Cloudy') &&
      !(await offLine.innerText()).includes('Prom') &&
      !(await statsTabs.innerText()).includes('Extra'),
    await offLine.innerText(),
  );
  check(
    'the switches are only in Providers',
    (await page.getByRole('switch', { name: /Server Stats/ }).count()) === 0,
  );
  await page.screenshot({ path: '/tmp/server-stats-servers.png' });
  await statsTabs.getByText('Words', { exact: true }).click();
  await statsState
    .getByText('/words/metrics')
    .waitFor({ timeout: 8000 })
    .catch(() => {});
  check(
    'a server with no numbers says the reason, with the way to its address',
    (await statsState.innerText()).includes('/words/metrics') &&
      (await page.getByRole('button', { name: 'Open Providers' }).count()) === 1,
    await statsState.innerText(),
  );
  await page.screenshot({ path: '/tmp/server-stats-reason.png' });
  await page.getByRole('button', { name: 'Open Providers' }).click();
  const wordsCard = page.locator('[data-sink-provider="Words"]');
  await wordsCard.waitFor({ timeout: 5000 }).catch(() => {});
  check('Open Providers opens Settings → Providers', await wordsCard.isVisible());

  // The switch on the card: On gives the server its tab, and Off keeps what was typed.
  const cardSwitch = async (name) => {
    const c = page.locator(`[data-sink-provider="${name}"]`);
    await c.getByRole('button', { name: `Expand ${name}` }).click();
    return c.getByRole('switch', { name: 'Server Stats' });
  };
  const statsOf = async (name) => (await providers()).find((p) => p.name === name).stats;
  const until = async (test) => {
    for (let i = 0; i < 50 && !(await test()); i += 1) await page.waitForTimeout(100);
  };
  await (await cardSwitch('Extra')).click();
  await until(async () => await statsOf('Extra'));
  const dataSwitch = await cardSwitch('Data');
  await dataSwitch.click();
  await until(async () => !(await statsOf('Data')));
  check('its switch on the card turns Server Stats off', !(await statsOf('Data')));
  await until(async () => !(await dataSwitch.isChecked()));
  await dataSwitch.click();
  await until(async () => await statsOf('Data'));
  check(
    'Off and On again keeps the typed numbers address',
    (await statsOf('Data'))?.numbersAddress === modelBase + '/json/stats',
  );
  await closeSettings();
  await openSettings('Server Stats');
  await statsTabs.getByText('Extra', { exact: true }).click();
  await statsState
    .getByText('Numbers from Extra')
    .waitFor({ timeout: 10000 })
    .catch(() => {});
  check(
    'turned on in Providers, a server gets its tab and its numbers, and leaves the line',
    (await statsState.innerText()) === 'Numbers from Extra' &&
      !(await offLine.allInnerTexts()).join().includes('Extra'),
    (await offLine.allInnerTexts()).join(),
  );
  await closeSettings();

  // Settings → Server Stats: a server picker, a live preview, click to edit, changes show at once.
  await openSettings('Server Stats');
  const tabs = page.getByRole('tablist', { name: 'Server' });
  const tabsText = await tabs.innerText();
  check(
    'Settings lists the servers with Server Stats on',
    ['Off', 'Prom', 'Ollama', 'Data', 'Words'].every((n) => tabsText.includes(n)) &&
      !tabsText.includes('Auto'),
    JSON.stringify(tabsText),
  );
  await tabs.getByText('Data', { exact: true }).click();
  const preview = page.locator('[data-sink-stats-preview]');
  await page.waitForTimeout(1500);
  check(
    'the preview says which server the numbers come from',
    (await page.locator('[data-sink-stats-preview-state]').innerText()).includes(
      'Numbers from Data',
    ),
  );
  // The list of numbers: tick, untick, and a changed row that is hidden instead of lost.
  const numbers = page.locator('[data-sink-stats-numbers]');
  await tabs.getByText('Prom', { exact: true }).click();
  const running = numbers.locator('[data-sink-stats-number="requests_waiting"]');
  await running.waitFor({ timeout: 8000 });
  check(
    'a number shows its readable name and the server’s own description',
    /Requests waiting[\s\S]*Requests waiting\./.test(await running.innerText()),
    await running.innerText(),
  );
  check(
    'a number that has a row is ticked',
    (await running.getByRole('checkbox').getAttribute('aria-checked')) === 'true',
  );
  await page.screenshot({ path: '/tmp/server-stats-numbers.png' });
  await tabs.getByText('Data', { exact: true }).click();
  const queue = numbers.locator('[data-sink-stats-number="queue"]');
  await queue.waitFor({ timeout: 8000 });
  await page.getByLabel('Search numbers').fill('que');
  check(
    'the search narrows the list',
    (await numbers.locator('[data-sink-stats-number]').count()) === 1,
  );
  await page.getByLabel('Search numbers').fill('');
  await queue.getByRole('checkbox').click();
  await page.waitForTimeout(300);
  check('a tick adds its row', (await preview.innerText()).includes('Queue'));
  await queue.getByRole('checkbox').click();
  await page.waitForTimeout(300);
  check('taking the tick away removes it', (await rowIds(preview)).length === 0);
  await queue.getByRole('checkbox').click();
  await preview.locator('[data-sink-stats-row]').first().click();
  await page.locator('[data-sink-row-editor]').getByLabel('Name', { exact: true }).fill('My queue');
  await page.getByRole('button', { name: 'All numbers' }).click();
  await queue.getByRole('checkbox').click();
  await page.waitForTimeout(300);
  check(
    'a row the user changed is hidden, not lost',
    (await rowIds(preview)).length === 0 &&
      (await page.locator('[data-sink-hidden-rows]').innerText()).includes('My queue'),
  );
  await queue.getByRole('checkbox').click();
  await page.waitForTimeout(300);
  check('a tick shows it again', (await preview.innerText()).includes('My queue'));
  await preview.locator('[data-sink-stats-row]').first().click();
  await page.getByRole('button', { name: 'Remove row' }).click();
  await page.waitForTimeout(500);
  await preview.getByRole('button', { name: 'Add row' }).click();
  await page.waitForTimeout(300);
  const editor = page.locator('[data-sink-row-editor]');
  check(
    'Add row adds a row and chooses it',
    (await editor.getByLabel('Name', { exact: true }).inputValue()) === 'New row',
  );
  await editor.getByLabel('Name', { exact: true }).fill('GPU');
  await editor.getByRole('button', { name: 'Fields' }).first().click();
  const fieldsList = page.getByRole('listbox', { name: 'Fields for Value field' });
  const fieldsText = await fieldsList.innerText().catch(() => '');
  check(
    'Value lists the JSON fields by path, with their current values',
    fieldsText.includes('gpu.busy_percent') && fieldsText.includes('queue'),
    JSON.stringify(fieldsText.slice(0, 200)),
  );
  await fieldsList.getByText('gpu.busy_percent', { exact: true }).click();
  await page.waitForTimeout(200);
  check(
    'choosing a field fills it in',
    (await editor.getByLabel('Value field', { exact: true }).inputValue()) === 'gpu.busy_percent',
  );
  await editor.getByRole('button', { name: 'Style Graph' }).click();
  await page.waitForTimeout(800);
  check(
    'Style shows the five styles (Number, Bar, Gauge, Graph, Activity)',
    (await editor.locator('[data-sink-style-choice]').count()) === 5,
  );
  const gpuId = (await rowIds(preview)).at(-1);
  check(
    'the preview draws the chosen style',
    (await preview.locator(`[data-sink-stats-row="${gpuId}"] svg`).count()) === 1,
  );
  check('a change shows in the preview at once', (await preview.innerText()).includes('GPU'));
  // A second row with Activity: it starts with no states (none are ready-made).
  await preview.getByRole('button', { name: 'Add row' }).click();
  await page.waitForTimeout(300);
  await editor.getByLabel('Name', { exact: true }).fill('Queue');
  await editor.getByLabel('Value field', { exact: true }).fill('queue');
  await editor.getByRole('button', { name: 'Style Activity' }).click();
  await page.waitForTimeout(300);
  check(
    'a new Activity row has no states until the user adds them',
    (await editor.locator('[data-sink-activity-state]').count()) === 0,
  );
  check(
    'there is no Ready-made states button',
    (await editor.getByRole('button', { name: 'Ready-made states' }).count()) === 0,
  );
  await page.screenshot({ path: '/tmp/server-stats-settings.png' });
  // Hide row, then show it from the hidden list.
  await preview.locator(`[data-sink-stats-row="${gpuId}"]`).click();
  await editor.getByRole('button', { name: 'Hide row' }).click();
  await page.waitForTimeout(300);
  check('a hidden row leaves the preview', !(await rowIds(preview)).includes(gpuId));
  const hiddenList = page.locator('[data-sink-hidden-rows]');
  check(
    'a hidden row shows by name under the preview',
    (await hiddenList.innerText()).includes('GPU'),
  );
  await hiddenList.getByRole('button', { name: 'GPU' }).click();
  await page.waitForTimeout(300);
  check('clicking a hidden row shows it again', (await rowIds(preview)).includes(gpuId));
  // Drag to reorder.
  const before = await rowIds(preview);
  await preview
    .locator(`[data-sink-stats-row="${before[1]}"]`)
    .dragTo(preview.locator(`[data-sink-stats-row="${before[0]}"]`));
  await page.waitForTimeout(600);
  const afterDrag = await rowIds(preview);
  check('dragging a row reorders the rows', afterDrag[0] === before[1], JSON.stringify(afterDrag));
  await page.waitForTimeout(600);
  const saved = (await json(page.request.get(base + '/api/settings'))).serverStats.rows;
  const dataId = (await providers()).find((p) => p.name === 'Data').id;
  check(
    'the rows are saved for that server only',
    saved[dataId]?.some((r) => r.name === 'GPU' && r.style === 'graph') &&
      saved[dataId]?.some((r) => r.name === 'Queue') &&
      saved[prom.id]?.length === 3 &&
      !saved[prom.id].some((r) => r.name === 'GPU'),
    JSON.stringify(Object.keys(saved)),
  );
  check(
    'Settings → Server Stats has no Restore defaults',
    (await page.getByRole('button', { name: 'Restore defaults', exact: true }).count()) === 0,
  );
  await closeSettings();

  // Ready-made rows: known servers start with rows, shown at once and saved only once something is changed.
  const omlx = await add({ name: 'Mac', type: 'own', address: modelBase + '/omlx/v1', stats: {} });
  await add({ name: 'PC', type: 'own', address: modelBase + '/basalt', stats: {} });
  await page.waitForTimeout(1000);
  const show = async (name) => {
    await panel().getByLabel('Server', { exact: true }).click();
    await list.getByText(name, { exact: true }).click();
    await page.waitForTimeout(2500);
    return panel().innerText();
  };
  const mac = await show('Mac');
  check(
    'oMLX shows its rows with nothing set up, from its own address',
    /Model\s*Qwen4-35B-A3B/.test(mac) &&
      /Average speed\s*38\.2 tok\/s/.test(mac) &&
      /Model memory\s*21\.5 GB/.test(mac) &&
      !mac.includes('not available'),
    JSON.stringify(mac),
  );
  const pc = await show('PC');
  check(
    'Basalt shows its rows, one for each card, and none it does not report',
    /Speed\s*[\d.]+ tok\/s/.test(pc) &&
      /GPU memory · 0\s*20\.0 GB/.test(pc) &&
      /GPU memory · 1\s*21\.0 GB/.test(pc) &&
      !pc.includes('RAM'),
    JSON.stringify(pc),
  );
  await page.screenshot({ path: '/tmp/server-stats-ready.png' });

  // llama-swap (issue 156): its models each have an address of their own; the numbers follow the loaded one.
  await add({ name: 'Swap', type: 'own', address: modelBase + '/swap/v1', stats: {} });
  await page.waitForTimeout(1000);
  const swapA = await show('Swap');
  check(
    'behind llama-swap, the loaded model shows by name with its own speed, with nothing set up',
    /Model\s*modela/.test(swapA) && /Speed\s*41(\.0)? tok\/s/.test(swapA),
    JSON.stringify(swapA),
  );
  const modelRow = panel().locator('[data-sink-stats-row]').first();
  const gap = await modelRow.evaluate((r) => {
    const value = r.querySelector('[data-sink-stats-value]').getBoundingClientRect();
    return r.getBoundingClientRect().right - value.right;
  });
  check('a short text value stands at the right, under the numbers', gap < 20, String(gap));
  // The request it works on now, from Strata's JSON: how much of the prompt is read, then what is written.
  const stateRow = async (state) => {
    await page.request.get(modelBase + '/__fake/strata?state=' + state);
    const row = panel().locator(`[data-sink-activity="${state}"]`);
    await row.waitFor({ timeout: 8000 });
    return (await row.innerText()).replace(/\s+/g, ' ');
  };
  const reading = await stateRow('reading');
  check(
    'while Strata reads the prompt, the Activity row shows how much of it is read',
    reading === 'Reading 21% · 3,500 read · 16,000 tok · 512.0 tok/s',
    reading,
  );
  await page.screenshot({ path: '/tmp/server-stats-reading.png' });
  const writing = await stateRow('generating');
  check(
    'while it writes, the tokens written and the speed in one row',
    writing === 'Writing 812 tok · 41.0 tok/s',
    writing,
  );
  await page.screenshot({ path: '/tmp/server-stats-writing.png' });
  const idle = await stateRow('idle');
  check('when it is done, only Idle', idle === 'Idle', idle);
  await page.request.get(modelBase + '/__fake/swap?model=modelb');
  await page.waitForTimeout(2500);
  const swapB = await panel().innerText();
  check(
    'another model loaded: its numbers show by themselves',
    /Model\s*modelb/.test(swapB) && /Speed\s*77(\.0)? tok\/s/.test(swapB),
    JSON.stringify(swapB),
  );
  await page.screenshot({ path: '/tmp/server-stats-swap.png' });
  await page.request.get(modelBase + '/__fake/swap');
  await page.waitForTimeout(2500);
  const swapNone = await panel().innerText();
  check(
    'no model loaded: it says so, and the old speed goes',
    /Model\s*None loaded/.test(swapNone) && /Speed\s*not available/i.test(swapNone),
    JSON.stringify(swapNone),
  );
  const swapAsked = (await json(page.request.get(modelBase + '/__fake/log'))).map((r) => r.path);
  check(
    'never asks through llama-swap for a model',
    !swapAsked.some((p) => p.includes('upstream')),
  );
  const rowsNow = async (id) =>
    (await json(page.request.get(base + '/api/settings'))).serverStats.rows[id];
  check('ready-made rows are not saved by being shown', (await rowsNow(omlx.id)) === undefined);
  await openSettings('Server Stats');
  await tabs.getByText('Mac', { exact: true }).click();
  await preview.getByText('Average speed', { exact: true }).click();
  await page.screenshot({ path: '/tmp/server-stats-ready-settings.png' });
  await page.getByRole('button', { name: 'Remove row' }).click();
  await page.waitForTimeout(1000);
  const macRows = await rowsNow(omlx.id);
  check(
    'a ready-made row can be removed like any other, and the rest stays',
    macRows?.length === 6 && !macRows.some((r) => r.name === 'Average speed'),
    JSON.stringify(macRows?.map((r) => r.name)),
  );
  const addReady = preview.getByRole('button', { name: 'Add ready-made rows' });
  await addReady.click();
  await page.waitForTimeout(1000);
  const macAgain = await rowsNow(omlx.id);
  check(
    'Add ready-made rows brings back only the missing one',
    macAgain?.length === 7 &&
      macAgain.at(-1).name === 'Average speed' &&
      (await addReady.count()) === 0,
    JSON.stringify(macAgain?.map((r) => r.name)),
  );
  await closeSettings();
  await show('Auto');

  // Server Stats Off on a server: it leaves the Panel, its rows stay saved.
  await page.request.put(`${base}/api/providers/${prom.id}`, {
    data: { name: 'Prom', type: 'own', formats: [], address: modelBase + '/prom', stats: null },
  });
  await page.waitForTimeout(2500);
  await panel().getByLabel('Server', { exact: true }).click();
  const afterOff = await page.getByRole('listbox', { name: 'Server' }).innerText();
  await page.keyboard.press('Escape');
  check('Server Stats Off takes the server out of the picker', !afterOff.includes('Prom'));
  check(
    'its rows stay saved',
    (await json(page.request.get(base + '/api/settings'))).serverStats.rows[prom.id]?.length === 3,
  );
  const numbersOff = await page.request.get(`${base}/api/providers/${prom.id}/numbers`);
  check('Sink no longer reads its numbers', numbersOff.status() === 409);

  // Module Off: no requests.
  await page.request.patch(base + '/api/settings', {
    data: { modules: { enabled: { 'server-stats': false } } },
  });
  await page.waitForTimeout(1500);
  // The providers' own check, once a minute, may fall in this time and asks each address once; Server Stats would ask
  // through the screen, and again and again.
  const countAtOff = fake.log.length;
  const asked = [];
  const onRequest = (r) => {
    if (r.url().includes('/numbers')) asked.push(r.url());
  };
  page.on('request', onRequest);
  await page.waitForTimeout(6000);
  page.off('request', onRequest);
  const later = fake.log
    .slice(countAtOff)
    .filter((r) => !r.path.endsWith('/v1/models'))
    .map((r) => r.path);
  const repeated = later.filter((p, i) => later.indexOf(p) !== i && p.endsWith('metrics'));
  check(
    'while the Module is Off, Server Stats sends no requests',
    asked.length === 0 && repeated.length === 0,
    JSON.stringify([asked.slice(0, 5), later]),
  );
} catch (err) {
  failed += 1;
  console.log('FAIL crashed', err?.message ?? err);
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
