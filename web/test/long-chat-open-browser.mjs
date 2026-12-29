// Opening a long chat (issue #155, pull request 331): the newest turns are there first, the older ones follow above
// them, and the view doesn't move: not at the end of the chat, and not for someone who scrolls up in that moment.
// Run against a fresh fake Sink: node --import tsx server/test/fake-server.ts /tmp/fk 3091
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const TURNS = 40;
let checks = 0;
let failed = 0;
const check = (ok, what) => {
  checks += 1;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
};

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await context.request.post(`${base}/api/auth/login`, {
  data: { username: 'admin', password: 'test-pass-secret-123' },
});
const projects = await (await context.request.get(`${base}/api/projects`)).json();
const projectId = (projects.projects ?? projects)[0].id;
const created = await context.request.post(`${base}/api/sessions`, {
  data: { projectId, harnessId: 'claude', text: 'hello there' },
});
const { session } = await created.json();
await new Promise((resolve) => setTimeout(resolve, 3000));

// The same short turn many times over, as a long chat.
async function open(scrollUp) {
  const page = await context.newPage();
  await page.route(`**/api/sessions/${session.id}*`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const json = await response.json();
    if (!json.turns) return route.fulfill({ response });
    const [turn] = json.turns;
    json.turns = Array.from({ length: TURNS }, (_, i) => ({
      ...turn,
      id: i === TURNS - 1 ? turn.id : `old-${i}`,
      answerText: `Answer ${i}\n\n${'A line of text.\n\n'.repeat(12)}`,
    }));
    await route.fulfill({ response, json });
  });
  await page.addInitScript((up) => {
    window.counts = [];
    window.behind = 0;
    const scroller = () => {
      let el = document.querySelector('[data-turn-id]');
      while (el && !/auto|scroll/.test(getComputedStyle(el).overflowY)) el = el.parentElement;
      return el;
    };
    window.scroller = scroller;
    const look = () => {
      const rows = document.querySelectorAll('[data-turn-id]');
      const el = scroller();
      if (rows.length && el) {
        if (window.counts.at(-1) !== rows.length) window.counts.push(rows.length);
        // Not in the very first frame: the text's own styles come in with it.
        const steady = window.height === el.scrollHeight;
        window.height = el.scrollHeight;
        if (up && steady && !window.held && rows.length < 40) {
          el.dispatchEvent(new WheelEvent('wheel', { deltaY: -400, bubbles: true }));
          el.scrollTop -= 400;
          const top = el.getBoundingClientRect().top;
          const row = [...rows].find((r) => r.getBoundingClientRect().bottom > top);
          window.held = { id: row.dataset.turnId, at: row.getBoundingClientRect().top };
        }
        if (!up && el.scrollHeight - el.scrollTop - el.clientHeight > 2) window.behind += 1;
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, scrollUp);
  await page.goto(base);
  const side = page.locator('[aria-label="Projects and sessions"] [role=button]');
  const row = side.filter({ hasText: 'hello there' }).first();
  await side.first().waitFor();
  if (!(await page.locator('[data-turn-id]').count())) {
    if (!(await row.isVisible())) await side.first().click();
    await row.click();
  }
  await page.waitForFunction(
    (n) => document.querySelectorAll('[data-turn-id]').length === n,
    TURNS,
  );
  await page.waitForTimeout(400);
  return page;
}

const end = await open(false);
const counts = await end.evaluate(() => window.counts);
check(counts[0] < TURNS, `the newest turns are drawn first (${counts.join(', then ')})`);
check(counts.at(-1) === TURNS, 'then all of them');
check((await end.evaluate(() => window.behind)) <= 1, 'the chat stays at its end meanwhile');
await end.close();

const up = await open(true);
const moved = await up.evaluate(() => {
  const row = document.querySelector(`[data-turn-id="${window.held?.id}"]`);
  return row ? Math.abs(row.getBoundingClientRect().top - window.held.at) : null;
});
check(moved !== null && moved <= 2, `scrolled up in that moment: the place stays (${moved} px)`);
await up.close();

await browser.close();
console.log(`Opening a long chat: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
