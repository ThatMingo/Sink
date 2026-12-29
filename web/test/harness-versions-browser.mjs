// Settings → Harnesses (HARNESSES.md): a harness newer than the version Sink was tested with says "Tested up to …" in
// its card's details, quietly: no warning. The fake Sink's dsh says it is version 1.2.3. The phone's own Settings show no harness versions.
// Run against a fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/harness-versions-browser.mjs
import fs from 'node:fs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/harness-versions-shots';
fs.mkdirSync(shots, { recursive: true });
let failed = 0;
const check = (name, ok, info = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${ok ? '' : info}`);
};

async function openHarnesses(page) {
  const { origin } = new URL(base);
  const answer = await page.request.post(`${base}/api/auth/login`, {
    headers: { origin },
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
  if (!answer.ok()) throw new Error(`Sign in: ${await answer.text()}`);
  await page.goto(base);
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Harnesses', exact: true }).first().click();
}

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await openHarnesses(page);
await page.getByRole('button', { name: 'Expand dsh' }).click();
const line = page.getByText(/Tested up to \d/);
await line.waitFor({ timeout: 10_000 }).catch(() => undefined);
check('the card says it once', (await line.count()) === 1);
check('no "untested" warning', (await page.getByText(/untested/i).count()) === 0);
await page.screenshot({ path: `${shots}/tested-up-to.png` });
await browser.close();
process.exit(failed ? 1 : 0);
