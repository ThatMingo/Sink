// Settings → Providers (PROVIDERS.md; going public, step 3): Add provider (Cloud with ready-made services and
// Custom, or Your own server with formats), status and what answered, models with context sizes, Add model by name,
// the key hidden with a show button, the key question when an address changes, plain-text errors without the key,
// Server Stats on an own server, order, Remove asks first, and the LiteLLM that the server named.
// Replaces the old Settings → Inference test.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/providers-browser.mjs
// Starts a small stand-in model server on 127.0.0.1:${FAKE_MODEL_PORT:-3097}.
import http from 'node:http';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const modelPort = Number(process.env.FAKE_MODEL_PORT ?? 3097);
const modelBase = `http://127.0.0.1:${modelPort}`;
const shots = process.env.SHOTS_DIR ?? '/tmp/providers-shots';
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};

const seenKeys = [];
const fake = http.createServer((req, res) => {
  const send = (code, body) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const url = req.url ?? '';
  seenKeys.push(req.headers.authorization ?? null);
  if (url.startsWith('/locked/'))
    return req.headers.authorization === 'Bearer open-sesame'
      ? send(200, { data: [{ id: 'm1' }] })
      : // A server that repeats the key in its error: Sink must never show it, and shows HTML as text.
        send(401, { error: `<b>Bad key</b> ${req.headers.authorization ?? ''}` });
  if (url.startsWith('/moved/'))
    return res.writeHead(302, { location: `${modelBase}/v1/models` }).end();
  if (url === '/v1/models')
    return send(200, {
      data: [
        { id: 'qwen', max_model_len: 32768 },
        { id: 'gemma', context_length: 8192 },
        // Not a chat model, in oMLX's words: never counted and never shown.
        { id: 'whisper-large-v3', model_type: 'audio_stt' },
      ],
    });
  if (url === '/v1/responses') return send(400, { error: 'missing input' });
  if (url === '/metrics') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    return res.end('# TYPE tokens counter\ntokens_total 3\n');
  }
  if (url === '/api/status') return send(200, { active_requests: 0, loaded_models: ['qwen'] });
  send(404, {});
});
await new Promise((r) => fake.listen(modelPort, '127.0.0.1', r));

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const card = (name) => page.locator(`[data-sink-provider="${name}"]`);
const statusOf = async (name) => {
  await card(name).locator('[data-sink-provider-status]').first().waitFor();
  for (let i = 0; i < 40; i++) {
    const s = await card(name)
      .locator('[data-sink-provider-status]')
      .getAttribute('data-sink-provider-status');
    if (s !== 'checking') return s;
    await page.waitForTimeout(200);
  }
  return 'checking';
};
const newCard = () => page.locator('[data-sink-provider-new]');
const field = (label, where = newCard()) => where.getByLabel(label, { exact: true });
const tab = (name) => newCard().getByRole('tab', { name, exact: true });
const openAdd = () =>
  page.getByRole('button', { name: 'Add provider', exact: true }).first().click();
