// Local-model recovery, plan PR 2 (PROVIDERS.md "What a model can do"): each model row in Settings → Models has
// Thinks, Levels (shown while Thinks is Yes) and Sees images. Each starts at Not set, is saved on the provider when
// clicked, is kept after a reload, and Reset clears it.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/model-abilities-browser.mjs
// Starts a stand-in model server on 127.0.0.1:${FAKE_MODEL_PORT:-3099}.
import fs from 'node:fs';
import http from 'node:http';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const modelPort = Number(process.env.FAKE_MODEL_PORT ?? 3099);
const shots = process.env.SHOTS_DIR ?? '/tmp/model-abilities-shots';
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

const listed = [
  { id: 'qwen-big' },
  { id: 'qwen-small' },
  // M6 step 3: two models whose list says what they can do, in OpenRouter's fields.
  {
    id: 'says-yes',
    reasoning: { supported_efforts: ['high', 'low'], mandatory: true },
    architecture: { input_modalities: ['text', 'image'] },
  },
  { id: 'says-no', architecture: { input_modalities: ['text'] } },
];
const fake = http.createServer((req, res) => {
  const list = req.url === '/v1/models';
  res.writeHead(list ? 200 : 404, { 'content-type': 'application/json' });
  res.end(JSON.stringify(list ? { data: listed } : {}));
});
await new Promise((r) => fake.listen(modelPort, '127.0.0.1', r));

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
const group = () => page.locator('[data-sink-provider-models="Home box"]');
const row = (model) => group().locator(`[data-sink-model-row="${model}"]`);
const choice = (model, name, label) =>
  row(model)
    .getByRole('radiogroup', { name: `${model} ${name}` })
    .getByRole('radio', { name: label, exact: true });
const limits = async () =>
  (await (await page.request.get(base + '/api/providers')).json()).providers.find(
    (p) => p.name === 'Home box',
  )?.modelLimits;
