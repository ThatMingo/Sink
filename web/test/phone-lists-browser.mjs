// The model list opens at the chosen model, on the phone and the computer.
// Lists on the phone never scroll sideways, and all names in one list have one size, also with descriptions, names and
// paths wider than the screen. On a real iPhone a row wider than the screen also got larger letters: iOS enlarges the
// text of wide blocks unless the page says not to (text-size-adjust), which Chromium can only show as the rule itself.
//   node --import tsx server/test/fake-server.ts /tmp/fk 3091   (fresh folder, on the same computer)
//   SINK_URL=http://127.0.0.1:3091 node web/test/phone-lists-browser.mjs
// Screenshots go to SINK_SCREENSHOTS (default /tmp/phone-lists).
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SINK_SCREENSHOTS ?? '/tmp/phone-lists';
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
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);
// The chosen row (the last model) shows whole, in the middle or as near to it as the end of the list allows.
const opensAtChosen = async (page, name) => {
  const chosen = page.locator('[data-sink-model-list] [aria-selected="true"]');
  await chosen.getByText('Haiku 4.5').waitFor();
  const place = await chosen.evaluate((row) => {
    const list = row.closest('[data-sink-model-list]');
    const [r, l] = [row.getBoundingClientRect(), list.getBoundingClientRect()];
    return {
      scrolled: list.scrollTop > 0,
      atEnd: list.scrollTop + list.clientHeight >= list.scrollHeight - 1,
      shows: r.top >= l.top && r.bottom <= l.bottom,
    };
  });
  check(`${name} opens at the chosen model`, place.scrolled && place.atEnd && place.shows, place);
};
const long = 'a-very-long-name-that-is-wider-than-any-phone-screen-and-differs-only-at-its-end';

