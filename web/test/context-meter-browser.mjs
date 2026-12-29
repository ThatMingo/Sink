// The context meter shows the context in use now, idle or working (the owner's bug: idle Qwen showed
// "1.4M of 256k"; during the next turn it showed 138k). For Claude Code, Codex and Pi: idle → turn → idle twice,
// reload, and switching between sessions. The fake reports usage like the real harnesses ("usage" in a message:
// 10 model calls, cached tokens, turn and thread totals), so the old code shows ~1.3M here.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/context-meter-browser.mjs
// SINK_PROJECT = a project folder of that fake (default /tmp/fake1/projects/demo-project). SHOTS_DIR = screenshots.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR;
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  } else if (process.env.VERBOSE) console.log(`ok   ${name} ${info}`);
};
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

const toNum = (s) => {
  const m = /([\d.]+)\s*([kKmM]?)/.exec(s);
  if (!m) return NaN;
  return Number(m[1]) * (m[2].toLowerCase() === 'm' ? 1e6 : m[2].toLowerCase() === 'k' ? 1e3 : 1);
};
// Opens the ring's popup and reads "X of Y tokens"; null when there is no ring.
const readMeter = async () => {
  const ring = page.locator('button[aria-label^="Context:"]').first();
  if (!(await ring.isVisible().catch(() => false))) return null;
  const label = await ring.getAttribute('aria-label');
  const pct = Number(/(\d+)%/.exec(label)?.[1]);
  const isOpen = await page
    .getByText(/ of [\d.]+[kKmM]? tokens/)
    .first()
    .isVisible()
    .catch(() => false);
  if (!isOpen) await ring.click();
  const line = page.getByText(/ of [\d.]+[kKmM]? tokens/).first();
  await line.waitFor({ timeout: 3000 });
  const text = (await line.textContent()) ?? '';
  const [usedS, maxS] = text.split(' of ');
  return { pct, used: toNum(usedS), max: toNum(maxS), text };
};
const closeMeter = async () => {
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
};
const turnOf = async (sid) => await (await page.request.get(`${base}/api/sessions/${sid}`)).json();
const waitIdle = async (sid) => {
  for (let i = 0; i < 120; i += 1) {
    const res = await turnOf(sid);
    if (res.turns?.at(-1)?.completedAt && !res.session?.signs?.working) return;
    await page.waitForTimeout(250);
  }
  throw new Error(`session ${sid} never went idle`);
};
const openSession = async (title) => {
  const row = page
    .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: title })
    .first();
  if (!(await row.isVisible().catch(() => false))) {
    const project = page
      .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: 'demo-project' })
      .first();
    await project.click();
    if (
      !(await row.waitFor({ timeout: 2000 }).then(
        () => true,
        () => false,
      ))
    ) {
      if (shots) await page.screenshot({ path: `${shots}/debug-no-row.png` });
      await project.click();
      await row.waitFor({ timeout: 5000 });
    }
  }
  await page
    .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: title })
    .first()
    .click();
  await page.waitForTimeout(1200);
};
const sane = (m) =>
  m &&
  m.used > 0 &&
  m.max > 0 &&
  m.used <= m.max &&
  Math.abs(m.pct - (m.used / m.max) * 100) <= 1.5;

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
  const projectId = (
    await (
      await page.request.post(base + '/api/projects', {
        data: { path: process.env.SINK_PROJECT ?? '/tmp/fake1/projects/demo-project' },
      })
    ).json()
  ).project?.id;

  const sessions = {};
  for (const harness of ['claude', 'codex', 'pi']) {
    const title = `meter ${harness}`;
    const sid = (
      await (
        await page.request.post(base + '/api/sessions', {
          data: { projectId, harnessId: harness, text: `${title} usage` },
        })
      ).json()
    ).session?.id;
    sessions[harness] = { sid, title };
    await openSession(title);
    // During the turn: sensible numbers while the model calls go on.
    let during = null;
    for (let i = 0; i < 40 && !during; i += 1) {
      during = await readMeter();
      if (!during) await page.waitForTimeout(150);
    }
    check(`${harness} turn1 during: meter shows`, !!during);
    check(`${harness} turn1 during: sane`, sane(during), JSON.stringify(during));
    await closeMeter();
    await waitIdle(sid);
    await page.waitForTimeout(400);
    const idle1 = await readMeter();
    check(`${harness} turn1 idle: sane (not a turn total)`, sane(idle1), JSON.stringify(idle1));
    check(
      `${harness} turn1 idle: about 138k, like the last call`,
      idle1 && idle1.used > 130_000 && idle1.used < 145_000,
      idle1?.text,
    );
    check(
      `${harness} turn1 idle: window 262k`,
      idle1 && Math.abs(idle1.max - 262_000) < 1_000,
      idle1?.text,
    );
    if (shots && harness === 'claude')
      await page.screenshot({ path: `${shots}/1-claude-idle-after-turn.png` });
    await closeMeter();

    // Second turn on the same session: context grows, still sane at idle.
    await page.request.post(`${base}/api/sessions/${sid}/turns`, { data: { text: 'again usage' } });
    await page.waitForTimeout(700);
    const during2 = await readMeter();
    check(`${harness} turn2 during: sane`, sane(during2), JSON.stringify(during2));
    await closeMeter();
    await waitIdle(sid);
    await page.waitForTimeout(400);
    const idle2 = await readMeter();
    check(`${harness} turn2 idle: sane`, sane(idle2), JSON.stringify(idle2));
    check(
      `${harness} turn2 idle: grew to about 158k`,
      idle2 && idle2.used > 150_000 && idle2.used < 165_000,
      idle2?.text,
    );
    sessions[harness].idle = idle2;
    await closeMeter();
  }

  // Reload: every session keeps its real number.
  for (let cycle = 0; cycle < 2; cycle += 1) {
    await page.reload();
    await main.waitFor();
    for (const harness of ['claude', 'codex', 'pi', 'claude']) {
      const { title, idle } = sessions[harness];
      await openSession(title);
      const m = await readMeter();
      check(
        `cycle${cycle} ${harness}: same after reload/switch`,
        m && m.text === idle.text,
        `${m?.text} vs ${idle.text}`,
      );
      await closeMeter();
    }
  }
  if (shots) {
    await openSession(sessions.codex.title);
    await readMeter();
    await page.screenshot({ path: `${shots}/2-codex-after-reload.png` });
    await closeMeter();
  }
} catch (err) {
  failed += 1;
  console.log('FAIL crashed', err?.stack ?? err);
} finally {
  await browser.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
