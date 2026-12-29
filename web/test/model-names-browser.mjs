// Long and not offered model names (owner, 2026-12-25): after an update, Settings → Models showed Sink's internal name
// of a provider ("sink-9d6a48a6-…/qwen · not offered now"), and the long name squeezed the text beside it into a column
// a few letters wide. Looks at every place that names a chosen model, on the desktop, in a narrow window and on the
// phone: with the model offered, not offered, and with its provider removed.
// Run against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/model-names-browser.mjs
// Starts a stand-in model server on 127.0.0.1:${FAKE_MODEL_PORT:-3098}. Screenshots go to SHOTS_DIR.
import http from 'node:http';
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const modelPort = Number(process.env.FAKE_MODEL_PORT ?? 3098);
const shots = process.env.SHOTS_DIR ?? '/tmp/model-names-shots';
const MODEL = 'qwen3.8-flash-next-unsloth-ud-q6_k_xl-with-a-name-that-goes-on-and-on';
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};

let listed = [MODEL];
const fake = http.createServer((req, res) => {
  const list = req.url === '/v1/models';
  res.writeHead(list ? 200 : req.url === '/v1/responses' ? 400 : 404, {
    'content-type': 'application/json',
  });
  res.end(JSON.stringify(list ? { data: listed.map((id) => ({ id })) } : { error: 'no' }));
});
await new Promise((r) => fake.listen(modelPort, '127.0.0.1', r));

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const errors = [];
const open = async (options, ready) => {
  const context = await browser.newContext({ colorScheme: 'dark', ...options });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  const login = page.locator('#sink-login-username');
  await login.or(page.locator(ready)).first().waitFor();
  if (await login.isVisible()) {
    await login.fill('admin');
    await page
      .locator('input[type=password]')
      .fill(process.env.SINK_PASSWORD ?? 'test-pass-secret-123');
    await page.locator('button[type=submit]').click();
  }
  await page.locator(ready).first().waitFor();
  return page;
};

/**
 * Each picker in Settings: how wide the words beside it are and whether it stays inside the window. The words are
 * squeezed when they have less than a third of the row.
 */
const pickerRows = (page) =>
  page.locator('button.sink-pill[data-kind="picker"]').evaluateAll((pills) =>
    pills.flatMap((pill) => {
      const box = pill.closest('[role="dialog"]')?.getBoundingClientRect();
      if (!box) return [];
      // The row is the nearest one that starts with words of its own.
      let row = pill.parentElement;
      while (row && (row.firstElementChild.contains(pill) || !row.firstElementChild.innerText))
        row = row.parentElement;
      if (!row) return [];
      const words = row.firstElementChild;
      return [
        {
          pill: pill.innerText.replace(/\s+/g, ' '),
          share: words.getBoundingClientRect().width / row.getBoundingClientRect().width,
          inside: pill.getBoundingClientRect().right <= row.getBoundingClientRect().right + 0.5,
          overlaps: pill.getBoundingClientRect().left < words.getBoundingClientRect().right - 0.5,
        },
      ];
    }),
  );
const lookAt = async (page, where) => {
  const rows = await pickerRows(page);
  const bad = rows.filter((r) => r.share < 0.33 || !r.inside || r.overlaps);
  check(`${where}: no picker squeezes the words beside it`, bad.length === 0, JSON.stringify(bad));
  const text = await page.locator('[role="dialog"]').last().innerText();
  check(`${where}: no internal name`, !/sink-[0-9a-f]{8}-/.test(text), text.match(/sink-.*/)?.[0]);
  return rows;
};

