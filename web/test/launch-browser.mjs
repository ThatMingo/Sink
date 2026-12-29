// Opening Sink never leaves an empty screen (issue #157): whatever is slow, lost or broken, the page says so and
// offers a way on. Needs a running fake server (SINK_URL) with a built web/dist. Chromium with iPhone emulation.
import assert from 'node:assert/strict';

const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const COLORS = { light: 'rgb(247, 247, 247)', dark: 'rgb(10, 10, 10)' };
let passed = 0;
const check = (name, ok, detail = '') => {
  assert.ok(ok, `${name} ${detail}`);
  passed += 1;
};

const first = await browser.newContext();
const login = await first.request.post(`${base}/api/auth/login`, {
  data: { username: 'admin', password: 'test-pass-secret-123' },
});
assert.ok(login.ok(), 'sign in');
const storageState = await first.storageState();

async function open(colorScheme, prepare, device = devices['iPhone 15']) {
  const context = await browser.newContext({ ...device, colorScheme, storageState });
  const page = await context.newPage();
  await prepare?.(page);
  await page.goto(base, { waitUntil: 'commit' });
  return page;
}
const program = '**/assets/index-*.js';
const styles = '**/assets/index-*.css';
/** What the browser has really drawn, not only what stands in the page. */
const drawn = (page) =>
  page.waitForFunction(
    () => performance.getEntriesByName('first-contentful-paint').length > 0,
    null,
    {
      timeout: 5000,
    },
  );

async function waiting(colorScheme, file) {
  // The first try never gets an answer; the next one does.
  let holding = true;
  const page = await open(colorScheme, (p) =>
    p.route(file, (route) => (holding ? undefined : route.continue())),
  );
  const name = `${file} on its way, ${colorScheme}`;
  await drawn(page);
  check(`${name}: says it loads`, await page.getByText('Loading Sink…').isVisible());
  const color = await page
    .locator('#sink-launch')
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  check(`${name}: color`, color === COLORS[colorScheme], color);
  const again = page.getByRole('button', { name: 'Try again' });
  check(`${name}: no button yet`, !(await again.isVisible()));
  await again.waitFor({ timeout: 12_000 });
  check(`${name}: says it is slow`, await page.getByText('taking long to load').isVisible());
  holding = false;
  await again.click();
  await page.getByRole('heading', { name: 'Sink', exact: true }).waitFor();
  check(`${name}: Try again opens Sink`, (await page.locator('#sink-launch').count()) === 0);
  await page.context().close();
}

async function lost(colorScheme, name, answer) {
  const page = await open(colorScheme, (p) => p.route(program, answer));
  await page.getByText('A part of Sink did not load: index-').waitFor();
  check(
    `${name}, ${colorScheme}`,
    await page.getByRole('button', { name: 'Try again' }).isVisible(),
  );
  await page.context().close();
}

async function broken(device, name) {
  // An answer no screen can draw: an error outside every Panel.
  const page = await open(
    'light',
    (p) =>
      p.route('**/api/bootstrap', async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, json: { ...(await response.json()), projects: [null] } });
      }),
    device,
  );
  await page.getByText('Sink’s screen stopped').waitFor();
  await page.unroute('**/api/bootstrap');
  await page.getByRole('button', { name: 'Reload Sink' }).click();
  await page.getByText('Sink’s screen stopped').waitFor({ state: 'detached' });
  check(`an error in the screen, ${name}`, true);
  await page.context().close();
}

/** Until the first list has arrived, nothing may say that there are no projects (the owner, 2026-12-26). */
async function listOnItsWay(device, name) {
  let answer;
  const held = new Promise((resolve) => (answer = resolve));
  let refuse = true;
  const page = await open(
    'light',
    async (p) => {
      await p.addInitScript(() => {
        window.said = new Set();
        const look = () => {
          for (const m of document.body?.innerText.match(
            /no projects?\b.*|open or create a project.*/gi,
          ) ?? [])
            window.said.add(m);
          requestAnimationFrame(look);
        };
        look();
      });
      await p.route('**/api/bootstrap', async (route) => {
        await held;
        if (refuse) await route.fulfill({ status: 500, json: { error: 'The disk is asleep.' } });
        else await route.continue();
      });
    },
    device,
  );
  await page.waitForTimeout(1500);
  check(`${name}: says it loads`, await page.getByText('Loading Sink…').isVisible());
  answer();
  await page.getByText('The disk is asleep.').waitFor();
  check(`${name}: says when it did not load`, true);
  refuse = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByText('demo-project').first().waitFor();
  const said = await page.evaluate(() => [...window.said]);
  check(`${name}: never said there are no projects`, said.length === 0, said.join(' | '));
  await page.context().close();
}

async function normal() {
  const page = await open('light');
  await page.getByRole('heading', { name: 'Sink', exact: true }).waitFor();
  check(
    'a normal start takes the launch screen away',
    (await page.locator('#sink-launch').count()) === 0,
  );
  await page.evaluate(() => {
    const image = new Image();
    image.src = '/api/nothing-here.png';
    document.body.append(image);
  });
  await page.waitForTimeout(500);
  check('later errors bring nothing back', !(await page.getByText('did not load').isVisible()));
  check(
    'fonts still load',
    await page.evaluate(async () => (await document.fonts.load('14px Inter')).length > 0),
  );
  await page.context().close();
}

try {
  const gone = async (route) =>
    route.fulfill({ response: await route.fetch({ url: `${base}/assets/index-old.js` }) });
  await Promise.all([
    ...['light', 'dark'].flatMap((scheme) => [
      waiting(scheme, styles),
      waiting(scheme, program),
      lost(scheme, 'the program was lost on the way', (route) => route.abort()),
      lost(scheme, 'the program of an older build', gone),
    ]),
    listOnItsWay(devices['iPhone 15'], 'phone'),
    listOnItsWay({ viewport: { width: 1400, height: 900 } }, 'desktop'),
    broken(devices['iPhone 15'], 'phone'),
    broken({ viewport: { width: 1400, height: 900 } }, 'desktop'),
    normal(),
  ]);
  console.log(`launch: ${passed} checks passed`);
} finally {
  await browser.close();
}
