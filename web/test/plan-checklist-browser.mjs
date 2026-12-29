// The Plan Panel is a live checklist (CHAT.md "Plan"; DESIGN.md Plan-Dark): a written plan only (plan mode)
// shows as a checklist of its steps with "N of M done", never as a document; a to-do list shows as it is.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/plan-checklist-browser.mjs
// Needs a Git project folder for the fake Sink: SINK_PROJECT (default /tmp/fk/projects/demo).
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
let projectId = null;
try {
  await page.goto(base);
  const login = page.locator('#sink-login-username');
  const main = page.locator('[data-sink-main-area]');
  await login.or(main).first().waitFor();
  if (await login.isVisible()) {
    await login.fill('admin');
    await page
      .locator('input[type=password]')
      .fill(process.env.SINK_PASSWORD ?? 'test-pass-secret-123');
    await page.locator('button[type=submit]').click();
  }
  await main.waitFor();
  projectId = (
    await (
      await page.request.post(base + '/api/projects', {
        data: { path: process.env.SINK_PROJECT ?? '/tmp/fk/projects/demo' },
      })
    ).json()
  ).project?.id;
  check('project added', Boolean(projectId));
  const tile = (id) => ({
    kind: 'tile',
    id: 'tile-' + id,
    visible: true,
    section: { id: 'sec-tile-' + id, items: [id], activeItemId: id, weight: 1 },
  });

  for (const [message, expect] of [
    [
      'written plan textonly',
      {
        items: [
          'Find why the menu covers the logo.',
          'Stack the menu under the logo on small screens.',
          'Run the build.',
        ],
        done: '0 of 3 done',
      },
    ],
    [
      'written plan',
      {
        items: [
          'Find why the menu covers the logo',
          'Stack the menu',
          'Run the build',
          'Check on a phone',
        ],
        done: '2 of 4 done',
      },
    ],
  ]) {
    const sid = (
      await (
        await page.request.post(base + '/api/sessions', {
          data: { projectId, harnessId: 'pi', text: message },
        })
      ).json()
    ).session?.id;
    await page.waitForTimeout(2500);
    await page.request.post(base + '/api/layout/reset', { data: {} });
    const layout = (await (await page.request.get(base + '/api/bootstrap')).json()).layout;
    layout.mainTiles = {
      kind: 'split',
      id: 'split-main-row',
      direction: 'row',
      weights: [0.6, 0.4],
      children: [tile('chat'), tile('plan')],
    };
    await page.request.put(base + '/api/layout', {
      data: { layout: { ...layout, activeProjectId: projectId, activeSessionId: sid } },
    });
    await page.reload();
    await main.waitFor();
    await page.waitForTimeout(1500);
    const panel = page.locator('section[aria-label="Plan"]').first();
    check(`${message}: Plan Panel shown`, await panel.isVisible());
    const rows = await panel.locator('[role="listitem"]').allInnerTexts();
    const chatRows = await page
      .locator('section[aria-label="Plan"] ~ *, [data-sink-main-area] [role="listitem"]')
      .count();
    check(`${message}: reply shows the checklist too`, chatRows > rows.length, String(chatRows));
    check(
      `${message}: Plan Panel rows`,
      expect.items.every((t) => rows.some((r) => r.includes(t))),
      JSON.stringify(rows),
    );
    check(
      `${message}: no written plan document`,
      (await page.locator('[data-testid="plan-text"]').count()) === 0,
    );
    check(
      `${message}: progress`,
      (await panel.getByText(expect.done, { exact: true }).count()) > 0,
      expect.done,
    );
    check(`${message}: code block line is not a step`, !rows.some((r) => r.includes('not a step')));
    await page.screenshot({ path: `/tmp/plan-${message.replace(/\s+/g, '-')}.png` });
  }
} finally {
  if (projectId) await page.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  await page.request.post(base + '/api/layout/reset', { data: {} }).catch(() => {});
  const saved = (await (await page.request.get(base + '/api/bootstrap')).json()).layout;
  await page.request
    .put(base + '/api/layout', { data: { layout: { ...saved, activeSessionId: null } } })
    .catch(() => {});
  await browser.close();
}
console.log(`Plan checklist: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
