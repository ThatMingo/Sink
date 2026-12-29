// A message whose answer got lost is not sent twice, and a draft or a reply that isn't saved says so (reliability audit
// 2026-12-26, findings 6, 7 and 13). The server is a normal fake one; the page's requests are cut or refused here.
//   node --import tsx server/test/fake-server.ts /tmp/fk 3091   (fresh folder)
//   SINK_URL=http://127.0.0.1:3091 node web/test/unconfirmed-send-browser.mjs
// Screenshots go to /tmp/unconfirmed-*.png.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);
const context = await browser.newContext({ viewport: { width: 1500, height: 950 } });
const page = await context.newPage();
const tag = Date.now() % 100000;
const box = page.locator('[data-sink-composer-input]').first();
const turnsWith = async (text) => {
  const { sessions } = await (await context.request.get(`${base}/api/bootstrap`)).json();
  let count = 0;
  for (const s of sessions) {
    const { turns, session } = await (
      await context.request.get(`${base}/api/sessions/${s.id}`)
    ).json();
    count += turns.filter((t) => t.userMessage.text === text).length;
    count += session.queuedMessages.filter((q) => q.text === text).length;
  }
  return count;
};
/** The next request to this address reaches Sink, and its answer gets lost. */
const loseAnswer = (address) =>
  page.route(
    address,
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
const sendTwice = async (text, address) => {
  await loseAnswer(address);
  await box.fill(text);
  await box.press('Enter');
  await page.getByText('Sink did not confirm this message').waitFor();
  assert.equal(await box.inputValue(), text, 'the text is back');
  await page.screenshot({ path: `/tmp/unconfirmed-${address.split('/').at(-1)}.png` });
  await box.press('Enter');
  await page.waitForFunction(
    () => document.querySelector('[data-sink-composer-input]')?.value === '',
  );
  await page.getByText('Sink did not confirm this message').waitFor({ state: 'detached' });
  assert.equal(await turnsWith(text), 1, `${text}: taken once`);
};

try {
  await page.goto(base);
  await page.locator('input').nth(0).fill('admin');
  await page.locator('input[type=password]').fill('test-pass-secret-123');
  await page.keyboard.press('Enter');
  await box.waitFor();

  await sendTwice(`new chat ${tag}`, '**/api/sessions');
  await page.getByText(`Fake answer to: new chat ${tag}`).first().waitFor();
  await sendTwice(`same chat ${tag}`, '**/turns');
  await page.waitForTimeout(3000);
  // The same words again, on purpose, are a new message.
  await box.fill(`same chat ${tag}`);
  await box.press('Enter');
  await page.waitForTimeout(3000);
  assert.equal(await turnsWith(`same chat ${tag}`), 2, 'sent on purpose: a second message');
  await box.fill('long');
  await box.press('Enter');
  await page.waitForTimeout(1500);
  await sendTwice(`queued ${tag}`, '**/queue');

  // A draft the server can't save.
  await page.route('**/draft', (route) =>
    route.fulfill({
      status: 507,
      json: { error: "Sink couldn't save this, because the disk that holds Sink's data is full." },
    }),
  );
  await box.fill('typed while full');
  await page.getByText('This draft is not saved yet').waitFor();
  await page.screenshot({ path: '/tmp/unconfirmed-draft.png' });
  let asked = false;
  page.once('dialog', (d) => {
    asked = d.type() === 'beforeunload';
    void d.dismiss();
  });
  await page.close({ runBeforeUnload: true });
  await new Promise((r) => setTimeout(r, 1000));
  assert.ok(asked && !page.isClosed(), 'the browser asks before the page closes');
  await page.unroute('**/draft');
  await page.getByText('This draft is not saved yet').waitFor({ state: 'detached' });

  // A reply Sink could not save yet, on the computer and on a phone.
  for (const [name, options] of [
    ['desktop', { viewport: { width: 1500, height: 950 } }],
    ['phone', { viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true }],
  ]) {
    const other = await browser.newContext({
      ...options,
      storageState: await context.storageState(),
    });
    const p = await other.newPage();
    await p.route(/\/api\/sessions\/[^/]+(\?.*)?$/, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      const body = await res.json();
      for (const t of body.turns ?? []) t.notSaved = "the disk that holds Sink's data is full";
      return route.fulfill({ response: res, json: body });
    });
    await p.goto(base);
    if (name === 'phone') await p.getByText(`new chat ${tag}`).first().click();
    await p.getByText('This reply is not saved yet').first().waitFor();
    await p.screenshot({ path: `/tmp/unconfirmed-reply-${name}.png` });
    await other.close();
  }
  console.log('unconfirmed-send: all passed');
} catch (err) {
  await page.screenshot({ path: '/tmp/unconfirmed-failed.png' }).catch(() => {});
  console.error(err);
  process.exitCode = 1;
} finally {
  await browser.close();
}
