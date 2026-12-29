// Export settings and Import settings (SETTINGS.md "Export and import"): the file holds the settings with no keys;
// Import lists every change, names what it skips and a missing theme, asks whether to keep a key for a changed
// address, changes nothing on Cancel and only what the file holds on Import, in one request (providers included).
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/export-import-browser.mjs
import fs from 'node:fs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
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
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  acceptDownloads: true,
});
// The browser's own save dialog can't be driven here; Sink then falls back to a download.
await context.addInitScript(() => {
  delete window.showSaveFilePicker;
});
const page = await context.newPage();
const json = async (r) => (await r).json();
const settingsNow = () => json(page.request.get(base + '/api/settings'));
// The providers added by hand (one set on the server, if any, is not the file's).
const providersNow = async () =>
  (await json(page.request.get(base + '/api/providers'))).providers.filter(
    (p) => p.name !== 'LiteLLM',
  );
const own = (name, address, extra = {}) => ({
  name,
  type: 'own',
  formats: ['openai'],
  address,
  localModels: true,
  ...extra,
});
const openGeneral = async () => {
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'General', exact: true }).first().click();
};
const setHideToggles = async (hide) => {
  const layout = (await json(page.request.get(base + '/api/bootstrap'))).layout;
  await page.request.put(base + '/api/layout', {
    data: { layout: { ...layout, hideContainerToggleButtons: hide, activeSessionId: null } },
  });
};
let original = null;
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
  original = await settingsNow();
  for (const p of await providersNow()) await page.request.delete(`${base}/api/providers/${p.id}`);
  await page.request.patch(base + '/api/settings', { data: { chat: { textSize: 15 } } });
  await setHideToggles(false);
  await page.request.post(base + '/api/providers', {
    data: own('Mac', 'http://127.0.0.1:9', { key: 'very-secret-key' }),
  });
  await page.reload();
  await main.waitFor();

  // Export.
  await openGeneral();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export…' }).click(),
  ]);
  const text = fs.readFileSync(await download.path(), 'utf8');
  const file = JSON.parse(text);
  check(
    'the file is named for the day',
    /^sink-settings-\d{4}-\d{2}-\d{2}\.json$/.test(download.suggestedFilename()),
    download.suggestedFilename(),
  );
  check(
    'the file holds the settings',
    file.settings.chat.textSize === 15 &&
      file.settings.providers.some((p) => p.name === 'Mac' && !('id' in p)),
  );
  check('the file holds no keys', !text.includes('very-secret-key') && !text.includes('hasKey'));
  check(
    'the file holds no Storage and no projects',
    !('storage' in file.settings) && !text.includes('demo-project'),
  );

  // Change the file: a new text size, a theme Sink doesn't have, a setting it doesn't know, the provider at another
  // address with a typed number, a new provider, and a Layout setting.
  file.settings.chat.textSize = 17;
  file.settings.appearance.darkTheme = 'Harbor';
  file.settings.future = { something: true };
  file.settings.providers = [
    own('Mac', 'http://127.0.0.1:10', { modelLimits: { qwen: { contextWindow: 32768 } } }),
    own('Laptop', 'http://127.0.0.1:11'),
  ];
  file.settings.layout.hideContainerToggleButtons = true;
  const changed = Buffer.from(JSON.stringify(file));
  const input = page.locator('input[data-sink-settings-file]');

  await input.setInputFiles({ name: 'mine.json', mimeType: 'application/json', buffer: changed });
  const dialog = page.getByRole('dialog', { name: 'Import settings?' });
  await dialog.waitFor({ timeout: 5000 });
  const dialogText = await dialog.innerText();
  await page.screenshot({ path: '/tmp/import-dialog.png' });
  check(
    'the dialog lists the text size change',
    /Text size[\s\S]*15[\s\S]*17/.test(dialogText),
    JSON.stringify(dialogText.slice(0, 300)),
  );
  check(
    'the dialog says the theme is missing',
    dialogText.includes('doesn\'t have the theme "Harbor"'),
  );
  check(
    'the dialog asks whether to keep the key for a changed address',
    dialogText.includes('Keep the key'),
  );
  check('the dialog says a new provider has no key', dialogText.includes('key is missing'));
  check('the dialog names the skipped setting', dialogText.includes('future'));
  check(
    'the dialog lists the Layout setting',
    dialogText.includes('Hide container toggle buttons'),
  );
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.waitForTimeout(400);
  const afterCancel = await settingsNow();
  check(
    'Cancel changes nothing',
    afterCancel.chat.textSize === 15 && (await providersNow()).length === 1,
  );

  // Review A re-check, finding 23: the key changes while the window is open; Import stops before saving anything.
  await input.setInputFiles({ name: 'mine.json', mimeType: 'application/json', buffer: changed });
  await dialog.waitFor();
  const macNow = (await providersNow()).find((p) => p.name === 'Mac');
  const rekeyed = await page.request.put(`${base}/api/providers/${macNow.id}`, {
    data: own('Mac', 'http://127.0.0.1:9', { key: 'another-secret-key' }),
  });
  check('the key changed elsewhere', rekeyed.ok(), String(rekeyed.status()));
  await dialog
    .getByRole('checkbox', { name: 'Keep the key' })
    .or(dialog.getByRole('switch', { name: 'Keep the key' }))
    .first()
    .click();
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await page.waitForTimeout(1200);
  const stopped = await settingsNow();
  check(
    'Import stops and says so when a key changed while the window was open',
    (await page.locator('body').innerText()).includes('changed while this window was open') &&
      stopped.chat.textSize === 15 &&
      (await providersNow()).length === 1 &&
      (await providersNow())[0].address === 'http://127.0.0.1:9',
  );
  await page.screenshot({ path: '/tmp/import-changed.png' });
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.waitForTimeout(300);

  // Import, keeping the key.
  await input.setInputFiles({ name: 'mine.json', mimeType: 'application/json', buffer: changed });
  await dialog.waitFor();
  await dialog
    .getByRole('checkbox', { name: 'Keep the key' })
    .or(dialog.getByRole('switch', { name: 'Keep the key' }))
    .first()
    .click();
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await page.waitForTimeout(1200);
  const after = await settingsNow();
  check('Import changes the settings in the file', after.chat.textSize === 17);
  check(
    'Import keeps every other setting',
    after.notifications.agentFailed === original.notifications.agentFailed,
  );
  const providers = await providersNow();
  const mac = providers.find((p) => p.name === 'Mac');
  check(
    'the provider with the same name is replaced, keeps its key and takes the numbers from the file',
    mac?.address === 'http://127.0.0.1:10' &&
      mac?.hasKey === true &&
      mac?.modelLimits?.qwen?.contextWindow === 32768,
    JSON.stringify(mac),
  );
  check(
    'a new provider is added without a key',
    providers.some((p) => p.name === 'Laptop' && !p.hasKey),
  );
  const layout = (await json(page.request.get(base + '/api/bootstrap'))).layout;
  check('the Layout setting is changed', layout.hideContainerToggleButtons === true);

  // A file that isn't a settings file is refused, saying so.
  await openGeneral().catch(() => {});
  await input.setInputFiles({
    name: 'other.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"hello":1}'),
  });
  const refusal = page.getByRole('dialog', { name: "Can't import this file" });
  await refusal.waitFor({ timeout: 5000 }).catch(() => {});
  check(
    'a file that is not a settings file is refused',
    (await refusal.innerText().catch(() => '')).includes('not a Sink settings file'),
  );
  await refusal
    .getByRole('button', { name: 'OK' })
    .click()
    .catch(() => {});
} catch (err) {
  failed += 1;
  console.log('FAIL crashed', err?.message ?? err);
} finally {
  if (original) {
    await page.request
      .patch(base + '/api/settings', { data: { chat: { textSize: original.chat.textSize } } })
      .catch(() => {});
  }
  for (const p of await providersNow().catch(() => []))
    await page.request.delete(`${base}/api/providers/${p.id}`).catch(() => {});
  await page.request.post(base + '/api/layout/reset', { data: {} }).catch(() => {});
  await setHideToggles(false).catch(() => {});
  await browser.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