const addOwn = async ({ name, address, key, formats = ['OpenAI-compatible'] }) => {
  await openAdd();
  await tab('Your own server').click();
  await field('Name').fill(name);
  await field('Address').fill(address);
  if (key) await field('Key').fill(key);
  for (const f of ['OpenAI-compatible', 'Anthropic', 'Ollama']) {
    const box = newCard().getByRole('checkbox', { name: f, exact: true });
    if (((await box.getAttribute('aria-checked')) === 'true') !== formats.includes(f))
      await box.click();
  }
  await newCard().getByRole('button', { name: 'Add provider', exact: true }).click();
  await page.waitForTimeout(600);
};
const expand = async (name) => {
  const b = card(name).getByRole('button', { name: `Expand ${name}`, exact: true });
  if (await b.isVisible()) await b.click();
  await page.waitForTimeout(200);
};
/** Types into a field of an open card and presses Enter (fields save at once). */
const setField = async (name, label, value) => {
  const f = card(name).getByLabel(label, { exact: true });
  await f.fill(value);
  await f.press('Enter');
  await page.waitForTimeout(700);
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
  for (const p of (await (await page.request.get(base + '/api/providers')).json()).providers)
    if (p.name !== 'LiteLLM') await page.request.delete(`${base}/api/providers/${p.id}`);
  await page.reload();
  await main.waitFor();
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Providers', exact: true }).first().click();
  await page.locator('[data-sink-provider]').first().waitFor();
  check(
    'Providers has no Restore defaults',
    !(await page.getByRole('button', { name: 'Restore defaults', exact: true }).isVisible()),
  );

  // The LiteLLM that the server named is a provider like any other: its key is on its card, and Remove asks first.
  const lite = page.locator('[data-sink-provider]').first();
  const liteName = await lite.getAttribute('data-sink-provider');
  check('the LiteLLM provider shows', liteName === 'LiteLLM', String(liteName));
  await expand(liteName);
  const liteKey = lite.getByLabel('Key', { exact: true });
  check(
    'its key is on its card, hidden',
    (await liteKey.getAttribute('placeholder')) === '••••••••••••' &&
      (await lite.getByRole('button', { name: 'Remove key', exact: true }).isVisible()),
  );
  check(
    'its fields sit on the popup surface (DESIGN.md: a field in a card)',
    (await lite.locator('.sink-field-box').first().getAttribute('data-surface')) === 'popup',
  );
  await page.screenshot({ path: `${shots}/litellm-open.png` });
  await lite.getByRole('button', { name: 'Remove provider', exact: true }).click();
  await page
    .getByRole('dialog', { name: `Remove ${liteName}?` })
    .getByRole('button', { name: 'Cancel' })
    .click();

  // Add provider → Cloud: ready-made services fill the address; a custom address must be https.
  await openAdd();
  check('Cloud is the first choice', (await tab('Cloud').getAttribute('aria-selected')) === 'true');
  // Review A, finding 12: a key typed for one service never goes along to another.
  await tab('Anthropic').click();
  await field('Key').fill('sk-ant-typed-for-anthropic');
  await tab('OpenRouter').click();
  check(
    'picking another service clears the key typed for the first',
    (await field('Key').inputValue()) === '',
  );
  check(
    'a ready-made service fills its address',
    (await field('Address').inputValue()) === 'https://openrouter.ai/api/v1' &&
      (await field('Name').inputValue()) === 'OpenRouter',
  );
  await tab('Custom').click();
  await field('Name').fill('Plain');
  await field('Address').fill('http://api.example.com/v1');
  await newCard().getByRole('button', { name: 'Add provider', exact: true }).click();
  await page.waitForTimeout(400);
  check(
    'a cloud address must start with https',
    (
      await newCard()
        .getByRole('alert')
        .innerText()
        .catch(() => '')
    ).includes('https://'),
  );
  await page.screenshot({ path: `${shots}/add-cloud.png` });
  // Review A re-check, finding 12: a key typed for one address isn't sent to another typed afterwards.
  await field('Address').fill('https://a.example.com/v1');
  await field('Key').fill('sk-typed-for-a');
  await field('Address').fill('https://b.example.com/v1');
  await field('Address').press('Tab');
  await page.waitForTimeout(200);
  check(
    'changing the address to another computer clears the key typed for the first',
    (await field('Key').inputValue()) === '' &&
      (await newCard().innerText()).includes(
        'The address changed: enter the key for this address.',
      ),
  );
  await page.screenshot({ path: `${shots}/add-address-changed.png` });
  await field('Key').fill('sk-typed-for-b');
  await field('Address').fill('https://b.example.com/v2');
  await field('Address').press('Tab');
  check(
    'a new path on the same computer keeps the key',
    (await field('Key').inputValue()) === 'sk-typed-for-b',
  );
  await newCard().getByRole('button', { name: 'Cancel', exact: true }).click();

  // Your own server: status, models with context sizes, what answered.
  await addOwn({ name: 'Box', address: modelBase, key: 'box-key' });
  check('a working own server says Online', (await statusOf('Box')) === 'online');
  check('it counts its models', (await card('Box').innerText()).includes('2 models'));
  await expand('Box');
  // Owner's Mac test: what answered and the model list are folded under Details, closed at first, so the card's
  // buttons stay in reach.
  check(
    'Details is closed at first',
    (await card('Box').locator('[data-sink-provider-details]').count()) === 0 &&
      (await card('Box').locator('[data-sink-provider-model]').count()) === 0,
  );
  check(
    'Remove provider shows without opening Details',
    await card('Box').getByRole('button', { name: 'Remove provider', exact: true }).isVisible(),
  );
  await card('Box').locator('[data-sink-provider-details-toggle]').click();
  const details = card('Box').locator('[data-sink-provider-details]');
  check(
    'the model list shows with context sizes',
    (await details.innerText()).includes('qwen') &&
      (await details.innerText()).includes('32K context'),
  );
  const answer = (what) => card('Box').locator(`[data-sink-provider-answer="${what}"]`).innerText();
  check(
    'what answered: model list found at the asked address',
    (await answer('Model list (OpenAI-compatible)')).includes('found') &&
      (await answer('Model list (OpenAI-compatible)')).includes(`${modelBase}/v1/models`),
  );
  check(
    'what answered: Responses API found',
    (await answer('Responses API (Codex)')).includes('found'),
  );
  check(
    'what answered: no live numbers while Server Stats is off',
    (await card('Box').locator('[data-sink-provider-answer="Live numbers"]').count()) === 0,
  );

  // Add model by name.
  await card('Box').getByLabel('Add model by name', { exact: true }).fill('hidden-model');
  await card('Box').getByRole('button', { name: 'Add model by name', exact: true }).click();
  await page.waitForTimeout(1200);
  check(
    'a model added by name shows, marked',
    (
      await card('Box')
        .locator('[data-sink-provider-model="hidden-model"]')
        .innerText()
        .catch(() => '')
    ).includes('added by name'),
  );
  // Review A, finding 18: a name that can't be kept says why, and stays in the field.
  const tooLong = 'x'.repeat(201);
  await card('Box').getByLabel('Add model by name', { exact: true }).fill(tooLong);
  await card('Box').getByRole('button', { name: 'Add model by name', exact: true }).click();
  await page.waitForTimeout(800);
  check(
    'a too-long model name says why and stays in the field',
    (await card('Box').innerText()).includes('at most 200 characters') &&
      (await card('Box').getByLabel('Add model by name', { exact: true }).inputValue()) === tooLong,
  );
  await card('Box').getByLabel('Add model by name', { exact: true }).fill('');
  // Review A, finding 20: Refresh in the header, as PROVIDERS.md names it, checks again.
  const refresh = page.getByRole('button', { name: 'Refresh', exact: true }).first();
  check('the header has Refresh', await refresh.isVisible());
  await refresh.click();
  check('Refresh checks again', (await statusOf('Box')) === 'online');
  await page.screenshot({ path: `${shots}/details.png` });

  check(
    'a model the server names as speech to text is not shown',
    !(await card('Box').innerText()).includes('whisper'),
  );

  // A server that refuses the key: its own words, as plain text, without the key.
  await addOwn({ name: 'Locked', address: `${modelBase}/locked`, key: 'wrong-key-123' });
  check('a refused key says Key refused', (await statusOf('Locked')) === 'key_refused');
  const lockedText = await card('Locked').innerText();
  check(
    'the error shows as plain text without the key',
    lockedText.includes('<b>Bad key</b>') && !lockedText.includes('wrong-key-123'),
    lockedText,
  );

  // A redirect is never followed, so the key never goes along one.
  seenKeys.length = 0;
  await addOwn({ name: 'Moved', address: `${modelBase}/moved/v1`, key: 'moved-key' });
  await statusOf('Moved');
  await expand('Moved');
  await card('Moved').locator('[data-sink-provider-details-toggle]').click();
  check(
    'a redirect shows as redirected',
    (
      await card('Moved')
        .locator('[data-sink-provider-answer="Model list (OpenAI-compatible)"]')
        .innerText()
    ).includes('redirected'),
  );
  const movedCalls = seenKeys.filter((k) => k === 'Bearer moved-key').length;
  check(
    'nothing followed the redirect',
    !(await card('Moved').innerText()).includes('qwen'),
    String(movedCalls),
  );

  // An own server off.
  await addOwn({ name: 'Off', address: `http://127.0.0.1:${modelPort + 1}` });
  check('a server that is off says Not running', (await statusOf('Off')) === 'not_running');
  await page.screenshot({ path: `${shots}/list.png` });

  // Review A re-check, finding 19: adding a provider asks it once, not twice; a key replaced in another window is
  // checked here too.
  seenKeys.length = 0;
  await addOwn({ name: 'Once', address: modelBase, key: 'once-key' });
  await statusOf('Once');
  await page.waitForTimeout(1500);
  const onceCalls = seenKeys.filter((k) => k === 'Bearer once-key').length;
  // One check of an OpenAI-compatible own server asks two addresses: the model list and Responses (live numbers only
  // while Server Stats is on, step 12).
  check('adding a provider checks it once', onceCalls === 2, String(onceCalls));
  const once = (await (await page.request.get(base + '/api/providers')).json()).providers.find(
    (p) => p.name === 'Once',
  );
  seenKeys.length = 0;
  await page.request.put(`${base}/api/providers/${once.id}`, {
    data: {
      name: 'Once',
      type: 'own',
      formats: ['openai'],
      address: modelBase,
      key: 'once-key-2',
    },
  });
  await page.waitForTimeout(2000);
  const rekeyed = seenKeys.filter((k) => k === 'Bearer once-key-2').length;
  check('a key changed in another window starts one check here', rekeyed === 2, String(rekeyed));
  // Review A re-check 2, finding 12: a key typed into a saved card is never saved for another computer that the
  // provider moved to in another window.
  await expand('Once');
  const onceKey = () => card('Once').getByLabel('Key', { exact: true });
  await onceKey().fill('typed-for-the-old-computer');
  await page.request.put(`${base}/api/providers/${once.id}`, {
    data: {
      name: 'Once',
      type: 'own',
      formats: ['openai'],
      address: `http://127.0.0.1:${modelPort + 2}`,
      key: null,
    },
  });
  await page.waitForTimeout(1500);
  check(
    'a key typed for the old computer empties when another window moves the provider',
    (await onceKey().inputValue()) === '' &&
      (await card('Once').innerText()).includes('The address moved to another computer'),
  );
  check(
    'the open card shows the address the other window saved',
    (await card('Once').getByLabel('Address', { exact: true }).inputValue()) ===
      `http://127.0.0.1:${modelPort + 2}`,
  );
  await page.screenshot({ path: `${shots}/saved-card-moved.png` });
  await onceKey().press('Tab');
  await page.waitForTimeout(500);
  const afterMove = (await (await page.request.get(base + '/api/providers')).json()).providers.find(
    (p) => p.name === 'Once',
  );
  check('leaving the field saves no key', afterMove.hasKey === false);
  await page.request.delete(`${base}/api/providers/${once.id}`);
  await page.waitForTimeout(800);

  // The key shows hidden, with a show button after its field; it is never in the settings.
  const keyField = () => card('Box').getByLabel('Key', { exact: true });
  check(
    'the key shows hidden',
    (await keyField().inputValue()) === '' &&
      (await keyField().getAttribute('type')) === 'password',
  );
  await card('Box').getByRole('button', { name: 'Show key' }).click();
  await page.waitForTimeout(300);
  check('Show key shows it', (await keyField().inputValue()) === 'box-key');
  await card('Box').getByRole('button', { name: 'Hide key' }).click();
  const settingsJson = JSON.stringify(
    await (await page.request.get(base + '/api/settings')).json(),
  );
  check(
    'the settings never hold a key',
    !settingsJson.includes('box-key') && !settingsJson.includes('wrong-key-123'),
  );

  // A new key, saved with Enter, fixes the refused one.
  await expand('Locked');
  await setField('Locked', 'Key', 'open-sesame');
  check('a right key makes it Online', (await statusOf('Locked')) === 'online');
  check(
    'the key field empties after saving',
    (await card('Locked').getByLabel('Key', { exact: true }).inputValue()) === '',
  );

  // A changed address asks about the key.
  await setField('Box', 'Address', `http://localhost:${modelPort}`);
  const ask = page.getByRole('dialog', { name: 'Keep the key?' });
  await ask.waitFor({ timeout: 3000 }).catch(() => {});
  check('a new address asks whether to keep the key', await ask.isVisible());
  await page.screenshot({ path: `${shots}/keep-key.png` });
  await ask.getByRole('button', { name: 'Keep key', exact: true }).click();
  await page.waitForTimeout(800);
  check(
    'Keep key saves the new address with the key',
    (await card('Box').innerText()).includes(`http://localhost:${modelPort}`) &&
      (await statusOf('Box')) === 'online',
  );

  // Server Stats on an own server: it shows in Server Stats' list.
  await card('Box').getByRole('switch', { name: 'Server Stats' }).click();
  await page.waitForTimeout(600);
  const statsOn = (await (await page.request.get(base + '/api/providers')).json()).providers.find(
    (p) => p.name === 'Box',
  ).stats;
  check('Server Stats On is saved on the provider', statsOn !== undefined, JSON.stringify(statsOn));
  const boxId = (await (await page.request.get(base + '/api/providers')).json()).providers.find(
    (p) => p.name === 'Box',
  ).id;
  const boxCheck = await (await page.request.get(`${base}/api/providers/${boxId}/check`)).json();
  check(
    'what answered: live numbers found once Server Stats is on',
    boxCheck.answers.some((a) => a.what === 'Live numbers' && a.result === 'found'),
    JSON.stringify(boxCheck.answers.map((a) => [a.what, a.result])),
  );

  // Order, and Remove asks first.
  await expand('Off');
  await card('Off').getByRole('button', { name: 'Move Off up' }).click();
  await page.waitForTimeout(400);
  const order = await page
    .locator('[data-sink-provider]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-sink-provider')));
  check(
    'Move up changes the order',
    JSON.stringify(order) === JSON.stringify(['LiteLLM', 'Box', 'Locked', 'Off', 'Moved']),
    JSON.stringify(order),
  );
  await card('Moved').getByRole('button', { name: 'Remove provider', exact: true }).click();
  check('Remove asks first', await page.getByText('Sink forgets its key').isVisible());
  await page
    .getByRole('dialog', { name: 'Remove Moved?' })
    .getByRole('button', { name: 'Remove', exact: true })
    .click();
  await page.waitForTimeout(500);
  check('Remove removes it', (await card('Moved').count()) === 0);

  // A server that wants a key, and none was typed.
  await addOwn({ name: 'Keyless', address: `${modelBase}/locked` });
  check('a missing key says Key missing', (await statusOf('Keyless')) === 'key_missing');
  check('in words', (await card('Keyless').innerText()).includes('Key missing'));
  await page.screenshot({ path: `${shots}/key-missing.png` });

  await page.reload();
  await main.waitFor();
  const kept = (await (await page.request.get(base + '/api/providers')).json()).providers.map(
    (p) => p.name,
  );
  check(
    'providers stay after a reload',
    JSON.stringify(kept) === JSON.stringify(['LiteLLM', 'Box', 'Locked', 'Off', 'Keyless']),
    JSON.stringify(kept),
  );
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (err) {
  failed += 1;
  console.log('FAIL crashed', err?.message ?? err);
  await page.screenshot({ path: `${shots}/crash.png` }).catch(() => {});
} finally {
  // Leave the fake Sink as it was.
  const left = await page.request
    .get(base + '/api/providers')
    .then((r) => r.json())
    .catch(() => ({ providers: [] }));
  for (const p of left.providers ?? [])
    if (p.name !== 'LiteLLM')
      await page.request.delete(`${base}/api/providers/${p.id}`).catch(() => {});
  await browser.close();
  fake.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
