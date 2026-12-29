// Soft edges (owner, 2026-12-28), part 2: menus, pickers, dialogs and the phone. The lists of the Sidebar, Settings and
// the Panels are in soft-edges-browser.mjs. Checks:
// - the message box's commands and files, a menu with many projects, Quick open and Add Panel fade where there is more;
//   the box around them keeps its ground, corners and size, and is not masked;
// - a row picked with the arrow keys stops clear of the fade, on the computer and the phone;
// - the phone's pages fade at the bottom only, the first page with a strip in its own color, gone at the end.
// Run against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 SINK_PROJECTS_DIR=<its folder>/projects node web/test/soft-edges-menus-browser.mjs
import fs from 'node:fs';
import path from 'node:path';
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const projects = process.env.SINK_PROJECTS_DIR ?? '/tmp/sink-fake/projects';
const shots = process.env.SHOTS_DIR;
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) failed += 1;
  if (!ok || process.env.VERBOSE)
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${JSON.stringify(info)}`);
};
const demo = path.join(projects, 'soft-menus');
fs.mkdirSync(demo, { recursive: true });
for (let i = 0; i < 60; i += 1) fs.writeFileSync(path.join(demo, `file-${i}.txt`), 'x\n');

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
/** How far a list fades, and what the box around it looks like. */
const look = (list) =>
  list.evaluate((el) => {
    const c = getComputedStyle(el);
    const box = getComputedStyle(el.parentElement);
    const px = (name) => parseFloat(c.getPropertyValue(name) || '0');
    const most = px('--soft-edge-most');
    return {
      room: el.scrollHeight - el.clientHeight,
      top: c.getPropertyValue('--soft-edge-start') ? 0 : Math.min(px('--soft-edge-top'), most),
      bottom: Math.min(px('--soft-edge-bottom'), most),
      masked: c.maskImage !== 'none',
      ground: c.backgroundColor === 'rgba(0, 0, 0, 0)',
      box: {
        ground: box.backgroundColor !== 'rgba(0, 0, 0, 0)',
        round: parseFloat(box.borderTopLeftRadius) > 0,
        masked: box.maskImage !== 'none',
      },
    };
  });
const fades = async (page, name, list, { box = true, topFades = true } = {}) => {
  await list.waitFor();
  await page.waitForTimeout(300);
  const go = async (to) => {
    await list.evaluate((el, w) => {
      el.scrollTop = w * (el.scrollHeight - el.clientHeight);
    }, to);
    await page.waitForTimeout(150);
    return look(list);
  };
  const top = await go(0);
  check(`${name}: has more than fits`, top.room > 45, top);
  check(
    `${name}: at the top only the bottom fades`,
    top.masked && !top.top && top.bottom === 20,
    top,
  );
  const mid = await go(0.5);
  check(
    `${name}: in the middle ${topFades ? 'both fade' : 'only the bottom fades'}`,
    mid.top === (topFades ? 20 : 0) && mid.bottom === 20,
    mid,
  );
  if (shots) await page.screenshot({ path: `${shots}/${name.replaceAll(' ', '-')}.png` });
  const end = await go(1);
  check(`${name}: at the end the bottom doesn't`, end.bottom === 0, end);
  if (box)
    check(
      `${name}: the box around it stays whole`,
      top.ground && top.box.ground && top.box.round && !top.box.masked,
      top,
    );
};
/** The picked row, whole and clear of both fades. */
const pickedIsClear = async (page, name, list) => {
  for (let i = 0; i < 9; i += 1) await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(200);
  const place = await list.evaluate((el) => {
    const [l, r] = [el, el.querySelector('[data-sink-picked="true"]')].map((x) =>
      x.getBoundingClientRect(),
    );
    return { above: Math.round(r.top - l.top), below: Math.round(l.bottom - r.bottom) };
  });
  check(
    `${name}: the picked row is clear of the fade`,
    place.above >= 19 && place.below >= 19,
    place,
  );
};

