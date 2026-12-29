// Settings → Network (SETTINGS.md "Network"): there only where Sink runs its own internet gateway; allow and remove
// addresses, refuse wrong ones, keep them after a reload.
// Needs a fake Sink with it:   SINK_FAKE_NETWORK=on node --import tsx server/test/fake-server.ts /tmp/net 3091
// and, for the last check, one without: SINK_PLAIN_URL=http://127.0.0.1:3101 (left out: that check is skipped).
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const plain = process.env.SINK_PLAIN_URL;
const shots = process.env.SHOTS_DIR ?? '/tmp/network-shots';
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
const errors = [];

async function openSettings(url, viewport = { width: 1440, height: 900 }) {
  const page = await (await browser.newContext({ viewport })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(url);
  await page.locator('#sink-login-username').fill('admin');
  await page.locator('input[type=password]').fill('test-pass-secret-123');
  await page.locator('button[type=submit]').click();
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Storage', exact: true }).first().waitFor();
  return page;
}
const section = (page) => page.getByRole('button', { name: 'Network', exact: true });

try {
  const page = await openSettings(base);
  await section(page).first().click();
  await page.getByText('Internet for agents').waitFor();
  const field = page.getByLabel('Address to allow');
  const allow = page.getByRole('button', { name: 'Allow', exact: true });
  const row = (address) => page.locator(`[data-sink-network-allowed="${address}"]`);
  check('it runs', await page.getByText('Running', { exact: true }).isVisible());
  check('says the server address is not set', await page.getByText('Not set').isVisible());
  check('nothing allowed yet', await page.getByText('None: agents reach only').isVisible());
  check('Allow waits for an address', await allow.isDisabled());

  await field.fill('nas.home');
  await allow.click();
  check('an address without a port is refused', await page.getByText('Add the port').isVisible());
  await field.fill('127.0.0.1:3001');
  await field.press('Enter');
  check("Sink's own box is refused", await page.getByText("Sink's own box").isVisible());

  await field.fill('http://192.168.1.20:8000/v1');
  await field.press('Enter');
  await row('192.168.1.20:8000').waitFor();
  check('the field is empty again', (await field.inputValue()) === '');
  await field.fill('nas.home:5000');
  await allow.click();
  await row('nas.home:5000').waitFor();
  await field.fill('192.168.1.20:8000');
  await allow.click();
  check('the same one twice is refused', await page.getByText('is allowed already').isVisible());
  await page.screenshot({ path: `${shots}/network.png` });

  await row('nas.home:5000').getByRole('button', { name: 'Remove' }).click();
  await row('nas.home:5000').waitFor({ state: 'detached' });
  await page.reload();
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await section(page).first().click();
  await row('192.168.1.20:8000').waitFor();
  check('kept after a reload, the removed one gone', (await row('nas.home:5000').count()) === 0);
  await row('192.168.1.20:8000').getByRole('button', { name: 'Remove' }).click();
  await page.getByText('None: agents reach only').waitFor();

  await page
    .getByPlaceholder(/Search/)
    .first()
    .fill('firewall');
  check('search finds it', await page.getByText('Allowed addresses').first().isVisible());

  if (plain) {
    const other = await openSettings(plain);
    check('not there without an internet gateway', (await section(other).count()) === 0);
  }
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (err) {
  failed += 1;
  console.log('FAIL crashed', err?.message ?? err);
} finally {
  await browser.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
