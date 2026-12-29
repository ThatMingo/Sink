// Settings → Server Stats, editing a row (owner's pictures, 2026-12-27): every format and the remove button stay in view
// at every window width, a field box searches while typing, an extra value without a field yet neither shows, nor cuts
// the row's name, nor stops the row from saving.
// Needs a fresh fake server: SINK_URL (default http://127.0.0.1:3091), FAKE_MODEL_PORT (default 3097), CHROME_PATH.
// Screenshots go to ${SHOTS:-/tmp/stats-edit}.
import fs from 'node:fs';
import { startFakeModelServers } from '../../server/test/fake-model-servers.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS ?? '/tmp/stats-edit';
fs.mkdirSync(shots, { recursive: true });
let checks = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  checks += 1;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${detail}`}`);
};
const fake = await startFakeModelServers({ port: Number(process.env.FAKE_MODEL_PORT ?? 3097) });
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});

try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
    deviceScaleFactor: 2,
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(base);
  await page.locator('#sink-login-username').fill('admin');
  await page.locator('input[type=password]').fill('test-pass-secret-123');
  await page.locator('button[type=submit]').click();
  await page.locator('#sink-login-username').waitFor({ state: 'detached' });
  const json = async (r) => (await r).json();
  const { provider } = await json(
    page.request.post(base + '/api/providers', {
      data: { name: 'Swap', type: 'own', formats: [], address: fake.url + '/swap', stats: {} },
    }),
  );
  const row = {
    id: 'ram',
    name: 'RAM',
    value: { field: 'llamaswap_memory_used_bytes' },
    extras: [],
    format: 'gb',
    style: 'bar',
    scale: { maxField: 'llamaswap_memory_total_bytes' },
    textColors: { idle: 'connected' },
  };
  await page.request.patch(base + '/api/settings', {
    data: { serverStats: { rows: { [provider.id]: [row] } } },
  });
  const saved = async () =>
    (await json(page.request.get(base + '/api/bootstrap'))).settings.serverStats.rows[
      provider.id
    ][0];
  const refused = [];
  page.on('response', (r) => {
    if (r.url().includes('/api/settings') && r.status() >= 400) refused.push(r.status());
  });

  await page.reload();
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Server Stats', exact: true }).first().click();
  const preview = page.locator('[data-sink-stats-preview]');
  const editor = page.locator('[data-sink-row-editor]');
  await preview.getByText('RAM', { exact: true }).click();
  const add = editor.getByRole('button', { name: 'Add extra value' });
  await add.click();
  await add.click();
  await page.waitForTimeout(700);

  const name = preview.locator('[data-sink-stats-name]').first();
  // Compared finer than whole pixels: a hair too narrow already shows "Live to…".
  const cut = () =>
    name.evaluate(
      (n) =>
        n.firstElementChild.getBoundingClientRect().width > n.getBoundingClientRect().width + 0.01,
    );
  check(
    'an extra value without a field shows nothing in the row',
    !(await preview.innerText()).includes('not available') && !(await cut()),
    await preview.innerText(),
  );
  await editor.getByLabel('Name', { exact: true }).fill('Memory');
  await page.waitForTimeout(700);
  check('the row still saves', (await saved()).name === 'Memory' && !refused.length, refused);

  // Every choice and remove button inside the editor, at every width the window can have.
  for (const width of [1600, 1280, 1000, 860, 760]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(200);
    const out = await editor.evaluate((e) => {
      const box = e.getBoundingClientRect();
      return [...e.querySelectorAll('button, input')]
        .filter((b) => {
          const r = b.getBoundingClientRect();
          return r.width > 0 && (r.right > box.right + 1 || r.left < box.left - 1);
        })
        .map((b) => b.getAttribute('aria-label') || b.textContent);
    });
    check(`window ${width}: everything is in view`, out.length === 0, JSON.stringify(out));
    if (width === 1280 || width === 760)
      await page.screenshot({ path: `${shots}/width-${width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 900 });

  // Typing searches; a half-typed name never becomes the row's field.
  const box = editor.getByLabel('Extra value 1', { exact: true });
  const fields = page.getByRole('listbox', { name: 'Fields for Extra value 1' });
  await box.pressSequentially('strata tok');
  check(
    'typing lists the fields it finds, only those',
    (await fields.getByRole('option').count()) === 1 &&
      (await fields.innerText()).includes('strata:live_tok_s'),
    await fields.innerText(),
  );
  await page.screenshot({ path: `${shots}/search.png` });
  await page.waitForTimeout(600);
  check('a half-typed name is not saved', (await saved()).extras.length === 0);
  await box.press('Enter');
  await page.waitForTimeout(700);
  check('Enter takes the first one', (await box.inputValue()) === 'strata:live_tok_s');
  check('and it is saved', (await saved()).extras[0]?.field === 'strata:live_tok_s');

  await box.fill('running');
  await fields.getByText('vllm:num_requests_running', { exact: true }).click();
  await page.waitForTimeout(700);
  check('a click takes one too', (await saved()).extras[0]?.field === 'vllm:num_requests_running');

  await box.fill('strata:last');
  await editor.getByLabel('Name', { exact: true }).click();
  await page.waitForTimeout(600);
  check(
    'leaving the box half-typed keeps the field it had',
    (await box.inputValue()) === 'vllm:num_requests_running' &&
      (await saved()).extras[0]?.field === 'vllm:num_requests_running' &&
      !(await fields.count()),
  );
  await box.fill('only_while_it_works');
  await page.getByText('Use "only_while_it_works"').click();
  await page.waitForTimeout(700);
  check(
    'a field the server does not report now can still be typed',
    (await saved()).extras[0]?.field === 'only_while_it_works',
  );
  check('beside it the name stays whole', !(await cut()), await name.innerText());
  await box.fill('zzz');
  await box.press('Escape');
  check(
    'Escape closes the list, not Settings',
    !(await fields.count()) && (await editor.isVisible()),
  );

  await editor.getByRole('button', { name: 'Remove extra value 2' }).click();
  await editor.getByRole('button', { name: 'Remove extra value 1' }).click();
  await page.waitForTimeout(700);
  check('extra values can be removed', (await saved()).extras.length === 0);

  // % of the row's own maximum (owner's pictures, 2026-12-28): 20 of 64 GB. The bar stays as full as before.
  const value = preview.locator('[data-sink-stats-value]').first();
  const shows = async (text) => {
    await value.getByText(text, { exact: true }).waitFor({ timeout: 5000 });
    return true;
  };
  const filled = () =>
    preview
      .locator('[data-sink-stats-row]')
      .first()
      .evaluate((r) => {
        const bar = [...r.querySelectorAll('div')].find((d) => d.style.height === '6px');
        return Math.round(
          (bar.firstElementChild.getBoundingClientRect().width /
            bar.getBoundingClientRect().width) *
            100,
        );
      });
  const formats = editor.getByRole('tablist', { name: 'Format', exact: true });
  await shows('20.0 GB');
  await formats.getByText('%', { exact: true }).click();
  check("% is the share of the row's maximum", (await shows('31.3%')) && (await filled()) === 31);
  await page.screenshot({ path: `${shots}/percent.png` });
  await editor.getByText('Divide by another field, shown as a percentage').click();
  check('ticking Divide by with no field yet changes nothing', await shows('31.3%'));
  await editor.getByLabel('Divide by', { exact: true }).fill('llamaswap_memory_total_bytes');
  await page.waitForTimeout(700);
  check(
    'divided by the total: the same share, and the bar too',
    (await saved()).value.divideBy === 'llamaswap_memory_total_bytes' &&
      (await shows('31.3%')) &&
      (await filled()) === 31,
    String(await filled()),
  );
  await editor.getByText('Divide by another field, shown as a percentage').click();
  await editor
    .getByRole('tablist', { name: 'Maximum', exact: true })
    .getByText('None', { exact: true })
    .click();
  check(
    'without a total it shows the amount, and says what is missing',
    (await shows('20.0 GB')) && (await editor.locator('[data-sink-needs-total]').isVisible()),
  );
  check('nothing was refused', refused.length === 0, refused.join());

  // The speed with two long numbers beside it: each stays whole, and so does the name.
  await page.request.patch(base + '/api/settings', {
    data: {
      serverStats: {
        rows: {
          [provider.id]: [
            {
              ...row,
              name: 'Live tok s',
              value: { field: 'strata:live_tok_s' },
              format: 'tok_s',
              style: 'graph',
              extras: [
                { field: 'llamaswap_memory_used_bytes', format: 'num' },
                { field: 'llamaswap_memory_total_bytes', format: 'num' },
              ],
            },
          ],
        },
      },
    },
  });
  await preview.getByText('Live tok s', { exact: true }).waitFor();
  await page.waitForTimeout(1200);
  const inside = await preview
    .locator('[data-sink-stats-row]')
    .first()
    .evaluate((r) => {
      const b = r.getBoundingClientRect();
      return [...r.querySelectorAll('span')].every(
        (s) => s.getBoundingClientRect().right <= b.right + 1,
      );
    });
  check('two long extra values leave the name whole', !(await cut()) && inside);
  await preview.screenshot({ path: `${shots}/tokens.png` });
  check('no page errors', errors.length === 0, errors.join('\n'));
} catch (err) {
  failed += 1;
  console.log('FAIL', err);
} finally {
  await browser.close();
  await fake.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
