// Usage per subscription, part 2b (owner, 2026-12-20): each card shows the tokens its chats used in Sink, today and over
// the last seven days. Claude Code's own sign-in (two turns of one chat: its running total counts once) and a provider
// used by a Codex chat (a provider with no plan service is a card only for its tokens, without a "Refresh" note).
// Run against a FRESH fake Sink started with SINK_FAKE_USAGE_STEP_MS=20 (fast fake model calls):
// SINK_URL=http://127.0.0.1:3091 node web/test/usage-tokens-browser.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const shared = await import(pathToFileURL(path.join(here, '../../shared/dist/index.js')).href);
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/usage-tokens-shots';
fs.mkdirSync(shots, { recursive: true });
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
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
  args: ['--no-sandbox'],
});
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

/** What the fake's "usage" turn n of a chat uses: 10 calls from 120k (+20k per earlier turn), 2k new each, 400 out. */
const fakeTurn = (n) => {
  let sum = 0;
  for (let i = 0; i < 10; i += 1) sum += 120_000 + n * 20_000 + i * 2_000 + 400;
  return sum;
};
const compact = (n) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : `${Math.round(n / 1_000)}k`;

const usageReady = async (want) => {
  const until = Date.now() + 20_000;
  for (;;) {
    const usage = await (await page.request.get(`${base}/api/usage`)).json();
    if (want(usage)) return usage;
    if (Date.now() > until) return usage;
    await page.waitForTimeout(250);
  }
};
const tokensOf = (source) =>
  (source?.tokens ?? []).reduce(
    (n, h) => n + h.tokens.input + h.tokens.cacheRead + h.tokens.cacheWrite + h.tokens.output,
    0,
  );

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

  // Claude Code signs in (the fake takes the code "good-code").
  const signIn = (id, data) => page.request.post(`${base}/api/harnesses/${id}/sign-in`, { data });
  await signIn('claude', { action: 'start' });
  await signIn('claude', { action: 'code', code: 'good-code' });
  await page.waitForTimeout(1000);

  const projects = (await (await page.request.get(`${base}/api/projects`)).json()).projects;
  const projectId = projects.find((p) => p.name === 'demo-project')?.id;
  const litellm = (await (await page.request.get(`${base}/api/providers`)).json()).providers.find(
    (p) => p.name === 'LiteLLM',
  );

  // A Claude chat on the sign-in, two turns: Claude Code reports the chat's running total each time.
  const claudeChat = (
    await (
      await page.request.post(`${base}/api/sessions`, {
        data: { projectId, harnessId: 'claude', text: 'usage one', model: 'sink-signin/sonnet' },
      })
    ).json()
  ).session;
  await usageReady((u) => tokensOf(u.sources.find((s) => s.kind === 'sign-in')) >= fakeTurn(0));
  await page.waitForTimeout(1500);
  await page.request.post(`${base}/api/sessions/${claudeChat.id}/turns`, {
    data: { text: 'usage two' },
  });
  // A Codex chat on the LiteLLM provider.
  await page.request.post(`${base}/api/sessions`, {
    data: { projectId, harnessId: 'codex', text: 'usage', model: `sink-${litellm.id}/demo` },
  });
  const usage = await usageReady(
    (u) =>
      tokensOf(u.sources.find((s) => s.kind === 'sign-in')) >= fakeTurn(0) + fakeTurn(1) &&
      tokensOf(u.sources.find((s) => s.kind === 'provider')) >= fakeTurn(0),
  );
  const claudeSource = usage.sources.find((s) => s.kind === 'sign-in');
  const provider = usage.sources.find((s) => s.kind === 'provider');
  check(
    "Claude's two turns count each token once",
    tokensOf(claudeSource) === fakeTurn(0) + fakeTurn(1),
    `${tokensOf(claudeSource)} vs ${fakeTurn(0) + fakeTurn(1)}`,
  );
  check(
    "the provider's Codex chat counts its tokens",
    tokensOf(provider) === fakeTurn(0),
    `${tokensOf(provider)} vs ${fakeTurn(0)}`,
  );
  check('a provider without a plan service says so', provider?.reportsPlan === false);

  // The Usage Panel next to the Chat.
  const boot = await (await page.request.get(`${base}/api/bootstrap`)).json();
  const tiled = shared.dropPanelOnTile(boot.layout, 'usage', 'tile-chat', 'right');
  const saved = await page.request.put(`${base}/api/layout`, {
    data: { layout: { ...tiled, activeProjectId: boot.layout.activeProjectId } },
  });
  check('the layout with the Usage Panel saves', saved.ok(), await saved.text());
  await page.reload();
  await main.waitFor();
  await page.locator('[data-sink-usage-source]').first().waitFor();
  await page.waitForTimeout(800);
  const cards = await page.locator('[data-sink-usage-source]').allInnerTexts();
  const claude = cards.find((t) => t.split('\n').includes('Claude')) ?? '';
  const box = cards.find((t) => t.split('\n').includes('LiteLLM')) ?? '';
  const claudeWords = compact(fakeTurn(0) + fakeTurn(1));
  check(
    `Claude's card: tokens today ${claudeWords}`,
    new RegExp(`Tokens today\\s*${claudeWords.replace('.', '\\.')}`).test(claude),
    claude,
  );
  check(
    'and over the last seven days',
    new RegExp(`Tokens, last 7 days\\s*${claudeWords.replace('.', '\\.')}`).test(claude),
    claude,
  );
  check(
    `the provider's card: tokens today ${compact(fakeTurn(0))}`,
    new RegExp(`Tokens today\\s*${compact(fakeTurn(0)).replace('.', '\\.')}`).test(box),
    box,
  );
  check(
    'a provider shown for its tokens has no note about asking its service',
    !/Refresh|service/.test(box),
    box,
  );
  const title = await page
    .locator('[data-sink-usage-source^="sign-in"] [data-sink-usage-tokens="Tokens today"]')
    .getAttribute('title');
  check(
    'pointing at a count says what it is made of',
    /new input, .* read from the model's cache, .* output/.test(title ?? ''),
    title,
  );
  check(
    'no card for Pi, Codex or dsh as harnesses',
    !cards.some((t) => /^(Pi|Codex|dsh)$/m.test(t)),
    JSON.stringify(cards),
  );
  await page.screenshot({ path: `${shots}/usage-tokens.png` });
  check('no page errors', errors.length === 0, errors.join(' | '));
  await page.request.post(`${base}/api/layout/reset`, { data: {} }).catch(() => {});
} catch (err) {
  failed += 1;
  console.log('FAIL crashed', err?.message ?? err);
  await page.screenshot({ path: `${shots}/crash.png` }).catch(() => {});
} finally {
  await browser.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
