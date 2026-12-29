// Settings → Providers, a server's Numbers key (LOCAL-MODELS.md): a server that starts its models at ports of their own
// (as llama-swap does) with a model that wants a key. The row shows only on such a server's card; None sends nothing,
// and each choice brings the numbers or says what to check.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/numbers-key-browser.mjs
// Screenshots go to ${SHOTS:-/tmp/numbers-key}.
import fs from 'node:fs';
import http from 'node:http';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS ?? '/tmp/numbers-key';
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

const listen = async (answer) => {
  const server = http.createServer(answer);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, port: server.address().port };
};
let modelKey = 'one-key-for-both';
const seen = [];
const model = await listen((req, res) => {
  seen.push(req.headers.authorization ?? null);
  const ok = req.headers.authorization === `Bearer ${modelKey}`;
  res.writeHead(ok ? 200 : 401, { 'content-type': ok ? 'text/plain' : 'application/json' });
  res.end(ok ? 'strata:live_tok_s 41\n' : '{"error":{"message":"missing or wrong API key"}}');
});
const running = JSON.stringify({
  running: [{ model: 'qwen', state: 'ready', proxy: `http://localhost:${model.port}` }],
});
const swap = await listen((req, res) => {
  const body =
    req.url === '/metrics'
      ? 'llamaswap_memory_used_bytes 5\n'
      : req.url === '/running'
        ? running
        : '';
  res.writeHead(body ? 200 : 404);
  res.end(body || 'not found');
});
const plain = await listen((req, res) => {
  res.writeHead(req.url === '/metrics' ? 200 : 404);
  res.end(req.url === '/metrics' ? 'vllm:num_requests_running 1\n' : 'not found');
});

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({
  viewport: { width: 1440, height: 1000 },
  deviceScaleFactor: 2,
});
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
const card = (name) => page.locator(`[data-sink-provider="${name}"]`);
const add = async (name, port, stats = {}) =>
  (
    await (
      await page.request.post(`${base}/api/providers`, {
        data: {
          name,
          type: 'own',
          formats: [],
          address: `http://127.0.0.1:${port}`,
          key: 'one-key-for-both',
          stats,
        },
      })
    ).json()
  ).provider;
const numbers = async (p) =>
  (await page.request.get(`${base}/api/providers/${p.id}/numbers`)).json();
const saved = () =>
  page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes('/providers/'));

try {
  await page.goto(base);
  const settings = page.getByRole('button', { name: 'Settings', exact: true }).first();
  await page.locator('input[type="password"]').or(settings).first().waitFor();
  if (await page.locator('input[type="password"]').count()) {
    await page.locator('input').first().fill('admin');
    await page.locator('input[type="password"]').fill('test-pass-secret-123');
    await page.locator('input[type="password"]').press('Enter');
  }
  await settings.waitFor();
  const many = await add('Swap box', swap.port);
  await add('Plain box', plain.port);
  await add('Other port', plain.port, { numbersAddress: `http://127.0.0.1:${model.port}/metrics` });

  await settings.click();
  await page.getByRole('button', { name: 'Providers', exact: true }).first().click();
  const row = (name) => card(name).getByText('Numbers key', { exact: true });
  await card('Plain box').getByRole('button', { name: 'Expand Plain box' }).click();
  await page.waitForTimeout(1500);
  check(
    'a server with all its numbers at its own port has no such row',
    !(await row('Plain box').count()),
  );
  await card('Plain box').getByRole('button', { name: 'Collapse Plain box' }).click();
  await card('Other port').getByRole('button', { name: 'Expand Other port' }).click();
  check('a typed address at another port has the row', await row('Other port').isVisible());
  await card('Other port').getByRole('button', { name: 'Collapse Other port' }).click();

  await card('Swap box').getByRole('button', { name: 'Expand Swap box' }).click();
  await row('Swap box').waitFor();
  const none = await numbers(many);
  check('None: no key went out', seen.length > 0 && seen.every((k) => k === null));
  check('None: the message names the setting', /set Numbers key on/.test(none.notice), none.notice);
  await card('Swap box').scrollIntoViewIfNeeded();
  await card('Swap box').screenshot({ path: `${shots}/none.png` });

  const pick = async (name) => {
    const done = saved();
    await card('Swap box').getByText(name, { exact: true }).click();
    await done;
  };
  await pick("This server's key");
  const shared = await numbers(many);
  check(
    "This server's key: the numbers come",
    shared.fields['strata:live_tok_s'] === 41,
    shared.notice,
  );
  await page.waitForTimeout(300);
  await card('Swap box').screenshot({ path: `${shots}/server.png` });

  modelKey = 'only-for-the-model';
  const refused = await numbers(many);
  check(
    'a refused key says what to check',
    /Check Numbers key on/.test(refused.notice),
    refused.notice,
  );
  await pick('Its own key');
  const field = card('Swap box').getByRole('textbox', { name: 'Key for the numbers' });
  const fieldBox = (await field.count())
    ? field
    : card('Swap box').getByLabel('Key for the numbers');
  await fieldBox.first().fill(modelKey);
  const done = saved();
  await fieldBox.first().press('Enter');
  await done;
  await page.waitForTimeout(300);
  check('the key is not left in the field', (await fieldBox.first().inputValue()) === '');
  const own = await numbers(many);
  check('Its own key: the numbers come', own.fields['strata:live_tok_s'] === 41, own.notice);
  await card('Swap box').screenshot({ path: `${shots}/own.png` });

  // The other fields and the switch keep the choice.
  const stats = card('Swap box').getByRole('switch', { name: 'Server Stats' });
  for (const _ of [1, 2]) {
    const flipped = saved();
    await stats.click();
    await flipped;
  }
  await page.waitForTimeout(300);
  check('Off and On again keeps it', (await numbers(many)).fields['strata:live_tok_s'] === 41);
  await pick('None');
  seen.length = 0;
  await numbers(many);
  check('None again: no key goes out', seen.length > 0 && seen.every((k) => k === null));
  check('no page errors', errors.length === 0, errors.join('\n'));
} catch (err) {
  failed += 1;
  console.log('FAIL', err);
  await page.screenshot({ path: `${shots}/fail.png` });
} finally {
  await browser.close();
  for (const s of [model, swap, plain]) s.server.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