const openModels = async () => {
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Models', exact: true }).first().click();
  await group().waitFor();
  await group().locator('[data-sink-provider-models-toggle]').click();
  await row('qwen-big').waitFor();
};
const waitFor = async (fn, ms = 6000) => {
  for (let i = 0; i < ms / 100; i++) {
    if (await fn()) return true;
    await page.waitForTimeout(100);
  }
  return false;
};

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
  await page.request.post(`${base}/api/providers`, {
    data: {
      name: 'Home box',
      type: 'own',
      formats: ['openai', 'anthropic'],
      address: `http://127.0.0.1:${modelPort}`,
    },
  });
  await page.reload();
  await main.waitFor();
  await openModels();

  check(
    'each starts at Not set, with no levels shown',
    (await choice('qwen-big', 'Thinks', 'Not set').getAttribute('aria-checked')) === 'true' &&
      (await choice('qwen-big', 'Sees images', 'Not set').getAttribute('aria-checked')) ===
        'true' &&
      (await row('qwen-big').getByRole('group', { name: 'qwen-big Levels' }).count()) === 0,
  );
  await row('qwen-big').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/1-not-set.png` });

  // One row (owner, 2026-12-28): the switches stand beside the numbers, under their column headings.
  const switches = (name) => row('qwen-big').getByRole('radiogroup', { name: `qwen-big ${name}` });
  const placed = async () => {
    const [thinks, sees, last, whole] = await Promise.all([
      switches('Thinks').boundingBox(),
      switches('Sees images').boundingBox(),
      row('qwen-big').getByTitle('Not set · Click to edit').last().boundingBox(),
      row('qwen-big').boundingBox(),
    ]);
    const middle = (box) => box.y + box.height / 2;
    return {
      oneLine:
        Math.abs(middle(thinks) - middle(last)) < 2 && Math.abs(middle(sees) - middle(last)) < 2,
      under: thinks.y >= last.y + last.height && sees.y >= last.y + last.height,
      inside: last.x + last.width <= whole.x + whole.width && thinks.x >= whole.x,
      apart: thinks.x + thinks.width <= sees.x && sees.x + sees.width <= last.x,
      height: whole.height,
    };
  };
  const headings = group().locator('.sink-model-ability-heading');
  let at = await placed();
  check(
    'everything stands in one row',
    at.oneLine && at.inside && at.apart && at.height < 60,
    JSON.stringify(at),
  );
  check(
    'the column headings name the switches',
    (await headings.allInnerTexts()).join() === 'Thinks,Sees images' &&
      (await headings.first().isVisible()),
  );
  await page.setViewportSize({ width: 1000, height: 900 });
  at = await placed();
  check(
    'in a narrow window the switches go under the numbers, with their names',
    at.under &&
      at.inside &&
      !(await headings.first().isVisible()) &&
      (await row('qwen-big').getByText('Sees images', { exact: true }).isVisible()),
    JSON.stringify(at),
  );
  await page.screenshot({ path: `${shots}/1-narrow.png` });
  await page.setViewportSize({ width: 1440, height: 900 });

  await choice('qwen-big', 'Thinks', 'Yes').click();
  check(
    'Thinks Yes is saved',
    await waitFor(async () => (await limits())?.['qwen-big']?.thinks === true),
  );
  const levels = row('qwen-big').getByRole('group', { name: 'qwen-big Levels' });
  check('Levels show while Thinks is Yes', await waitFor(() => levels.isVisible()));
  check(
    'the Levels say what a harness cannot send',
    /Claude Code has no Off.*dsh needs a level besides Off/.test(
      (await levels.locator('[data-sink-levels-note]').textContent()) ?? '',
    ),
  );
  for (const level of ['Off', 'Low', 'High'])
    await levels.getByRole('checkbox', { name: `qwen-big ${level}` }).click();
  check(
    'the ticked levels are saved in order',
    await waitFor(
      async () =>
        JSON.stringify((await limits())?.['qwen-big']?.thinkingLevels) ===
        JSON.stringify(['off', 'low', 'high']),
    ),
    JSON.stringify((await limits())?.['qwen-big']),
  );
  await choice('qwen-big', 'Sees images', 'No').click();
  check(
    'Sees images No is saved',
    await waitFor(async () => (await limits())?.['qwen-big']?.seesImages === false),
  );
  check(
    'the other model stays unset',
    await waitFor(async () => (await limits())?.['qwen-small'] === undefined),
  );

  await page.reload();
  await main.waitFor();
  await openModels();
  check(
    'kept after a reload',
    (await choice('qwen-big', 'Thinks', 'Yes').getAttribute('aria-checked')) === 'true' &&
      (await choice('qwen-big', 'Sees images', 'No').getAttribute('aria-checked')) === 'true' &&
      (await row('qwen-big')
        .getByRole('checkbox', { name: 'qwen-big High' })
        .getAttribute('aria-checked')) === 'true' &&
      (await row('qwen-big')
        .getByRole('checkbox', { name: 'qwen-big Medium' })
        .getAttribute('aria-checked')) === 'false',
  );
  await row('qwen-big').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/2-set.png` });

  await row('qwen-big').getByText('Reset').click();
  check('Reset clears them', await waitFor(async () => (await limits()) === undefined));
  check(
    'Not set shows again',
    await waitFor(
      async () =>
        (await choice('qwen-big', 'Thinks', 'Not set').getAttribute('aria-checked')) === 'true',
    ),
  );

  // What the provider reports, with its name, where the user set nothing.
  const said = async (model) =>
    (await row(model).locator('[data-sink-reported]').allTextContents()).join(' | ');
  const ticked = async (level) =>
    (await row('says-yes')
      .getByRole('checkbox', { name: `says-yes ${level}`, exact: true })
      .getAttribute('aria-checked')) === 'true';
  check(
    'a reported Yes and its levels say who reports them',
    (await said('says-yes')) ===
      'Yes, reported by Home box | Yes, reported by Home box | Reported by Home box',
    await said('says-yes'),
  );
  check(
    'the reported levels are ticked',
    (await ticked('Low')) && (await ticked('High')) && !(await ticked('Medium')),
  );
  const report = row('says-yes').locator('[data-sink-reported="Thinks"]');
  check(
    'the report is not cut off',
    await report.evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  check('a reported No shows', (await said('says-no')) === 'No, reported by Home box');
  check('a model that says nothing shows nothing', (await said('qwen-small')) === '');
  await row('says-yes').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/3-reported.png` });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.screenshot({ path: `${shots}/4-reported-light.png` });
  await row('says-yes').getByRole('checkbox', { name: 'says-yes High', exact: true }).click();
  await choice('says-yes', 'Sees images', 'No').click();
  check(
    'a change starts from the reported levels, and the own setting replaces the report',
    await waitFor(
      async () =>
        JSON.stringify((await limits())?.['says-yes']) ===
          JSON.stringify({ thinkingLevels: ['low'], seesImages: false }) &&
        (await said('says-yes')) === 'Yes, reported by Home box',
    ),
    JSON.stringify((await limits())?.['says-yes']),
  );
  await choice('says-yes', 'Thinks', 'No').click();
  check(
    'an own No hides the levels',
    await waitFor(
      async () =>
        (await row('says-yes').getByRole('group', { name: 'says-yes Levels' }).count()) === 0,
    ),
  );
  await row('says-yes').getByText('Reset').click();
  check(
    'Reset brings the report back',
    await waitFor(async () => (await said('says-yes')).split(' | ').length === 3),
  );
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (err) {
  failed += 1;
  console.log('FAIL crashed', err?.message ?? err);
  await page.screenshot({ path: `${shots}/crash.png` }).catch(() => undefined);
} finally {
  await browser.close();
  fake.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
