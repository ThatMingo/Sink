// Diagrams in the Chat (owner's bug, 2026-12-09): a Mermaid block in a reply that streams in stayed plain code until a
// reload. While the code was incomplete it showed as code, and the "is it on screen" watcher kept watching the removed
// diagram box, so it never drew. Now: code while the block is being written (no flipping), the diagram once it's done,
// and Restart after a failed Mermaid load draws without a reload.
//   node --import tsx server/test/fake-server.ts /tmp/fk 3091   (fresh folder)
//   SINK_URL=http://127.0.0.1:3091 node web/test/diagrams-chat-browser.mjs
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
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);
const diagram = (title) =>
  `${title}\n\n\`\`\`mermaid\nflowchart TD\n    A[Entrance] --- B[Combat Room]\n    B --- C[Combat Room]\n    D -.- F[Secret Room]\n    E --- G[Exit]\n\`\`\`\n\nafter`;
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.request.post(base + '/api/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
  await ctx.request.patch(base + '/api/settings', {
    data: { modules: { enabled: { diagrams: true } } },
  });
  const projects = await (await ctx.request.get(base + '/api/projects')).json();
  const projectId = (projects.projects ?? projects).find((p) => p.name === 'demo-project')?.id;
  const page = await ctx.newPage();
  await page.goto(base);
  await page.waitForTimeout(1500);

  const state = async () =>
    (await page.locator('[data-sink-diagram] .sink-mermaid svg').count())
      ? 'diagram'
      : (await page.locator('[data-sink-diagram-failed]').count())
        ? 'failed'
        : (await page.locator('[data-sink-diagram]').count())
          ? 'drawing'
          : (await page.locator('pre', { hasText: 'Entrance' }).count())
            ? 'code'
            : 'none';
  const startChat = async (title) => {
    const sessionId = (
      await (
        await ctx.request.post(base + '/api/sessions', {
          data: { projectId, harnessId: 'claude', text: diagram(title) },
        })
      ).json()
    ).session?.id;
    await page.waitForTimeout(300);
    const list = page.locator('[aria-label="Projects and sessions"] [role=button]');
    const row = list.filter({ hasText: title }).first();
    if (!(await row.isVisible()))
      await list
        .filter({ hasText: /demo-project/ })
        .first()
        .click();
    await row.click();
    const seen = [];
    for (let i = 0; i < 400; i++) {
      const st = await state();
      if (seen.at(-1) !== st) seen.push(st);
      const s = await (await ctx.request.get(`${base}/api/sessions/${sessionId}`)).json();
      if (s.turns?.at(-1)?.completedAt) break;
      await page.waitForTimeout(30);
    }
    return seen;
  };
  const waitFor = async (want) => {
    for (let i = 0; i < 100; i++) {
      if ((await state()) === want) return true;
      await page.waitForTimeout(100);
    }
    return false;
  };

  // 1. Streaming: code while it's written, then the diagram, without a reload.
  const seen = await startChat(`diagram live ${Date.now() % 100000}`);
  check('drawn live', await waitFor('diagram'), `still ${await state()} after the reply ended`);
  check(
    'no flipping',
    !seen.slice(seen.indexOf('code') + 1).includes('code') &&
      seen.filter((s) => s === 'diagram').length <= 1,
    `while streaming it showed ${seen.join(' > ')}`,
  );
  check(
    'drawn live',
    (
      (await page
        .locator('[data-sink-diagram] .sink-mermaid svg')
        .first()
        .textContent({ timeout: 3000 })
        .catch(() => '')) ?? ''
    ).includes('Exit'),
    'the diagram does not show its nodes',
  );
  await page.screenshot({ path: '/tmp/diagrams-chat-live.png' });

  // 2. Restart after a failed Mermaid load draws the diagram again.
  await page.route(/mermaid/i, (route) => route.abort());
  await page.reload();
  await page.waitForTimeout(1500);
  check('failed load', await waitFor('failed'), `shows ${await state()} with Mermaid blocked`);
  await page.unroute(/mermaid/i);
  await page.getByRole('button', { name: 'Restart' }).first().click();
  check('restart', await waitFor('diagram'), `shows ${await state()} after Restart`);
} finally {
  await browser.close();
}
console.log(`Diagrams in the Chat: ${checks} checks, ${failures.length} failed`);
if (failures.length) process.exitCode = 1;
