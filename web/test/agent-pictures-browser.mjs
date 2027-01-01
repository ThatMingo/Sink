// The pictures of an agent in the Chat: one it looked at shows when its step is opened, is fetched only then, and opens
// large; one that is gone leaves its line. Those it made show under its reply, also from /tmp, and a link to one there
// opens it (CHAT.md, "Pictures from agents"). On the desktop and the phone.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/agent-pictures-browser.mjs
// SHOTS: a folder for screenshots.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const { createDefaultLayoutState } = await import(
  new URL('../../shared/dist/index.js', import.meta.url).href
);
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS;
let checks = 0;
let failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`);
};
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);
const desktop = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: shots ? 2 : 1,
});
const call = async (url, options = {}) => {
  const res = await desktop.request.fetch(`${base}/api${url}`, { method: 'POST', ...options });
  if (!res.ok()) throw new Error(`${url}: ${await res.text()}`);
  return res.json();
};

let projectId = null;
let sessionId = null;
try {
  await call('/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
  const { project } = await call('/projects', {
    data: { mode: 'new', name: `Agent pictures ${Date.now()}` },
  });
  projectId = project.id;
  const { session } = await call('/sessions', {
    data: { projectId, harnessId: 'claude', text: 'look at the picture' },
  });
  await call('/bootstrap', { method: 'GET' }).then(({ layout }) =>
    call('/layout', {
      method: 'PUT',
      data: {
        layout: {
          ...createDefaultLayoutState(),
          activeProjectId: projectId,
          activeSessionId: session.id,
        },
        baseRevision: layout.revision,
        saveId: `ap${Date.now()}`,
      },
    }),
  );

  sessionId = session.id;
  const outside = path.join(os.tmpdir(), `sink-fake-${session.id}`);
  const ended = async () =>
    !(await call(`/sessions/${session.id}`, { method: 'GET' })).session.activeTurnId;
  for (let i = 0; i < 50 && !(await ended()); i += 1) await new Promise((r) => setTimeout(r, 100));
  fs.rmSync(path.join(outside, 'gone.png'));

  const look = async (page, where, press) => {
    page.setDefaultTimeout(8000);
    const asked = [];
    page.on('request', (r) => r.url().includes('/pictures/') && asked.push(r.url()));
    await page.goto(where === 'desktop' ? base : `${base}/?phone-session=${session.id}`);
    await page.getByText('The sun is there.').first().waitFor();
    const made = page.locator('[data-turn-pictures]');
    await made.getByText(/^Changed or deleted since: .*gone\.png$/).waitFor();
    const names = await made
      .getByRole('img')
      .evaluateAll((all) =>
        Promise.all(
          all.map((el) =>
            el.decode().then(() => `${el.alt} ${el.clientWidth > 99 && el.clientHeight > 99}`),
          ),
        ),
      );
    check(
      `${where}: the pictures it made, not the one it only looked at`,
      names.join() === 'logo.svg true,night.png true',
      names.join(),
    );
    if (shots) await page.screenshot({ path: path.join(shots, `made-${where}.png`) });
    await press(page.locator('[data-sink-file-href]').filter({ hasText: 'a shot' }));
    const linked = page.getByRole('dialog', { name: 'night.png' });
    await linked.getByRole('img').waitFor();
    check(`${where}: a link to one in /tmp opens it`, true);
    await press(linked.getByRole('button', { name: 'Close preview' }));
    await linked.waitFor({ state: 'detached' });
    await press(made.getByRole('img', { name: 'logo.svg' }));
    const logo = page.getByRole('dialog', { name: 'logo.svg' }).getByRole('img');
    await logo.waitFor();
    check(`${where}: an SVG opens large`, (await logo.boundingBox()).width > 250);
    check(
      `${where}: the SVG's address is not Sink's own`,
      (await logo.getAttribute('src')).startsWith('data:'),
    );
    check(`${where}: no script of an SVG runs`, (await page.title()) !== 'ran');
    await press(page.getByRole('button', { name: 'Close preview' }));
    // The work folds when the turn is done.
    const row = page.locator('[data-step-id] button').first();
    if (!(await row.isVisible())) await press(page.locator('[data-work] > button').first());
    await row.waitFor();
    check(
      `${where}: nothing is fetched while the step is closed`,
      !asked.some((url) => url.includes('/steps/')),
    );
    await press(row);
    const small = page.locator('[data-step-id]').getByRole('img', { name: 'title-screen.png' });
    await page
      .locator('[data-step-id]')
      .getByText(/^The title screen\s\[Picture: PNG, \d+ KB\]$/)
      .waitFor();
    check(
      `${where}: one picture, and the line of the one that is gone`,
      (await small.count()) === 1,
    );
    const box = await small.evaluate(async (el) => {
      await el.decode();
      const { width, height } = el.getBoundingClientRect();
      return { width, height, loaded: el.naturalWidth };
    });
    check(
      `${where}: it shows small and whole`,
      box.loaded === 480 && box.width <= 260 && Math.abs(box.width / box.height - 1.6) < 0.02,
      JSON.stringify(box),
    );
    if (shots) await page.screenshot({ path: path.join(shots, `step-${where}.png`) });
    await press(small);
    const large = page.getByRole('dialog', { name: 'title-screen.png' });
    await large.getByRole('img').waitFor();
    const wide = (await large.getByRole('img').boundingBox()).width;
    check(`${where}: it opens large`, wide > box.width, `${wide}`);
    await press(large.getByRole('button', { name: 'Close preview' }));
    await large.waitFor({ state: 'detached' });
  };
  await look(await desktop.newPage(), 'desktop', (at) => at.click());
  const phone = await browser.newContext({
    ...devices['iPhone 15'],
    storageState: await desktop.storageState(),
  });
  await look(await phone.newPage(), 'phone', (at) => at.tap());
} catch (err) {
  check('the test ran to its end', false, err instanceof Error ? err.message : String(err));
} finally {
  if (projectId) await desktop.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  await browser.close();
  for (const name of fs.readdirSync(os.tmpdir()))
    if (name === `sink-fake-${sessionId}`)
      fs.rmSync(path.join(os.tmpdir(), name), { recursive: true });
}
console.log(`Agent pictures: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
