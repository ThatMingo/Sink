// Codex's own sandbox can't start inside Sink's container (owner's diagnostic report, 2026-12-09). The owner chose:
// Sink's container and agent wall are then Codex's sandbox. The Sandbox setting shows Workspace write and Read-only
// as unavailable with the reason, Full access is chosen, and a chat saved with Workspace write before still sends.
// Starts its own fake Sink twice (sandbox works, then can't start), in a fresh folder:
//   node web/test/codex-sandbox-browser.mjs        (SINK_TEST_PORT, default 3121)
// Screenshots go to /tmp/codex-sandbox-*.png.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const playwright = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const { chromium, devices } = playwright;
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const port = Number(process.env.SINK_TEST_PORT ?? 3121);
const base = `http://127.0.0.1:${port}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-codex-sandbox-'));
const failures = [];
let checks = 0;
const check = (name, ok, what) => {
  checks += 1;
  if (!ok) {
    failures.push(`${name}: ${what}`);
    console.log(`FAIL ${name}: ${what}`);
  }
};

async function startFake(sandbox) {
  const child = spawn(
    process.execPath,
    ['--import', 'tsx', 'server/test/fake-server.ts', dir, String(port)],
    { cwd: repo, env: { ...process.env, SINK_FAKE_CODEX_SANDBOX: sandbox }, stdio: 'pipe' },
  );
  let out = '';
  child.stdout.on('data', (c) => (out += c));
  child.stderr.on('data', (c) => (out += c));
  for (let i = 0; i < 300 && !out.includes('Fake Sink on'); i++) {
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!out.includes('Fake Sink on')) throw new Error(`fake Sink did not start:\n${out}`);
  return child;
}
const stopFake = (child) =>
  new Promise((r) => {
    child.once('exit', r);
    child.kill('SIGTERM');
  });

async function signIn(ctx) {
  await ctx.request.post(base + '/api/auth/login', {
    data: { username: 'admin', password: 'test-pass-secret-123' },
  });
}
async function waitTurns(ctx, sessionId, count) {
  for (let i = 0; i < 200; i++) {
    const s = await (await ctx.request.get(`${base}/api/sessions/${sessionId}`)).json();
    if ((s.turns ?? []).filter((t) => t.completedAt).length >= count) return s;
    await new Promise((r) => setTimeout(r, 50));
  }
  return (await ctx.request.get(`${base}/api/sessions/${sessionId}`)).json();
}

const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);
const title = `Sandbox chat ${Date.now() % 100000}`;
let fake = await startFake('on');
let sessionId;
try {
  // 1. Where Codex's sandbox works: a chat saved with Workspace write, as every Codex chat was until now.
  {
    const ctx = await browser.newContext();
    await signIn(ctx);
    const projects = await (await ctx.request.get(base + '/api/projects')).json();
    const projectId = (projects.projects ?? projects).find((p) => p.name === 'demo-project')?.id;
    const res = await ctx.request.post(base + '/api/sessions', {
      data: {
        projectId,
        harnessId: 'codex',
        text: title,
        permissionModes: { codexAskPolicy: 'on-request', codexSandboxMode: 'workspace-write' },
      },
    });
    sessionId = (await res.json()).session?.id;
    check('chat made', res.ok() && !!sessionId, `HTTP ${res.status()}`);
    await waitTurns(ctx, sessionId, 1);
    const caps =
      (await (await ctx.request.get(base + '/api/harnesses')).json()).capabilities?.codex ?? {};
    const group = (caps.permissionModeGroups ?? []).find((g) => g.id === 'codexSandboxMode');
    check(
      'sandbox works: Workspace write',
      group?.defaultValue === 'workspace-write',
      JSON.stringify(group),
    );
    await ctx.close();
  }
  await stopFake(fake);

  // 2. The same Sink where Codex's sandbox can't start (Sink's container).
  fake = await startFake('off');
  const shoot = async (page, name) => page.screenshot({ path: `/tmp/codex-sandbox-${name}.png` });
  for (const where of ['desktop', 'phone']) {
    const ctx =
      where === 'desktop'
        ? await browser.newContext({ viewport: { width: 1440, height: 900 } })
        : await browser.newContext({ ...devices['iPhone 15'] });
    await signIn(ctx);
    const page = await ctx.newPage();
    await page.goto(base);
    if (where === 'desktop') {
      await page.waitForTimeout(1500);
      const list = page.locator('[aria-label="Projects and sessions"] [role=button]');
      const row = list.filter({ hasText: title }).first();
      if (!(await row.isVisible()))
        await list
          .filter({ hasText: /demo-project/ })
          .first()
          .click();
      await row.click();
    } else {
      await page.locator('.sink-phone-page').waitFor();
      const row = page.locator('.sink-phone-tree-session').filter({ hasText: title }).first();
      if (!(await row.isVisible().catch(() => false)))
        await page.locator('.sink-phone-tree-button', { hasText: 'demo-project' }).first().tap();
      await row.tap();
    }
    await page.waitForTimeout(800);
    // The composer's permission button names the choices: the saved Workspace write gave way to Full access.
    const modeButton = page
      .locator('button[aria-label*="Sandbox"], button[aria-label*="Full access"]')
      .first();
    const label = (await modeButton.getAttribute('aria-label').catch(() => null)) ?? '';
    check(
      `${where}: button says Full access`,
      /Full access/.test(label),
      `label ${JSON.stringify(label)}`,
    );
    await modeButton.click();
    await page.waitForTimeout(400);
    const option = (name) =>
      page.locator('button[data-kind]', { hasText: new RegExp(`^${name}$`) }).first();
    for (const name of ['Workspace write', 'Read-only']) {
      check(
        `${where}: ${name} unavailable`,
        await option(name).isDisabled(),
        'can still be picked',
      );
    }
    check(
      `${where}: Full access chosen`,
      (await option('Full access').getAttribute('data-kind')) === 'main',
      `data-kind ${await option('Full access').getAttribute('data-kind')}`,
    );
    const reason = page.getByText(
      /Workspace write: Codex's own sandbox can't start where Sink runs/,
    );
    check(`${where}: reason shown`, await reason.isVisible(), 'no reason under the buttons');
    await shoot(page, `${where}-setting`);
    await modeButton.click();
    // The chat saved with Workspace write still sends, and is now saved with Full access.
    if (where === 'desktop') {
      await page.locator('textarea').first().fill('after the move');
      await page.keyboard.press('Enter');
      const s = await waitTurns(ctx, sessionId, 2);
      const last = s.turns?.at(-1);
      check(
        'send works',
        last?.userMessage?.text === 'after the move' && last?.status === 'completed',
        `last turn ${JSON.stringify(last?.userMessage?.text)} ${last?.status}; the page says: ${await page
          .locator('[role=alert], .sink-composer-refused')
          .allTextContents()
          .catch(() => [])}`,
      );
      check(
        'saved as Full access',
        s.session?.permissionModes?.codexSandboxMode === 'danger-full-access',
        JSON.stringify(s.session?.permissionModes),
      );
      await page.waitForTimeout(600);
      await shoot(page, 'desktop-sent');
    }
    await ctx.close();
  }
} finally {
  await browser.close();
  await stopFake(fake);
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`Codex sandbox setting: ${checks} checks, ${failures.length} failed`);
if (failures.length) process.exitCode = 1;
