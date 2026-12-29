// Going public, step 7d (PROVIDERS.md "Harnesses and providers"): an added (ACP) harness gets the provider chosen
// for it in Settings → Harnesses.
// Run against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/acp-provider-browser.mjs
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/acp-provider-shots';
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
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const added = async () =>
  (await (await page.request.get(`${base}/api/settings`)).json()).harnesses.added.find(
    (h) => h.name === 'Fake Agent',
  );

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
  const box = (
    await (
      await page.request.post(`${base}/api/providers`, {
        data: { name: 'Home box', type: 'own', formats: ['openai'], address: 'http://127.0.0.1:9' },
      })
    ).json()
  ).provider;
  await page.request.post(`${base}/api/providers`, {
    data: { name: 'Stats only', type: 'own', formats: [], address: 'http://127.0.0.1:8' },
  });
  await page.request.post(`${base}/api/harnesses/added`, {
    data: { name: 'Fake Agent', command: 'node server/test/fake-acp-agent.mjs /tmp/acp.log' },
  });

  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Harnesses', exact: true }).first().click();
  await page.getByText('Fake Agent', { exact: true }).first().click();
  const pill = page.getByText('Provider', { exact: true }).locator('xpath=..').locator('button');
  await pill.waitFor();
  check(
    'a new harness has no provider until one is chosen (step 10b)',
    (await pill.innerText()).includes('None'),
  );
  await pill.click();
  const list = page.getByRole('menu', { name: 'Provider of Fake Agent' });
  const items = await list.getByRole('menuitem').allInnerTexts();
  check(
    'the list has the providers that offer models, and None',
    items.some((t) => t.includes('Home box')) &&
      items.some((t) => t.includes('LiteLLM')) &&
      items.some((t) => t.includes('None')) &&
      !items.some((t) => t.includes('Stats only')),
    JSON.stringify(items),
  );
  await page.screenshot({ path: `${shots}/acp-provider-list.png` });
  await list.getByRole('menuitem').filter({ hasText: 'Home box' }).click();
  await page.waitForFunction(
    async ([b, id]) =>
      (await (await fetch(`${b}/api/settings`)).json()).harnesses.added.some(
        (h) => h.provider === id,
      ),
    [base, box.id],
  );
  check('the choice is saved', (await added()).provider === box.id);
  await page.waitForFunction(() => document.body.innerText.includes('Home box'));
  check('the picker shows it', (await pill.innerText()).includes('Home box'));

  await pill.click();
  await list.getByRole('menuitem').filter({ hasText: 'None' }).click();
  await page.waitForFunction(
    async (b) =>
      (await (await fetch(`${b}/api/settings`)).json()).harnesses.added.some(
        (h) => h.provider === null,
      ),
    base,
  );
  check('None is saved', (await added()).provider === null);

  // The provider removed: the harness says so.
  await pill.click();
  await list.getByRole('menuitem').filter({ hasText: 'Home box' }).click();
  await page.waitForFunction(() => document.body.innerText.includes('Home box'));
  await page.request.delete(`${base}/api/providers/${box.id}`);
  // The name comes with the settings, the warning with the harness's next check: both must come.
  const both = await page
    .waitForFunction(
      () =>
        document.body.innerText.includes('Removed provider') &&
        document.body.innerText.includes('no longer in Settings → Providers'),
      null,
      { timeout: 15000 },
    )
    .then(
      () => true,
      () => false,
    );
  check('a removed provider is named so, with the warning', both);
  await page.screenshot({ path: `${shots}/acp-provider-removed.png` });
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (err) {
  failed += 1;
  console.log('FAIL', err);
  await page.screenshot({ path: `${shots}/acp-provider-error.png` }).catch(() => {});
} finally {
  await browser.close();
}
console.log(`${checks - failed}/${checks} checks passed`);
process.exit(failed ? 1 : 0);
