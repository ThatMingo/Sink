// Scrolling a chat on the phone while a reply is being written (owner's bug, 2026-12-28: it jumped back again and
// again). At every new word Sink put the view back where it had last seen it, and a chat that glides is further by then.
// Here the chat moves a bit with every picture, as a glide does, and must never go the other way. Older messages that
// come in above, and coming back to a chat, still keep the place.
// Run against a fresh fake Sink: SINK_FAKE_WORD_MS=150 node --import tsx server/test/fake-server.ts /tmp/fk 3091
// then SINK_URL=http://127.0.0.1:3091 node web/test/phone-glide-browser.mjs (after npm run build)
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${ok ? '' : JSON.stringify(info)}`);
};
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);

/**
 * In the page: moves the chat by `step` with each picture (less than 0 is up), as a finger or a glide does, and looks
 * how the turn in view then really moved. `own` counts the times Sink itself put the view somewhere.
 */
const glide = async (box, { step, pictures }) => {
  const native = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
  const out = { pictures: 0, wrong: [], own: 0, words: 0 };
  Object.defineProperty(box, 'scrollTop', {
    configurable: true,
    get: () => native.get.call(box),
    set: (top) => {
      out.own += 1;
      native.set.call(box, top);
    },
  });
  const words = new MutationObserver(() => (out.words += 1));
  words.observe(box, { subtree: true, childList: true, characterData: true });
  const middle = box.getBoundingClientRect().top + box.clientHeight / 2;
  const inView = () =>
    [...box.querySelectorAll('[data-turn-box]')].find(
      (row) => row.getBoundingClientRect().bottom > middle,
    );
  while (out.pictures < pictures) {
    const row = inView();
    const before = row.getBoundingClientRect().top;
    native.set.call(box, native.get.call(box) + step);
    await new Promise((r) => requestAnimationFrame(r));
    const by = Math.round(before - row.getBoundingClientRect().top);
    if (Math.abs(by - step) > 1) out.wrong.push(by);
    out.pictures += 1;
  }
  words.disconnect();
  delete box.scrollTop;
  return out;
};

try {
  const ctx = await browser.newContext({ ...devices['iPhone 15'] });
  ctx.setDefaultTimeout(15000);
  const { request } = ctx;
  await request.post(base + '/api/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
  const boot = await (await request.get(base + '/api/bootstrap')).json();
  const projectId = boot.projects.find((p) => p.name === 'demo-project').id;
  const post = async (path, data) => {
    const answer = await request.post(base + path, { data });
    if (!answer.ok()) throw new Error(`${path}: ${await answer.text()}`);
    return answer.json();
  };
  const id = (await post('/api/sessions', { projectId, harnessId: 'claude', text: 'files one' }))
    .session.id;
  const chat = async () => (await request.get(`${base}/api/sessions/${id}`)).json();
  while (!(await chat()).turns.at(-1)?.completedAt) await new Promise((r) => setTimeout(r, 100));

  const page = await ctx.newPage();
  // The first turn many times over: the newest 20 at once, and 12 older ones when the chat comes near its top.
  let olderAsked = 0;
  await page.route(`**/api/sessions/${id}?*`, async (route) => {
    const url = new URL(route.request().url());
    const older = url.searchParams.has('before');
    url.searchParams.delete('before');
    const response = await route.fetch({ url: url.href });
    const json = await response.json();
    const copy = (from, n) =>
      Array.from({ length: n }, (_, i) => ({
        ...json.turns[0],
        id: `old-${from + i}`,
        answerText: `Answer ${from + i}. ${'A line of an older answer. '.repeat(20)}`,
      }));
    if (older) olderAsked += 1;
    json.turns = older ? copy(0, 12) : [...copy(12, 20), ...json.turns];
    json.olderBefore = older ? null : 'old-12';
    await route.fulfill({ response, json });
  });
  const open = async () => {
    const row = page
      .locator('.sink-phone-tree-session')
      .getByText('files one', { exact: true })
      .first();
    await page.waitForTimeout(1000);
    if (!(await row.count()))
      await page.getByRole('button', { name: 'demo-project', exact: true }).first().click();
    await row.click();
    await page.locator('[data-turn-box="old-31"]').waitFor();
    await page.waitForTimeout(500);
  };
  await page.goto(base);
  await open();
  const box = page.locator('.sink-phone-transcript');
  const say = async () => {
    await post(`/api/sessions/${id}/turns`, { text: 'resumes please', mode: 'queue' });
    await page.getByText('I asked the geometry').last().waitFor();
  };
  const smooth = (name, r) => {
    check(`${name}: words came in meanwhile`, r.words > 5, r);
    check(`${name}: it moves only as the finger does`, r.wrong.length === 0, r);
  };

  await say();
  await box.dispatchEvent('wheel', { deltaY: -10 });
  const up = await box.evaluate(glide, { step: -8, pictures: 120 });
  smooth('Gliding up', up);
  check('Gliding up: Sink leaves the view alone', up.own === 0, up);
  const down = await box.evaluate(glide, { step: 5, pictures: 90 });
  smooth('Gliding down', down);
  check('Gliding down: Sink leaves the view alone', down.own === 0, down);

  // Near the top the older messages come in above, and what is being read goes on from where it was.
  await box.evaluate((el) => (el.scrollTop = 700));
  const top = await box.evaluate(glide, { step: -5, pictures: 160 });
  check('Older messages came in', olderAsked === 1, olderAsked);
  await page.locator('[data-turn-box="old-0"]').waitFor({ state: 'attached' });
  smooth('Older messages', top);

  // Back to the projects and into the chat again: the same place.
  const place = () =>
    page
      .locator('[data-turn-box="old-12"]')
      .evaluate((el) => Math.round(el.getBoundingClientRect().top));
  const left = await place();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await open();
  const back = await place();
  check('Coming back: the same place', Math.abs(back - left) <= 1, { left, back });
} catch (error) {
  check('the test ran to its end', false, String(error));
} finally {
  await browser.close();
}
console.log(`Gliding on the phone: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
