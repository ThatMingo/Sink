// Diagrams (CHAT.md "Diagrams"): Mermaid code blocks show as diagrams in Preview (and the Chat, which uses the same
// Markdown), switch to their code and back, show a diagram Sink can't draw as plain code, and show as plain code while
// the Diagrams Module is Off. Mermaid loads only when a diagram is on screen.
//   SINK_URL=http://127.0.0.1:3091 node web/test/diagrams-browser.mjs
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const failures = [];
let checks = 0;
const check = (name, ok, what) => {
  checks += 1;
  if (!ok) {
    failures.push(`${name}: ${what}`);
    console.log(`FAIL ${name}: ${what}`);
  }
};
const b = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
try {
  const page = await b.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  const loaded = [];
  page.on('request', (r) => {
    if (/mermaid/i.test(r.url())) loaded.push(r.url());
  });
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
  const set = (on) =>
    page.request.patch(base + '/api/settings', {
      data: { modules: { enabled: { diagrams: on, preview: true } } },
    });
  await set(true);
  await page.request.post(base + '/api/layout/reset', { data: {} });
  const boot = await (await page.request.get(base + '/api/bootstrap')).json();
  const project =
    boot.projects.find((p) => p.id === boot.layout.activeProjectId) ?? boot.projects[0];
  const name = `diagram-${Date.now()}.md`;
  await page.request.post(base + `/api/projects/${project.id}/fs/create`, {
    data: { parentPath: '', name, kind: 'file' },
  });
  await page.request.put(base + `/api/projects/${project.id}/fs/file`, {
    data: {
      path: name,
      content:
        '# Diagram check\n\n```mermaid\ngraph TD; Start-->Finish;\n```\n\n```mermaid\nnot a real diagram !!\n```\n',
      force: true,
    },
  });
  await page.reload();
  await main.waitFor();
  await page.waitForTimeout(800);
  check(
    'lazy',
    loaded.length === 0,
    `Mermaid loaded before any diagram was on screen: ${loaded[0]}`,
  );

  const openDoc = async () => {
    await page.locator('[aria-label="File Explorer"]').first().click();
    await page.getByText(name, { exact: true }).first().dblclick();
  };
  await openDoc();
  const diagram = page.locator('[data-sink-diagram="true"]').first();
  const svg = diagram.locator('.sink-mermaid svg');
  check(
    'drawn',
    await svg.waitFor({ timeout: 15000 }).then(
      () => true,
      () => false,
    ),
    'the Mermaid block was not drawn as a diagram',
  );
  check(
    'drawn',
    ((await svg.textContent().catch(() => '')) ?? '').includes('Finish'),
    'the diagram does not show its nodes',
  );
  check('lazy', loaded.length > 0, 'Mermaid never loaded');
  check(
    'bad diagram',
    (await page.locator('.sink-md pre code', { hasText: 'not a real diagram' }).count()) > 0,
    'a diagram with errors does not show as plain code',
  );
  await page.screenshot({ path: '/tmp/diagrams-drawn.png' });

  await diagram
    .getByRole('tab', { name: 'Code' })
    .or(diagram.getByText('Code', { exact: true }))
    .first()
    .click();
  check(
    'to code',
    await diagram
      .locator('pre code', { hasText: 'Start-->Finish' })
      .waitFor({ timeout: 3000 })
      .then(
        () => true,
        () => false,
      ),
    "Code does not show the diagram's code",
  );
  await diagram
    .getByRole('tab', { name: 'Diagram' })
    .or(diagram.getByText('Diagram', { exact: true }))
    .first()
    .click();
  check(
    'back',
    await diagram
      .locator('.sink-mermaid svg')
      .waitFor({ timeout: 5000 })
      .then(
        () => true,
        () => false,
      ),
    'Diagram does not come back',
  );

  await set(false);
  await page.reload();
  await main.waitFor();
  await openDoc();
  await page.waitForTimeout(1500);
  check(
    'Module Off',
    (await page.locator('[data-sink-diagram="true"]').count()) === 0,
    'a diagram still draws while Diagrams is Off',
  );
  check(
    'Module Off',
    (await page.locator('.sink-md pre code', { hasText: 'Start-->Finish' }).count()) > 0,
    'the code does not show while Diagrams is Off',
  );
  await set(true);
  await page.request
    .delete(base + `/api/projects/${project.id}/fs?path=${encodeURIComponent(name)}`)
    .catch(() => {});
} finally {
  await b.close();
}
console.log(`Diagrams: ${checks} checks, ${failures.length} failed`);
if (failures.length) process.exitCode = 1;