try {
  const setup = await browser.newContext();
  const call = async (address, data) =>
    (await setup.request.post(base + '/api' + address, { data })).json();
  await call('/auth/login', {
    username: 'admin',
    password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123',
  });
  for (let i = 0; i < 14; i += 1) {
    const dir = path.join(projects, `other-${i}`);
    fs.mkdirSync(dir, { recursive: true });
    await call('/projects', { path: dir });
  }
  const projectId = (await call('/projects', { path: demo })).project.id;
  const { session } = await call('/sessions', { projectId, harnessId: 'claude', text: 'menus' });
  const { layout } = await (await setup.request.get(base + '/api/bootstrap')).json();
  await setup.request.put(base + '/api/layout', {
    data: { layout: { ...layout, activeProjectId: projectId, activeSessionId: session.id } },
  });
  const storageState = await setup.storageState();

  const page = await (
    await browser.newContext({ storageState, viewport: { width: 1300, height: 560 } })
  ).newPage();
  await page.goto(base);
  const box = page.locator('[aria-label="Chat"] textarea').first();
  const dock = page.locator('[data-sink-composer-dock="open"] .sink-soft-edges');
  await box.fill('/');
  await dock.getByText('fake-command-01', { exact: false }).first().waitFor();
  await pickedIsClear(page, 'Commands', dock);
  await fades(page, 'Commands', dock);
  await box.fill('@file');
  await dock.getByText('file-1.txt').first().waitFor();
  await fades(page, 'Files in the message box', dock);
  await box.fill('');
  await page.locator('[aria-label="Breadcrumb"] button').first().click();
  await fades(page, 'Projects menu', page.locator('[popover] > .sink-soft-edges'));
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+p');
  await page.getByPlaceholder('Type a file name…').fill('file');
  const found = page.locator('.sink-overlay .sink-soft-edges');
  await found.getByText('file-1.txt').first().waitFor();
  await fades(page, 'Quick open', found, { box: false });
  await page.keyboard.press('Escape');
  await page
    .getByRole('button', { name: /Edit Layout/ })
    .first()
    .click();
  await page.getByRole('button', { name: 'Add Panel' }).first().click();
  await fades(page, 'Add Panel', page.locator('.sink-add-panel-popup > .sink-soft-edges'));

  const phone = await (
    await browser.newContext({
      ...devices['iPhone SE'],
      storageState,
      viewport: { width: 375, height: 500 },
    })
  ).newPage();
  await phone.goto(base);
  const home = phone.locator('.sink-phone-home');
  await home.waitFor();
  await phone.waitForTimeout(500);
  const strip = async (to) => {
    await home.evaluate((el, w) => (el.scrollTop = w * el.scrollHeight), to);
    await phone.waitForTimeout(200);
    return home.evaluate((el) => {
      const c = getComputedStyle(el, '::after');
      return { shows: Number(c.opacity), masked: getComputedStyle(el).maskImage !== 'none' };
    });
  };
  const start = await strip(0);
  check(
    'phone, first page: fades at the bottom, not masked',
    start.shows === 1 && !start.masked,
    start,
  );
  if (shots) await phone.screenshot({ path: `${shots}/phone-first-page.png` });
  const last = await strip(1);
  check('phone, first page: no fade at the end', last.shows === 0, last);
  await strip(0);
  await phone
    .getByRole('button', { name: /Settings/ })
    .first()
    .click();
  await phone.setViewportSize({ width: 375, height: 300 });
  const page2 = { box: false, topFades: false };
  await fades(phone, 'Phone Settings', phone.locator('.sink-phone-settings-content'), page2);
  await phone.setViewportSize({ width: 375, height: 667 });
  await phone.getByRole('button', { name: 'Close Phone Settings' }).click();
  await phone.locator('.sink-phone-tree-session').getByText('menus', { exact: true }).click();
  const phoneBox = phone.locator('textarea').first();
  await phoneBox.fill('/');
  const phoneDock = phone.locator('.sink-phone-dock-list');
  await phoneDock.getByText('fake-command-01').waitFor();
  await pickedIsClear(phone, 'Phone commands', phoneDock);
  await fades(phone, 'Phone commands', phoneDock);
} finally {
  await browser.close();
}
console.log(`${checks - failed}/${checks} checks passed`);
process.exit(failed ? 1 : 0);
