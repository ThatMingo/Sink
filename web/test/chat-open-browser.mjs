// Opening a chat with many photos (owner's report, 2026-12-25): it says that it loads instead of "Empty session", only
// the photos near the view are fetched, and scrolling up to older ones doesn't move the text.
// Run against a fresh fake Sink: node --import tsx server/test/fake-server.ts /tmp/fk 3091
// then SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=/tmp/fk/projects node web/test/chat-open-browser.mjs
import zlib from 'node:zlib';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const COUNT = 24;
let failed = 0;
const check = (name, ok, info = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`);
};

/** A one-colour PNG, as wide and high as a photo. */
function png(width, height, shade) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 0, 0, 0, 0], 8);
  const rows = Buffer.alloc((width + 1) * height, shade);
  for (let y = 0; y < height; y += 1) rows[y * (width + 1)] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head),
    chunk('IDAT', zlib.deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const api = ctx.request;
const json = async (res) => {
  if (!res.ok()) throw new Error(`${res.url()}: ${res.status()} ${await res.text()}`);
  return res.json();
};
await json(
  await api.post(`${base}/api/auth/login`, {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  }),
);
const { project } = await json(
  await api.post(`${base}/api/projects`, { data: { mode: 'new', name: `photos-${Date.now()}` } }),
);
const photo = async (i) => {
  const { attachment } = await json(
    await api.post(`${base}/api/attachments`, {
      multipart: {
        file: { name: `IMG_${i}.png`, mimeType: 'image/png', buffer: png(1200, 900, 40 + i * 8) },
      },
    }),
  );
  return attachment;
};
const quiet = async (id) => {
  for (;;) {
    const { session } = await json(await api.get(`${base}/api/sessions/${id}`));
    if (!session.activeTurnId) return;
    await new Promise((r) => setTimeout(r, 50));
  }
};
const chat = async (text, attachments) =>
  (
    await json(
      await api.post(`${base}/api/sessions`, {
        data: { projectId: project.id, harnessId: 'claude', text, attachments },
      }),
    )
  ).session.id;
const other = await chat('other chat', []);
const photos = await chat('photo chat', [await photo(0)]);
await quiet(other);
await quiet(photos);
for (let i = 1; i < COUNT; i += 1) {
  await json(
    await api.post(`${base}/api/sessions/${photos}/turns`, {
      data: { text: `photo ${i}`, attachments: [await photo(i)] },
    }),
  );
  await quiet(photos);
}

const page = await ctx.newPage();
await page.goto(base);
// In the list, not the breadcrumb: that names the project too.
const list = page.locator('[aria-label="Projects and sessions"]');
const row = (name) => list.getByText(name, { exact: true }).first();
await row(project.name).waitFor();
if (!(await row('other chat').isVisible())) await row(project.name).click();
await row('other chat').click();
await page.locator('[data-turn-id]').first().waitFor();

const fetched = new Set();
page.on('request', (r) => {
  if (r.url().includes('/api/attachments/')) fetched.add(r.url());
});
let letGo;
const held = new Promise((r) => (letGo = r));
await page.route(`**/api/sessions/${photos}`, async (route) => {
  await held;
  await route.continue();
});
await row('photo chat').click();
await page.waitForTimeout(400);
check('says that the chat loads', await page.getByText('Loading chat…').isVisible());
check('never calls it empty', !(await page.getByText('Empty session').isVisible()));
letGo();
await page
  .locator(`[data-turn-id]`)
  .nth(COUNT - 1)
  .waitFor();
await page.waitForTimeout(1000);
check('all messages are there', (await page.locator('[data-turn-id]').count()) >= COUNT);
check('photos near the end are fetched', fetched.size > 0, `${fetched.size}`);
check('the older ones are not', fetched.size < COUNT / 2, `${fetched.size} of ${COUNT}`);
const look = () =>
  page.evaluate(() => {
    const box = [...document.querySelectorAll('div')]
      .filter((d) => getComputedStyle(d).overflowY === 'auto' && d.querySelector('[data-turn-id]'))
      .at(-1);
    const imgs = [...box.querySelectorAll('img[alt^="IMG_"]')];
    return {
      height: box.scrollHeight,
      end: Math.round(box.scrollHeight - box.scrollTop - box.clientHeight),
      shown: imgs.filter((i) => i.complete && i.naturalWidth > 0).length,
      room: Math.min(...imgs.map((i) => i.getBoundingClientRect().height)),
    };
  });
const before = await look();
check('it opens at the end', before.end <= 2, `${before.end}px`);
check('waiting photos keep their room', before.room > 150, `${before.room}px`);
await page.mouse.move(850, 400);
for (let i = 0; i < 40; i += 1) {
  await page.mouse.wheel(0, -400);
  await page.waitForTimeout(60);
}
await page.waitForTimeout(500);
const after = await look();
check('scrolling up fetches the rest', after.shown === COUNT, `${after.shown} of ${COUNT}`);
await browser.close();
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
