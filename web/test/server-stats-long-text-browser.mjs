// Server Stats rows with long texts, such as a model's name (owner's picture, 2026-12-27: "Model" was squeezed to a sliver
// of its first letter). In the Panel, Settings' preview and on the phone, a row's name stays whole and nothing sticks out.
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

const NAMES = [
  'qwen3.8-flash-next-unsloth-ud-q6_k_xl',
  'a-model-with-a-name-that-goes-on-for-much-more-than-one-whole-line-q6_k_xl',
  'onewordwithoutanyplacetobreakitthatislongerthanthepanelis',
];
const fake = await startFakeModelServers({ port: Number(process.env.FAKE_MODEL_PORT ?? 3097) });
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});

const signIn = async (page) => {
  await page.goto(base);
  const login = page.locator('#sink-login-username');
  await login.waitFor();
  await login.fill('admin');
  await page
    .locator('input[type=password]')
    .fill(process.env.SINK_PASSWORD ?? 'test-pass-secret-123');
  await page.locator('button[type=submit]').click();
  await login.waitFor({ state: 'detached' });
};

/** What is wrong with the rows in `scope`: a name that is cut, or anything wider than its row or over its neighbour. */
const troubles = (scope) =>
  scope.locator('[data-sink-stats-row]').evaluateAll((rows) =>
    rows.flatMap((row) => {
      const out = [];
      const id = row.getAttribute('data-sink-stats-row');
      const box = row.getBoundingClientRect();
      for (const n of row.querySelectorAll('[data-sink-stats-name], [data-sink-activity-words]'))
        if (n.scrollWidth > n.clientWidth + 1) out.push(`${id}: "${n.textContent}" is cut`);
      // A number stays on one line, also beside a text that breaks.
      const number = row.querySelector('[data-sink-stats-value]');
      if (number && /^[\d.,]+ \S+$/.test(number.textContent) && number.offsetHeight > 24)
        out.push(`${id}: the number breaks`);
      for (const e of row.querySelectorAll('[data-sink-stats-extras]'))
        if (/^[\d.,]+ GB$/.test(e.textContent) && e.offsetHeight > 24)
          out.push(`${id}: the number breaks`);
      const parts = [
        ...row.querySelectorAll(
          '[data-sink-stats-name], [data-sink-stats-value], [data-sink-activity-words], [data-sink-activity-values]',
        ),
      ].map((e) => e.getBoundingClientRect());
      for (const p of parts)
        if (p.left < box.left - 1 || p.right > box.right + 1) out.push(`${id}: sticks out`);
      for (const [i, a] of parts.entries())
        for (const b of parts.slice(i + 1))
          if (
            a.left < b.right - 1 &&
            b.left < a.right - 1 &&
            a.top < b.bottom - 1 &&
            b.top < a.bottom - 1
          )
            out.push(`${id}: texts lie over each other`);
      return out;
    }),
  );

try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  await signIn(page);
  const json = async (r) => (await r).json();
  const { provider } = await json(
    page.request.post(base + '/api/providers', {
      data: { name: 'Swap', type: 'own', formats: [], address: fake.url + '/swap', stats: {} },
    }),
  );
  const row = (id, name, more) => ({
    id,
    name,
    value: { field: 'loaded_model' },
    extras: [],
    format: 'text',
    style: 'number',
    scale: {},
    ...more,
  });
  const ram = { field: 'llamaswap_memory_used_bytes', format: 'gb' };
  const saved = await page.request.patch(base + '/api/settings', {
    data: {
      modules: { enabled: { 'server-stats': true } },
      serverStats: {
        rows: {
          [provider.id]: [
            row('model', 'Model'),
            row('extras', 'Model, memory', { extras: [ram] }),
            row('text-extra', 'RAM', {
              value: { field: ram.field },
              format: 'gb',
              extras: [{ field: 'loaded_model', format: 'text' }],
            }),
            row('activity', 'Doing', {
              style: 'activity',
              activity: {
                states: NAMES.map((text) => ({
                  text,
                  label: 'Generating',
                  color: 'connected',
                  icon: 'dot',
                  extras: [{ field: 'loaded_model', format: 'text', prefix: 'with ' }, ram],
                })),
              },
            }),
          ],
        },
      },
    },
  });
  check('the rows are saved', saved.ok(), await saved.text());
  await page.request.post(base + '/api/layout/reset', { data: {} });
  const layout = (await json(page.request.get(base + '/api/bootstrap'))).layout;
  const tile = (id) => ({
    kind: 'tile',
    id: 'tile-' + id,
    visible: true,
    section: { id: 'sec-tile-' + id, items: [id], activeItemId: id, weight: 1 },
  });
  await page.request.put(base + '/api/layout', {
    data: {
      layout: {
        ...layout,
        activeSessionId: null,
        mainTiles: {
          kind: 'split',
          id: 'split-main-row',
          direction: 'row',
          weights: [0.6, 0.4],
          children: [tile('chat'), tile('server-stats')],
        },
      },
    },
  });
  await page.reload();
  const panel = page.locator('[data-section-id="sec-tile-server-stats"]').first();

  const phone = await (
    await browser.newContext({
      viewport: { width: 375, height: 667 },
      isMobile: true,
      hasTouch: true,
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    })
  ).newPage();
  await signIn(phone);
  // The phone's Server Stats opens from a chat.
  const { projects } = await json(page.request.get(base + '/api/bootstrap'));
  await page.request.post(base + '/api/sessions', {
    data: { projectId: projects[0].id, harnessId: 'pi', text: 'Say hello' },
  });
  await phone.reload();
  await phone.locator('.sink-phone-tree-session').getByText('Say hello', { exact: true }).tap();
  await phone.getByRole('button', { name: 'More views', exact: true }).tap();
  await phone.getByRole('menuitem', { name: 'Server Stats', exact: true }).tap();

  await page.waitForTimeout(1500);
  await page.screenshot({ path: '/tmp/dbg.png' });
  for (const name of NAMES) {
    await page.request.get(`${fake.url}/__fake/swap?model=${name}`);
    const shows = async (scope) => {
      await scope.getByText(name).first().waitFor({ timeout: 8000 });
      return troubles(scope);
    };
    const inPanel = await shows(panel);
    check(`Panel: ${name}`, !inPanel.length, inPanel.join('; '));
    if (name === NAMES[0]) await panel.screenshot({ path: '/tmp/server-stats-long-panel.png' });

    await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
    await page.getByRole('button', { name: 'Server Stats', exact: true }).first().click();
    const preview = page.locator('[data-sink-stats-preview]');
    const inPreview = await shows(preview);
    check(`Settings preview: ${name}`, !inPreview.length, inPreview.join('; '));
    await page.keyboard.press('Escape');
    await preview.waitFor({ state: 'detached' });

    const card = phone.locator('.sink-phone-stats-card');
    const onPhone = await shows(card);
    check(`Phone: ${name}`, !onPhone.length, onPhone.join('; '));
    if (name === NAMES[0]) await phone.screenshot({ path: '/tmp/server-stats-long-phone.png' });
  }
} finally {
  await browser.close();
  await fake.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