let main;
try {
  main = await open({ viewport: { width: 1440, height: 900 } }, '[data-sink-main-area]');
  const api = main.request;
  const { provider } = await (
    await api.post(`${base}/api/providers`, {
      data: {
        name: 'PC Strata',
        type: 'own',
        formats: ['anthropic', 'openai'],
        address: `http://127.0.0.1:${modelPort}`,
      },
    })
  ).json();
  const recheck = async () => {
    await api.get(`${base}/api/providers/${provider.id}/check`);
    await main.waitForTimeout(1000);
  };
  await recheck();
  const model = `sink-${provider.id}/${MODEL}`;
  const saved = await api.patch(`${base}/api/settings`, {
    data: {
      litellm: {
        claudeOpusModel: model,
        claudeSonnetModel: model,
        defaultCodexModel: model,
        defaultPiModel: model,
      },
      harnesses: { asking: { models: { claude: model } } },
      modules: { git: { commitMessageSource: model } },
    },
  });
  check('the settings were saved', saved.ok(), await saved.text());
  const project = (await (await api.get(`${base}/api/projects`)).json()).projects[0];
  await api.post(`${base}/api/sessions`, {
    data: { projectId: project.id, harnessId: 'claude', text: 'names hello', model },
  });

  const sections = async (page, state) => {
    await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
    const go = (name) =>
      page.getByRole('dialog').getByRole('button', { name, exact: true }).first().click();
    await go('Models');
    const opus = page.locator('[data-sink-claude-role="opus"]');
    await opus.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    const width = page.viewportSize().width;
    await lookAt(page, `Models, ${state}, ${width}`);
    const words = await opus.innerText();
    const note = { offered: '', 'not offered': 'not offered now', removed: 'provider removed' };
    check(`the role names the model, ${state}, ${width}`, words.includes(MODEL), words);
    check(`and says how it is, ${state}, ${width}`, words.includes(note[state]), words);
    if (note[state]) {
      const cut = await opus.getByText(note[state], { exact: true }).evaluate((el) => {
        const r = el.getBoundingClientRect();
        return r.right > el.closest('button').getBoundingClientRect().right;
      });
      check(`the note is never cut off, ${state}, ${width}`, !cut);
    }
    await page.screenshot({ path: `${shots}/models-${state.replace(' ', '-')}-${width}.png` });
    await go('Modules');
    const git = page.getByRole('dialog').getByRole('button', { name: 'Git options', exact: true });
    await git.waitFor();
    if (!(await page.locator('#setting-mod-git-commit-msg').isVisible())) await git.click();
    await page.locator('#setting-mod-git-commit-msg').scrollIntoViewIfNeeded();
    await lookAt(page, `Modules, ${state}, ${width}`);
    await page.screenshot({ path: `${shots}/git-${state.replace(' ', '-')}-${width}.png` });
    await go('Harnesses');
    const asking = page.locator('[data-sink-asking="claude"]');
    if (!(await asking.isVisible()))
      await page
        .getByRole('dialog')
        .getByRole('button', { name: /Claude Code/ })
        .first()
        .click();
    await asking.scrollIntoViewIfNeeded();
    await lookAt(page, `Harnesses, ${state}, ${width}`);
    await page.screenshot({ path: `${shots}/harnesses-${state.replace(' ', '-')}-${width}.png` });
    await page.keyboard.press('Escape');
  };

  const phoneLooks = async (state) => {
    const page = await open({ ...devices['iPhone 15'] }, '.sink-phone-page');
    await page.evaluate(
      ([key, value]) => {
        const all = JSON.parse(localStorage.getItem(key) ?? '{}');
        localStorage.setItem(key, JSON.stringify({ ...all, ...value }));
      },
      ['sink:phone-preferences:admin', { models: { claude: model } }],
    );
    await page.reload();
    await page.locator('.sink-phone-page').waitFor();
    await page.getByRole('button', { name: 'Phone Settings', exact: true }).click();
    await page.getByRole('button', { name: /Harnesses and models/ }).click();
    const seen = async (where) => {
      const text = await page.locator('body').innerText();
      check(`phone, ${where}, ${state}: names the model`, text.includes(MODEL), text.slice(0, 400));
      check(`phone, ${where}, ${state}: no internal name`, !/sink-[0-9a-f]{8}-/.test(text));
      const wide = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      check(`phone, ${where}, ${state}: nothing sticks out`, wide <= 0, wide);
      await page.screenshot({ path: `${shots}/phone-${where}-${state.replace(' ', '-')}.png` });
    };
    await seen('harnesses');
    await page.getByRole('button', { name: /Claude Code/ }).click();
    await seen('harness');
    await page.getByRole('button', { name: /Default model/ }).click();
    await seen('picker');
    await page.context().close();
  };

  const composer = async (state) => {
    await main.reload();
    const session = main.locator('[aria-label="Projects and sessions"] [role=button]', {
      hasText: 'names hello',
    });
    // The project stays unfolded once it was opened: its chats come a moment after the page.
    const there = await session
      .first()
      .waitFor({ timeout: 4000 })
      .then(
        () => true,
        () => false,
      );
    if (!there)
      await main
        .locator('[aria-label="Projects and sessions"] [role=button]', { hasText: project.name })
        .first()
        .click();
    await session.first().click();
    const pill = main.locator('button.sink-pill[data-kind="picker"]', { hasText: 'qwen3.8' });
    await pill.last().waitFor({ timeout: 10_000 });
    const words = `${await pill.last().innerText()} ${await pill.last().getAttribute('title')}`;
    check(`the chat's model by its name, ${state}`, !/sink-[0-9a-f]{8}-/.test(words), words);
  };

  for (const state of ['offered', 'not offered', 'removed']) {
    if (state === 'not offered') {
      listed = [];
      await recheck();
    }
    if (state === 'removed') {
      await api.delete(`${base}/api/providers/${provider.id}`);
      await main.waitForTimeout(1000);
    }
    await composer(state);
    await main.setViewportSize({ width: 1440, height: 900 });
    await sections(main, state);
    await main.setViewportSize({ width: 820, height: 900 });
    await sections(main, state);
    await main.setViewportSize({ width: 1440, height: 900 });
    await phoneLooks(state);
  }
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (err) {
  failed += 1;
  console.log('FAIL crashed', err?.message ?? err);
  await main?.screenshot({ path: `${shots}/crash.png` }).catch(() => {});
} finally {
  await browser.close();
  fake.closeAllConnections();
  fake.close();
}
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
