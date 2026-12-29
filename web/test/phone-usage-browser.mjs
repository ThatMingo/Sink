// Usage on the phone (owner, 2026-12-28): the three-dot menu has Usage under Server Stats, with the Usage Panel's cards.
// Nothing signed in, a sign-in with its limits and tokens, a provider with tokens only, Refresh, and no connection.
//   SINK_FAKE_PLAN_USAGE=47,92 SINK_FAKE_USAGE_STEP_MS=20 node --import tsx server/test/fake-server.ts /tmp/fk 3091
//   SINK_URL=http://127.0.0.1:3091 node web/test/phone-usage-browser.mjs   (a fresh folder each time)
// Screenshots go to SINK_SCREENSHOTS (default /tmp/phone-usage).
import { mkdir } from 'node:fs/promises';

const { chromium, devices, request } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SINK_SCREENSHOTS ?? '/tmp/phone-usage';
await mkdir(shots, { recursive: true });
let checks = 0;
let failed = 0;
const check = (name, ok, what = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name}: ${JSON.stringify(what)}`);
  }
};
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
  args: ['--no-sandbox'],
});
const server = await request.newContext();
const call = async (path, method = 'GET', data) => {
  const answer = await server.fetch(`${base}/api${path}`, { method, data });
  if (!answer.ok()) throw new Error(`${method} ${path}: ${await answer.text()}`);
  return answer.json();
};

/** Opens Usage from the chat's three-dot menu on one phone, runs `look`, and checks the page had no errors. */
async function onPhone(model, colorScheme, look, chat = 'usage one') {
  const at = `${model}, ${colorScheme}`;
  const context = await browser.newContext({
    ...devices[model],
    colorScheme,
    reducedMotion: 'reduce',
    storageState: await server.storageState(),
  });
  context.setDefaultTimeout(15_000);
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(base);
    // A project is folded until the phone opened it once.
    await page
      .getByRole('button', { name: /demo-project/, expanded: false })
      .first()
      .tap();
    await page.locator('.sink-phone-tree-session').getByText(chat, { exact: true }).first().tap();
    const shot = (name) =>
      page.screenshot({
        path: `${shots}/${model.toLowerCase().replaceAll(' ', '-')}-${colorScheme}-${name}.png`,
      });
    const dialog = page.getByRole('dialog', { name: 'Usage' });
    const open = async () => {
      await page.getByRole('button', { name: 'More views' }).tap();
      const menu = page.getByRole('menu', { name: 'More views' });
      const items = await menu.getByRole('menuitem').allTextContents();
      check(
        `${at}: Usage is under Server Stats`,
        items.indexOf('Usage') === items.indexOf('Server Stats') + 1,
        items,
      );
      await shot('menu');
      await menu.getByRole('menuitem', { name: 'Usage' }).tap();
      await dialog.waitFor();
    };
    await look({ at, page, dialog, open, shot });
    check(`${at}: no page errors`, !errors.length, errors);
  } finally {
    await context.close();
  }
}
const fits = async (at, dialog) =>
  check(
    `${at}: nothing scrolls sideways`,
    await dialog
      .locator('.sink-phone-readonly-scroll')
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );

/** Asks Sink what it knows until `ready` says it is there. */
const usageWhen = async (what, ready) => {
  for (let i = 0; i < 80; i += 1) {
    if (ready((await call('/usage')).sources)) return;
    await new Promise((done) => setTimeout(done, 250));
  }
  throw new Error(`Usage never had ${what}`);
};

try {
  await call('/auth/login', 'POST', {
    username: 'admin',
    password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123',
  });
  const { projects } = await call('/projects');
  const projectId = projects.find((p) => p.name === 'demo-project').id;

  // Nothing signed in, nothing used: it says what to do, and where.
  await call('/sessions', 'POST', { projectId, harnessId: 'pi', text: 'hello' });
  await onPhone(
    'iPhone 15',
    'light',
    async ({ at, dialog, open, shot }) => {
      await open();
      await dialog.getByText('No subscriptions yet').waitFor();
      check(
        `${at}: it names Phone Settings, and a computer for the rest`,
        /Phone Settings → Harnesses and models.*on a computer/s.test(await dialog.innerText()),
        await dialog.innerText(),
      );
      await fits(at, dialog);
      await shot('empty');
    },
    'hello',
  );

  // Claude Code signs in and works, and a Codex chat uses a provider's model.
  await call('/harnesses/claude/sign-in', 'POST', { action: 'start' });
  await call('/harnesses/claude/sign-in', 'POST', { action: 'code', code: 'good-code' });
  // Tokens belong to an account, so the chat starts once Sink knows which one signed in.
  await usageWhen('the account', (sources) => sources[0]?.account);
  const { providers } = await call('/providers');
  const litellm = providers.find((p) => p.name === 'LiteLLM');
  await call('/sessions', 'POST', {
    projectId,
    harnessId: 'claude',
    text: 'usage one',
    model: 'sink-signin/sonnet',
  });
  await call('/sessions', 'POST', {
    projectId,
    harnessId: 'codex',
    text: 'usage',
    model: `sink-${litellm.id}/demo`,
  });
  await usageWhen(
    'both cards with tokens',
    (sources) => sources.length === 2 && sources.every((s) => s.tokens?.length),
  );
  const before = await call('/bootstrap');

  for (const [model, colorScheme] of [
    ['iPhone SE', 'light'],
    ['iPhone 15', 'dark'],
    ['iPhone 15 Pro Max', 'light'],
    ['iPhone 15 landscape', 'dark'],
  ]) {
    await onPhone(model, colorScheme, async ({ at, page, dialog, open, shot }) => {
      let asked = 0;
      page.on('request', (r) => {
        if (r.url().endsWith('/api/usage/refresh')) asked += 1;
      });
      await open();
      const claude = dialog.locator('[data-sink-usage-source="sign-in:claude"]');
      await claude.getByText('47%', { exact: true }).waitFor();
      check(`${at}: opening asks once`, asked === 1, asked);
      const words = await claude.innerText();
      check(`${at}: who is signed in`, /you@example\.com · plus · Claude Code/.test(words), words);
      check(`${at}: the 5-hour limit`, /5-hour limit\s*47%/.test(words), words);
      check(`${at}: the weekly limit`, /Weekly limit\s*92%/.test(words), words);
      check(
        `${at}: what the tokens are made of, without pointing`,
        /Tokens today\s*[\d.]+[kM]\s*.* new input, .* output/.test(words),
        words,
      );
      const box = await dialog.locator('[data-sink-usage-source^="provider:"]').innerText();
      check(
        `${at}: a provider without a plan shows its tokens only`,
        /LiteLLM/.test(box) && /Tokens today/.test(box) && !/limit|service/.test(box),
        box,
      );
      await fits(at, dialog);
      await shot('usage');

      const refresh = dialog.getByRole('button', { name: 'Refresh' });
      const size = await refresh.boundingBox();
      check(
        `${at}: Refresh is big enough for a thumb`,
        size.width >= 44 && size.height >= 44,
        size,
      );
      const answer = page.waitForResponse((r) => r.url().endsWith('/api/usage/refresh'));
      await refresh.tap();
      await answer;
      check(`${at}: Refresh asks again`, asked === 2, asked);

      // Sink can't be reached: the numbers stay and it says so; opened again, it never says "No subscriptions".
      await page.route('**/api/usage**', (route) => route.abort());
      await dialog.getByRole('button', { name: 'Refresh' }).tap();
      await dialog.getByText('Could not refresh Usage. These are the last numbers.').waitFor();
      check(`${at}: the last numbers stay`, await claude.isVisible());
      await dialog.getByRole('button', { name: 'Back' }).tap();
      await dialog.waitFor({ state: 'hidden' });
      await open();
      await dialog.getByText('Could not load Usage').waitFor();
      await page.unroute('**/api/usage**');
      await dialog.getByRole('button', { name: 'Retry' }).tap();
      await claude.waitFor();
    });
  }
  const after = await call('/bootstrap');
  check(
    "the computer's layout and settings stay as they were",
    JSON.stringify([before.layout, before.settings]) ===
      JSON.stringify([after.layout, after.settings]),
  );
} catch (error) {
  failed += 1;
  console.log('FAIL crashed', error?.message ?? error);
} finally {
  await server.dispose();
  await browser.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