try {
  const setup = await browser.newContext();
  const call = async (address, method = 'GET', data) => {
    const response = await setup.request.fetch(base + '/api' + address, { method, data });
    if (!response.ok()) throw new Error(`${address}: ${await response.text()}`);
    return response.json();
  };
  await call('/auth/login', 'POST', {
    username: 'admin',
    password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123',
  });
  // Claude Code's own models next to a server's: the owner's list.
  await call('/harnesses/claude/sign-in', 'POST', { action: 'start' });
  await call('/harnesses/claude/sign-in', 'POST', { action: 'code', code: 'good-code' });
  for (let i = 0; ; i += 1) {
    const { capabilities } = await call('/harnesses');
    if (capabilities.claude?.models?.some((m) => m.label === 'Default (recommended)')) break;
    if (i > 80) throw new Error("Claude Code's own models never came.");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const { project } = await call('/projects', 'POST', { mode: 'new', name: `p-${long}` });
  await writeFile(path.join(project.path, `${long}.md`), 'x');
  await call('/sessions', 'POST', {
    projectId: project.id,
    harnessId: 'claude',
    text: 'Lists',
  });

  for (const [model, colorScheme] of [
    ['iPhone SE', 'light'],
    ['iPhone 15', 'dark'],
    ['iPhone 15 landscape', 'light'],
  ]) {
    const at = `${model}, ${colorScheme}`;
    const context = await browser.newContext({
      ...devices[model],
      colorScheme,
      reducedMotion: 'reduce',
      storageState: await setup.storageState(),
    });
    context.setDefaultTimeout(10_000);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(base);
    const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' });
    // Every box that scrolls up and down, code left out: it may scroll sideways.
    const fits = async (name) => {
      const wide = await page.evaluate(() =>
        [...document.querySelectorAll('body *')]
          .filter((el) => {
            const { overflowX, overflowY } = getComputedStyle(el);
            return (
              /auto|scroll/.test(overflowX) &&
              /auto|scroll/.test(overflowY) &&
              !el.closest('pre, code') &&
              el.scrollWidth > el.clientWidth
            );
          })
          .map((el) => [el.className || el.tagName, el.scrollWidth, el.clientWidth]),
      );
      check(`${at}: ${name} doesn't scroll sideways`, wide.length === 0, wide);
      await page.screenshot({
        path: `${shots}/${model.toLowerCase().replaceAll(' ', '-')}-${colorScheme}-${name.toLowerCase().replaceAll(' ', '-')}.png`,
      });
    };

    check(
      `${at}: iOS may not change the size of single texts`,
      (await page.evaluate(() => getComputedStyle(document.documentElement).textSizeAdjust)) ===
        '100%',
    );
    await button('Phone Settings').waitFor();
    await fits('Home');

    await page.locator('.sink-phone-tree-session').getByText('Lists', { exact: true }).click();
    await button('Model and effort').click();
    await page.locator('[data-phone-dock="model"] [data-kind="dropdown"]').click();
    const list = page.locator('.sink-phone-dock-list');
    await list.getByText('Default (recommended)').waitFor();
    await fits('Models in a chat');
    const rows = await list.locator('[role=option]').evaluateAll((all) =>
      all.map((row) => {
        const [name, second] = [...row.children[0].children];
        const box = row.closest('.sink-phone-dock-list').getBoundingClientRect();
        return {
          name: name.textContent,
          size: getComputedStyle(name).fontSize,
          weight: getComputedStyle(name).fontWeight,
          cut: [name, second].some((el) => el && el.scrollWidth > el.clientWidth),
          inside: row.getBoundingClientRect().right <= box.right,
          height: row.getBoundingClientRect().height,
        };
      }),
    );
    check(`${at}: both kinds of models are there`, rows.length >= 4, rows);
    check(`${at}: one name size`, new Set(rows.map((row) => row.size)).size === 1, rows);
    check(
      `${at}: rows fit, nothing cut off`,
      rows.every((row) => row.inside && !row.cut && row.height >= 40),
      rows,
    );
    check(
      `${at}: only the chosen name is bold`,
      rows.filter((row) => row.weight !== '400').length === 1,
      rows,
    );
    // Chosen at the far end: the list opens there, not at the top.
    await list.getByText('Haiku 4.5').click();
    await page.locator('[data-phone-dock="model"] [data-kind="dropdown"]').click();
    await opensAtChosen(page, `${at}: the model list`);
    await fits('Opened at the chosen model');
    await list.getByText('mac/demo').click();
    await button('Model and effort').click();

    const box = page.locator('textarea');
    await box.fill('@');
    await list.getByText(long, { exact: false }).first().waitFor();
    await fits('Files after @');
    await box.fill('/');
    await list.getByRole('option').first().waitFor();
    await fits('Commands');
    await box.fill('');
    await button('Back').first().click();

    await button('Phone Settings').click();
    await button('Harnesses and models').click();
    await fits('Harnesses and models');
    await button(/^Claude Code/).click();
    await button(/^Default model/).click();
    await page.getByText('Default (recommended)').first().waitFor();
    await fits('Default model');
    await page.getByRole('button', { name: /^Haiku 4\.5/ }).click();
    await button(/^Default model/).click();
    const chosen = page.locator('.sink-phone-settings-content [aria-pressed="true"]');
    await chosen.getByText('Haiku 4.5').waitFor();
    const place = await chosen.evaluate((row) => {
      const list = row.closest('.sink-phone-settings-content');
      const [r, l] = [row.getBoundingClientRect(), list.getBoundingClientRect()];
      return {
        shows: r.top >= l.top && r.bottom <= l.bottom,
        atEnd: list.scrollTop + list.clientHeight >= list.scrollHeight - 1,
        middle: Math.abs(r.top + r.height / 2 - (l.top + l.height / 2)) < 2,
      };
    });
    check(
      `${at}: Default model opens at the chosen one`,
      place.shows && (place.atEnd || place.middle),
      place,
    );
    check(`${at}: no page errors`, errors.length === 0, errors);
    await context.close();
  }

  // The computer: the same list, over the message box.
  const desktop = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    storageState: await setup.storageState(),
  });
  desktop.setDefaultTimeout(10_000);
  const page = await desktop.newPage();
  await page.goto(base);
  const row = (text) =>
    page.locator('[aria-label="Projects and sessions"] [role=button]', { hasText: text }).first();
  await row(long).click();
  await row('Lists').click();
  const pill = page.locator('.sink-pill[data-kind="picker"]').last();
  const dropdown = page.locator('[data-sink-composer-dock="open"] [data-kind="dropdown"]');
  const list = page.locator('[data-sink-model-list]');
  await pill.click();
  await dropdown.click();
  await list.getByText('Haiku 4.5').click();
  if (!(await dropdown.isVisible())) await pill.click();
  await dropdown.click();
  await opensAtChosen(page, 'computer: the model list');
  check(
    "computer: the model list doesn't scroll sideways",
    await list.evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  await page.screenshot({ path: `${shots}/computer.png` });
  await desktop.close();
} catch (error) {
  failures.push(error.message);
  console.log('FAIL', error.message);
} finally {
  await browser.close();
}
console.log(`${checks} checks, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
