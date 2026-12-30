// A permission change chosen while the agent works: the message box says when it counts only from the next turn, and
// says nothing where it counts at once (Claude Code, and Pi's Allow everything). Desktop and phone.
//   node --import tsx server/test/fake-server.ts /tmp/fk 3091   (fresh folder)
//   SINK_URL=http://127.0.0.1:3091 node web/test/permission-waits-browser.mjs
// Screenshots go to /tmp/permission-waits-*.png.
const playwright = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const { chromium, devices } = playwright;
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const LINE = 'Permission change not applied until next turn. Press Stop to end this one now.';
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
const mark = `t${Date.now() % 100000}`;

try {
  for (const [name, options] of [
    ['desktop', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }],
    ['phone', devices['iPhone 15']],
  ]) {
    const { defaultBrowserType: _, ...device } = options;
    const ctx = await browser.newContext(device);
    ctx.setDefaultTimeout(8000);
    await ctx.request.post(base + '/api/auth/login', {
      data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
    });
    const get = async (path) => (await ctx.request.get(base + path)).json();
    const projects = await get('/api/projects');
    const projectId = (projects.projects ?? projects).find((p) => p.name === 'demo-project')?.id;
    const page = await ctx.newPage();
    const line = page.getByRole('status').filter({ hasText: LINE });

    /** A chat whose agent works until it is stopped, open on the screen. */
    const work = async (harnessId, permissionModes) => {
      const text = `long ${harnessId} ${name} ${mark}`;
      const made = await ctx.request.post(base + '/api/sessions', {
        data: { projectId, harnessId, text, permissionModes },
      });
      if (!made.ok()) throw new Error(await made.text());
      await page.goto(base);
      const phone = name === 'phone';
      const list = page.locator('[aria-label="Projects and sessions"] [role=button]');
      const row = (phone ? page.locator('.sink-phone-tree-session') : list)
        .filter({ hasText: text })
        .first();
      const project = (phone ? page.locator('.sink-phone-tree-button') : list)
        .filter({ hasText: 'demo-project' })
        .first();
      await project.waitFor();
      await page.waitForTimeout(1000);
      if (!(await row.isVisible())) await project.click();
      await row.click();
      await page.getByRole('button', { name: 'Stop', exact: true }).first().waitFor();
    };
    const choose = async (label) => {
      const button = page.getByRole('button', { name: label, exact: true });
      if (!(await button.isVisible()))
        await page.getByRole('button', { name: /^(Permission mode|Approval policy):/ }).click();
      await button.click();
    };
    const gone = async (what) => {
      await page.waitForTimeout(500);
      check(`${name}: ${what}`, !(await line.count()), 'the line shows');
    };

    await work('codex', { codexAskPolicy: 'on-request', codexSandboxMode: 'danger-full-access' });
    await gone('Codex: nothing before a change');
    await choose('Never');
    await line.waitFor();
    check(`${name}: Codex: the line shows`, true);
    await page.screenshot({ path: `/tmp/permission-waits-${name}-picker.png` });
    await page.keyboard.press('Escape');
    const box = await line.boundingBox();
    const width = page.viewportSize().width;
    const input = await page.locator('[data-sink-composer-input]').boundingBox();
    check(`${name}: the line stands above the text`, box.y + box.height <= input.y);
    check(`${name}: the line fits`, box.x >= 0 && box.x + box.width <= width, JSON.stringify(box));
    await page.screenshot({ path: `/tmp/permission-waits-${name}.png` });
    await choose('On request');
    await gone('Codex: gone after changing back');
    await choose('Never');
    await line.waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Stop', exact: true }).first().click();
    await line.waitFor({ state: 'detached' });
    check(`${name}: Codex: gone after Stop`, true);

    await work('pi', { piPermissions: 'allow' });
    await choose("Follow Pi's rules");
    await line.waitFor();
    check(`${name}: Pi: back to its rules waits`, true);

    await work('pi', { piPermissions: 'rules' });
    await choose('Allow everything');
    await gone('Pi: Allow everything counts at once');

    await work('claude', { permissionMode: 'default' });
    await choose('Bypass Permissions');
    await gone('Claude Code: counts at once');
    await ctx.close();
  }
} catch (err) {
  failures.push(String(err));
  console.log(err);
} finally {
  await browser.close();
}
console.log(failures.length ? `${failures.length} failed` : `All ${checks} checks passed.`);
process.exit(failures.length ? 1 : 0);
