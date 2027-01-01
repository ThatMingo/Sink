// Phone Settings: Chat (steps, thinking, wrap code), Model machines, and General (Stop all running work, Restart
// Workspace, the signed-in devices, the version). All of it is Sink's own settings, the same as on the computer.
//   SINK_FAKE_PACKAGES=on node --import tsx server/test/fake-server.ts /tmp/fk 3091   (fresh folder)
//   SINK_URL=http://127.0.0.1:3091 node web/test/phone-settings-more-browser.mjs
// Screenshots go to SINK_SCREENSHOTS (default /tmp/phone-settings-more).
import { mkdir } from 'node:fs/promises';

const { chromium, devices, request } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SINK_SCREENSHOTS ?? '/tmp/phone-settings-more';
await mkdir(shots, { recursive: true });
const failures = [];
let checks = 0;
const check = (name, ok, what = '') => {
  checks += 1;
  if (!ok) {
    failures.push(name);
    console.log(`FAIL ${name}: ${JSON.stringify(what)}`);
  }
};
const login = { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' };
const signIn = (client) => client.post(base + '/api/auth/login', { data: login });
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);

try {
  for (const [model, colorScheme] of [
    ['iPhone SE', 'light'],
    ['iPhone 15', 'dark'],
    ['iPhone 15 landscape', 'light'],
  ]) {
    const at = `${model}, ${colorScheme}`;
    const other = await request.newContext();
    await signIn(other);
    const context = await browser.newContext({
      ...devices[model],
      colorScheme,
      reducedMotion: 'reduce',
    });
    context.setDefaultTimeout(10_000);
    await signIn(context.request);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(base);
    const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' });
    const chat = async () =>
      (await (await context.request.get(base + '/api/settings')).json()).chat;
    const until = async (name, look) => {
      for (let i = 0; i < 60; i += 1) {
        if (await look()) return check(name, true);
        await page.waitForTimeout(50);
      }
      check(name, false, await chat());
    };
    const shot = (name) =>
      page.screenshot({
        path: `${shots}/${model.toLowerCase().replaceAll(' ', '-')}-${colorScheme}-${name}.png`,
      });
    const fits = async (name) =>
      check(
        `${at}: ${name} doesn't scroll sideways`,
        await page
          .locator('.sink-phone-settings-content')
          .evaluate((el) => el.scrollWidth <= el.clientWidth),
      );

    await button('Phone Settings').click();
    await button('Chat').click();
    const before = await chat();
    await button(/^Steps while working/).click();
    await button('All').click();
    await until(`${at}: steps while working saved`, async () => {
      return (await chat()).stepsWhileWorking === 'all';
    });
    await button(/^Steps while working.*All/).waitFor();
    await button(/^Steps after turn/).click();
    await button('All').click();
    await until(`${at}: steps after turn saved`, async () => {
      return (await chat()).stepsAfterTurn === 'all';
    });
    await button(/^Thinking open.*While thinking/).click();
    await button('Never').click();
    await until(`${at}: thinking open saved`, async () => (await chat()).thinkingOpen === 'never');
    await button(/^Thinking open.*Never/).waitFor();
    for (const [label, key] of [
      ['Open failed steps', 'failedStepsOpen'],
      ['Wrap code', 'codeWrap'],
    ]) {
      await page.getByRole('switch', { name: label }).click();
      await until(`${at}: ${label} saved`, async () => (await chat())[key] === !before[key]);
    }
    await fits('Chat');
    await shot('chat');
    await context.request.patch(base + '/api/settings', { data: { chat: before } });
    await page.locator('[role=switch][aria-label="Wrap code"][aria-checked=false]').waitFor();
    check(`${at}: a change on the computer shows`, true);
    await button('Back').click();

    await button('Harnesses and models').click();
    const machine = page.locator('.sink-phone-settings-row').filter({ hasText: /LiteLLM.*Online/ });
    await machine.waitFor();
    check(`${at}: the model machine is online`, true);
    await fits('Harnesses and models');
    await machine.scrollIntoViewIfNeeded();
    await shot('machines');
    await button('Back').click();

    await button('General').click();
    // The fake agents' box names no build.
    await page
      .getByText('0.1.0-fake (a development copy). Workspace: it hasn’t answered yet.', {
        exact: true,
      })
      .waitFor();
    await page.getByText('This phone', { exact: true }).waitFor();
    await fits('General');
    await shot('general');
    await button('Restart Workspace').click();
    const restart = page.getByRole('dialog', { name: 'Restart Workspace?' });
    await restart.waitFor();
    await restart.getByRole('button', { name: 'Cancel' }).click();
    await restart.waitFor({ state: 'detached' });

    // Something runs: the question names it, and Stop all work ends it.
    const post = async (path, data) =>
      (await context.request.post(base + '/api' + path, { data })).json();
    const { project } = await post('/projects', { mode: 'new', name: `phone-${Date.now()}` });
    await post('/run/start', { projectId: project.id, command: 'sleep 300' });
    // Start answers a moment (under 0.1 s) before the Workspace lists the program.
    await until(`${at}: the program is listed`, async () => {
      const work = await (await context.request.get(base + '/api/running-work')).json();
      return work.programs?.some((program) => program.name.includes('sleep 300'));
    });
    await button('Stop all running work').click();
    const stop = page.getByRole('dialog', { name: 'Stop all running work?' });
    await stop.getByText('sleep 300').waitFor();
    const sizes = await stop
      .getByRole('button')
      .evaluateAll((all) => all.map((el) => el.getBoundingClientRect().height));
    check(
      `${at}: the question's buttons are 44 tall`,
      sizes.every((h) => h >= 44),
      sizes,
    );
    const bounds = await stop.evaluate((el) => {
      const { left, right } = el.getBoundingClientRect();
      return { left, right, width: innerWidth };
    });
    check(`${at}: the question fits`, bounds.left >= 0 && bounds.right <= bounds.width, bounds);
    await shot('stop');
    await stop.getByRole('button', { name: 'Stop all work' }).click();
    await stop.waitFor({ state: 'detached' });
    const work = await (await context.request.get(base + '/api/running-work')).json();
    check(`${at}: nothing runs any more`, work.programs?.length === 0, work.programs);

    check(`${at}: the other device is signed in`, (await other.get(base + '/api/settings')).ok());
    await button('Sign out other devices').click();
    await button('Sign out other devices').waitFor({ state: 'detached' });
    check(
      `${at}: the other device is signed out`,
      (await other.get(base + '/api/settings')).status() === 401,
    );
    check(`${at}: this phone stays signed in`, (await chat()) !== undefined);
    check(`${at}: no page errors`, errors.length === 0, errors);
    await context.close();
    await other.dispose();
  }
} catch (error) {
  failures.push(error.message);
  console.log('FAIL', error.message);
} finally {
  await browser.close();
}
console.log(`${checks} checks, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
