// A long chat's old replies are left alone while someone types and while an agent writes (speed check, 2026-12-27,
// finding 1): each letter used to draw every one of them again. Counted, not timed: each turn drawn asks once or twice
// for its clock time, each text drawn is cleaned once.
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
const created = await context.request.post(`${base}/api/sessions`, {
  data: { projectId: projects.projects[0].id, harnessId: 'claude', text: 'hello there' },
});
const { session } = await created.json();
await new Promise((resolve) => setTimeout(resolve, 3000));

const page = await context.newPage();
// The same short turn many times over, as a long chat.
await page.route(`**/api/sessions/${session.id}*`, async (route) => {
  if (route.request().method() !== 'GET') return route.continue();
  const response = await route.fetch();
  const json = await response.json();
  if (!json.turns) return route.fulfill({ response });
  const last = json.turns.at(-1);
  json.turns = Array.from({ length: TURNS }, (_, i) => ({
    ...last,
    id: i === TURNS - 1 ? last.id : `old-${i}`,
    answerText: `Answer ${i}\n\n\`\`\`ts\nconst a = ${i};\n\`\`\`\n\nMore text.`,
  }));
  await route.fulfill({ response, json });
});
await page.addInitScript(() => {
  window.drawn = { turns: 0, texts: 0 };
  const format = Object.getOwnPropertyDescriptor(Intl.DateTimeFormat.prototype, 'format');
  Object.defineProperty(Intl.DateTimeFormat.prototype, 'format', {
    ...format,
    get() {
      window.drawn.turns += 1;
      return format.get.call(this);
    },
  });
  const parse = DOMParser.prototype.parseFromString;
  DOMParser.prototype.parseFromString = function (...args) {
    window.drawn.texts += 1;
    return parse.apply(this, args);
  };
});
await page.goto(base);
const side = page.locator('[aria-label="Projects and sessions"] [role=button]');
const row = side.filter({ hasText: 'hello there' }).first();
await side.first().waitFor();
if (!(await page.locator('[data-turn-id]').count())) {
  if (!(await row.isVisible())) await side.first().click();
  await row.click();
}
await page.waitForFunction((n) => document.querySelectorAll('[data-turn-id]').length === n, TURNS);
await page.waitForTimeout(1000);
const reset = () => page.evaluate(() => void Object.assign(window.drawn, { turns: 0, texts: 0 }));

check((await page.evaluate(() => window.drawn.turns)) >= TURNS, 'drawing turns is counted');
check((await page.evaluate(() => window.drawn.texts)) >= TURNS, 'drawing texts is counted');

await reset();
const box = page.locator('textarea').first();
await box.focus();
await box.pressSequentially('twenty letters typed', { delay: 30 });
await page.waitForTimeout(800);
let drawn = await page.evaluate(() => window.drawn);
// The draft being saved may come back from the server once or twice, never once for each letter.
check(
  drawn.turns < TURNS,
  `typing 20 letters draws no old turn again (${drawn.turns} clock times)`,
);
check(drawn.texts === 0, `and no old text (${drawn.texts})`);

await reset();
await box.press('Enter');
await page.waitForFunction((n) => document.querySelectorAll('[data-turn-id]').length > n, TURNS);
await page.waitForTimeout(3000);
drawn = await page.evaluate(() => window.drawn);
check(drawn.texts > 0, 'a new reply is written');
// Old turns may be drawn when the chat starts and stops working (Undo turn is off meanwhile), not at every word: about four times here, twice a turn.
check(drawn.texts < TURNS, `the old texts stay as they are meanwhile (${drawn.texts} texts drawn)`);
check(
  drawn.turns < TURNS * 10,
  `and the old turns are drawn only at its start and end (${drawn.turns} clock times)`,
);

await browser.close();
console.log(`Old replies stay as they are: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
