// The changed files on an Agent Activity card take one row (CHAT.md "Agent Activity"): the newest first, as many as fit,
// then "+N more"; a very long name is cut short and keeps its line counts.
//   node web/test/run-browser-tests.mjs activity-files      (after npm run build)
// Screenshots go to /tmp/activity-files-*.png.
import { dropPanelOnContainer, updateContainerConfig } from '../../shared/dist/index.js';
const playwright = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const { chromium } = playwright;
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const failures = [];
let checks = 0;
const check = (name, ok, what = '') => {
  checks += 1;
  if (!ok) {
    failures.push(name);
    console.log(`FAIL ${name}: ${what}`);
  }
};
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);

try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  ctx.setDefaultTimeout(10000);
  const { request } = ctx;
  await request.post(base + '/api/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
  const boot = async () => (await request.get(base + '/api/bootstrap')).json();
  const projectId = (await boot()).projects.find((p) => p.name === 'demo-project').id;
  const ask = async (text) =>
    (
      await (
        await request.post(base + '/api/sessions', {
          data: { projectId, harnessId: 'claude', text, model: 'mac/demo' },
        })
      ).json()
    ).session.id;
  // Both run until stopped, so their cards stay. One after the other: they write the same files.
  await ask('Four files, long');
  await new Promise((r) => setTimeout(r, 2500));
  await ask('Many files wide name, long');
  await new Promise((r) => setTimeout(r, 2500));
  const other = await ask('hello there');

  const place = async (size) => {
    const saved = (await boot()).layout;
    const placed = JSON.stringify(saved.containers.rightBar).includes('agent-activity')
      ? saved
      : dropPanelOnContainer(saved, 'agent-activity', 'rightBar', {
          kind: 'insert-section',
          index: 0,
        });
    const put = await request.put(base + '/api/layout', {
      data: {
        layout: {
          ...updateContainerConfig(placed, 'rightBar', { enabled: true, visible: true, size }),
          activeProjectId: projectId,
          activeSessionId: other,
        },
        baseRevision: saved.revision,
        saveId: `activity-files-${size}`,
      },
    });
    check(`layout ${size} saved`, put.ok(), String(put.status()));
  };

  const page = await ctx.newPage();
  const cards = page.locator('[aria-label="Working"] button');
  const four = cards.filter({ hasText: 'Four files' });
  const wide = cards.filter({ hasText: 'Many files' });
  /** The row as it stands on the screen: its height, and each thing in it. */
  const row = (card) =>
    card.locator('[data-edited-files]').evaluate((el) => {
      const box = el.getBoundingClientRect();
      return {
        height: box.height,
        items: [...el.lastElementChild.children].map((item) => {
          const at = item.getBoundingClientRect();
          return {
            text: item.innerText.replace(/\s+/g, ' ').trim(),
            title: item.title,
            inside: at.left >= box.left - 0.5 && at.right <= box.right + 0.5,
            top: at.top - box.top,
          };
        }),
      };
    });
  const seen = {};
  for (const size of [440, 300, 220]) {
    await place(size);
    await page.goto(base);
    await four.locator('[data-edited-files]').waitFor();
    await page.evaluate(() => document.fonts.ready);
    // The second chat finds two of its five files as it would write them, so it changes three.
    for (const [name, card, total] of [
      ['four', four, 4],
      ['wide', wide, 3],
    ]) {
      const { height, items } = await row(card);
      const at = `${name} at ${size}`;
      const all = JSON.stringify(items);
      check(`${at}: one row`, height === 24, `${height} ${all}`);
      check(
        `${at}: nothing runs off`,
        items.every((i) => i.inside),
        all,
      );
      const more = Number(/^\+(\d+) more$/.exec(items.at(-1).text)?.[1] ?? 0);
      const files = more ? items.slice(0, -1) : items;
      seen[at] = files.length;
      check(`${at}: every file counted`, files.length + more === total, all);
      check(
        `${at}: line counts show`,
        files.every((f) => /\+\d+$/.test(f.text)),
        all,
      );
      if (more)
        check(`${at}: hover lists the rest`, items.at(-1).title.split('\n').length === more, all);
      check(
        `${at}: the newest first`,
        files[0].title.endsWith(name === 'four' ? 'links.ts' : 'level_test.ts'),
        all,
      );
    }
    await page.screenshot({ path: `/tmp/activity-files-${size}.png` });
  }
  check('a wider card shows more', seen['four at 440'] > seen['four at 220'], JSON.stringify(seen));

  // The count is part of the card: a click on it opens the chat.
  await wide
    .getByText(/^\+\d+ more$/)
    .last()
    .click();
  await page.getByText('Many files wide name, long').first().waitFor();
  await page.waitForFunction(async () => {
    const { layout, sessions } = await (await fetch('/api/bootstrap')).json();
    return sessions.find((s) => s.id === layout.activeSessionId)?.title.startsWith('Many files');
  });
  check('a click opens the chat', true);
} finally {
  await browser.close();
}
console.log(`${checks - failures.length} of ${checks} checks passed`);
if (failures.length) process.exit(1);
