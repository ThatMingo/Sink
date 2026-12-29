// Google's own format, the Gemini API (PROVIDERS.md "Formats"; owner's choice 2026-12-16, after spike S3): Settings →
// Providers offers it, the ready-made Google uses it, it can't go with another format on one provider, its models and
// sizes show, and Pi offers them by their own provider group and can pick one.
// Run against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/google-format-browser.mjs
// Starts a stand-in Gemini API on 127.0.0.1:${FAKE_MODEL_PORT:-3099}.
import http from 'node:http';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const modelPort = Number(process.env.FAKE_MODEL_PORT ?? 3099);
const shots = process.env.SHOTS_DIR ?? '/tmp/google-format-shots';
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};

const asked = [];
const fake = http.createServer((req, res) => {
  asked.push({ url: req.url, key: req.headers['x-goog-api-key'] ?? null });
  const send = (code, body) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (req.headers['x-goog-api-key'] !== 'gem-key-1')
    return send(400, { error: { code: 400, message: 'API key not valid.' } });
  if ((req.url ?? '').startsWith('/v1beta/models'))
    return send(200, {
      models: [
        {
          name: 'models/gemini-x-flash',
          inputTokenLimit: 1048576,
          outputTokenLimit: 65536,
          supportedGenerationMethods: ['generateContent'],
        },
        { name: 'models/text-embedding-9', supportedGenerationMethods: ['embedContent'] },
      ],
    });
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
const newCard = () => page.locator('[data-sink-provider-new]');
const box = (where, name) => where.getByRole('checkbox', { name, exact: true });
const ticked = async (b) => (await b.getAttribute('aria-checked')) === 'true';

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
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Providers', exact: true }).first().click();
  await page.locator('[data-sink-provider]').first().waitFor();

  // The ready-made Google: Google's own format at the Gemini API's address.
  await page.getByRole('button', { name: 'Add provider', exact: true }).first().click();
  await newCard().getByRole('tab', { name: 'Cloud', exact: true }).click();
  await newCard().getByText('Google', { exact: true }).first().click();
  await page.waitForTimeout(300);
  const cloudText = await newCard().innerText();
  check('ready-made Google: Google format', cloudText.includes('Google (Gemini API)'), cloudText);
  check(
    'ready-made Google: the Gemini API address',
    (await newCard().getByLabel('Address', { exact: true }).inputValue()) ===
      'https://generativelanguage.googleapis.com/v1beta',
  );
  await page.screenshot({ path: `${shots}/1-cloud-google.png` });

  // Your own server: Google's format is a box like the others.
  await newCard().getByRole('tab', { name: 'Your own server', exact: true }).click();
  await newCard().getByLabel('Name', { exact: true }).fill('Gemini box');
  await newCard()
    .getByLabel('Address', { exact: true })
    .fill(`http://127.0.0.1:${modelPort}/v1beta`);
  await newCard().getByLabel('Key', { exact: true }).fill('gem-key-1');
  // With OpenAI-compatible too, Sink says why not and adds nothing.
  await box(newCard(), 'Google (Gemini API)').click();
  check('OpenAI-compatible is ticked first', await ticked(box(newCard(), 'OpenAI-compatible')));
  await newCard().getByRole('button', { name: 'Add provider', exact: true }).click();
  await page.waitForTimeout(600);
  check(
    'Google with another format is refused, saying why',
    (await newCard().innerText()).includes('The Google format has its own address'),
    await newCard().innerText(),
  );
  await page.screenshot({ path: `${shots}/2-alone.png` });
  await box(newCard(), 'OpenAI-compatible').click();
  await newCard().getByRole('button', { name: 'Add provider', exact: true }).click();
  await page.waitForTimeout(1500);
  check('the Google-format server is added', await card('Gemini box').isVisible());
  const b = card('Gemini box').getByRole('button', { name: 'Expand Gemini box', exact: true });
  if (await b.isVisible()) await b.click();
  const details = card('Gemini box').getByRole('button', { name: /Details/ });
  if (await details.isVisible()) await details.click();
  await page.waitForTimeout(800);
  const answer = await card('Gemini box')
    .locator('[data-sink-provider-answer="Model list (Google)"]')
    .innerText();
  check(
    'its list is read the Gemini way',
    answer.includes(`http://127.0.0.1:${modelPort}/v1beta/models`),
    answer,
  );
  const text = await card('Gemini box').innerText();
  check('its chat model shows', text.includes('gemini-x-flash'), text);
  check('the embedding model does not', !text.includes('text-embedding-9'));
  check(
    'the key went in Google’s header',
    asked.some((a) => a.key === 'gem-key-1'),
  );
  await page.screenshot({ path: `${shots}/3-added.png` });

  // Pi offers the model in the provider's group and can pick it.
  const providers = (await (await page.request.get(`${base}/api/providers`)).json()).providers;
  const providerId = providers.find((p) => p.name === 'Gemini box')?.id;
  const projects = (await (await page.request.get(`${base}/api/projects`)).json()).projects;
  const projectId = projects.find((p) => p.name === 'demo-project')?.id;
  const session = (
    await (
      await page.request.post(`${base}/api/sessions`, {
        data: { projectId, harnessId: 'pi', text: 'google format hello' },
      })
    ).json()
  ).session;
  await page.keyboard.press('Escape');
  await page.reload();
  await main.waitFor();
  await page
    .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: 'demo-project' })
    .first()
    .click();
  await page
    .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: 'google format' })
    .first()
    .click();
  await page.waitForTimeout(1500);
  await page.locator('button.sink-pill[data-kind="picker"]').last().click();
  await page.locator('button.sink-pill[data-kind="dropdown"]').first().click();
  await page.getByRole('option').first().waitFor({ timeout: 5000 });
  const list = await page.getByRole('option').allInnerTexts();
  check(
    'Pi lists the Google model',
    list.some((t) => t.startsWith('gemini-x-flash')),
    JSON.stringify(list),
  );
  check('in the provider’s group', (await page.locator('body').innerText()).includes('Gemini box'));
  await page.screenshot({ path: `${shots}/4-pi-picker.png` });
  await page
    .getByRole('option', { name: /^gemini-x-flash/ })
    .first()
    .click();
  await page.waitForTimeout(800);
  const saved = (await (await page.request.get(`${base}/api/sessions/${session.id}`)).json())
    .session;
  check(
    'the chat keeps the provider and the model',
    saved?.model === `sink-${providerId}/gemini-x-flash`,
    JSON.stringify(saved?.model),
  );
  check('no page errors', errors.length === 0, errors.join('; '));
} catch (e) {
  failed += 1;
  console.log('FAIL exception', e);
  await page.screenshot({ path: `${shots}/error.png` }).catch(() => undefined);
} finally {
  await browser.close();
  fake.close();
}
console.log(`${checks - failed}/${checks} checks passed`);
process.exit(failed ? 1 : 0);
