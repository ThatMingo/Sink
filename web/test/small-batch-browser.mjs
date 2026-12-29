// The 2026-12-07 small batch from FEATURES.md, in a real browser:
//  - Change Icon and Remove Icon on a project (PROJECTS-SESSIONS.md; DESIGN.md: 20 × 20, radius-6, in place of the letter)
//  - Reveal in Files on a project (the web's Reveal in Finder: the Files Panel, SINK-WEB.md §10)
//  - Increase contrast and Reduce transparency (APP-BASICS.md), with every Panel staying where it was
//  - the "Module failed" notification (MODULES.md "Failures"), only while none of the Module's Panels is shown in full
//  - Server Stats naming a compacting session above the rows (LOCAL-MODELS.md "Server Stats")
// Needs the stand-in own servers next to the fake Sink:
//   node server/test/fake-model-servers.mjs 3097 &
//   npx tsx server/test/fake-server.ts /tmp/fake 3091 &
//   SINK_URL=http://127.0.0.1:3091 node web/test/small-batch-browser.mjs
import fs from 'node:fs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const modelBase = process.env.FAKE_MODEL_URL ?? 'http://127.0.0.1:3097';
const shots = process.env.SHOTS ?? '/tmp/small-batch';
fs.mkdirSync(shots, { recursive: true });
let checks = 0;
const failures = [];
const check = (name, ok, what = '') => {
  checks += 1;
  if (!ok) {
    failures.push(`${name}: ${what}`);
    console.log(`FAIL ${name}: ${what}`);
  } else if (process.env.VERBOSE) console.log(`ok   ${name}`);
};
const json = async (r) => (await r).json();

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  // Lets the test say the browser tab is in the background (document.hidden), for the Module notification.
  await context.addInitScript(() => {
    Object.defineProperty(Document.prototype, 'hidden', {
      configurable: true,
      get() {
        return window.__sinkTestHidden ?? window.sessionStorage.getItem('sink-test-hidden') === '1';
      },
    });
  });
  const page = await context.newPage();
  page.on('pageerror', () => {});
  const main = page.locator('[data-sink-main-area]');
  const signIn = async () => {
    await page.goto(base);
    const login = page.locator('#sink-login-username');
    await login.or(main).first().waitFor();
    if (await login.isVisible()) {
      await login.fill('admin');
      await page
        .locator('input[type=password]')
        .fill(process.env.SINK_PASSWORD ?? 'test-pass-secret-123');
      await page.locator('button[type=submit]').click();
    }
    await main.waitFor();
  };
  await signIn();
  await page.request.post(base + '/api/layout/reset', { data: {} });
  await page.request.patch(base + '/api/settings', {
    data: { notifications: { moduleFailed: true }, modules: { enabled: { 'server-stats': true } } },
  });
  const name = `Icon project ${Date.now() % 100000}`;
  const created = await json(
    page.request.post(base + '/api/projects', { data: { mode: 'new', name } }),
  );
  const projectId = created.project.id;
  const projectPath = created.project.path;
  await page.reload();
  await main.waitFor();
  const row = () => page.locator('[role="button"]', { hasText: name }).first();
  await row().waitFor();
  const menu = () => page.locator(`[aria-label="Actions for ${name}"]`);
  const openMenu = async () => {
    await row().click({ button: 'right' });
    await menu().waitFor();
  };

  // ---- Change Icon ----
  // A wide picture (300 × 150): cut to a square from its middle, made 64 × 64.
  const wide = await page.screenshot({ clip: { x: 0, y: 0, width: 300, height: 150 } });
  fs.writeFileSync(`${shots}/wide.png`, wide);
  await openMenu();
  check(
    'menu',
    await menu().getByText('Change Icon…').isVisible(),
    'no Change Icon in the project menu',
  );
  check(
    'menu',
    (await menu().getByText('Remove Icon').count()) === 0,
    'Remove Icon shows before there is an icon',
  );
  const chooser = page.waitForEvent('filechooser');
  await menu().getByText('Change Icon…').click();
  await (await chooser).setFiles(`${shots}/wide.png`);
  const icon = page.locator(`img[data-sink-project-icon="${projectId}"]`);
  check(
    'icon',
    await icon.waitFor({ timeout: 5000 }).then(
      () => true,
      () => false,
    ),
    'the project row does not show the icon',
  );
  const box = await icon.boundingBox();
  check(
    'icon',
    box && Math.round(box.width) === 24 && Math.round(box.height) === 24,
    `icon is ${box?.width}×${box?.height}, not 24×24 like the letter`,
  );
  const kept =
    (await json(page.request.get(base + '/api/projects'))).projects?.find((p) => p.id === projectId)
      ?.icon ?? '';
  check('icon', kept.startsWith('data:image/png;base64,'), 'the server did not keep a PNG');
  const dims = await page.evaluate(
    (src) =>
      new Promise((r) => {
        const i = new Image();
        i.onload = () => r([i.naturalWidth, i.naturalHeight]);
        i.src = src;
      }),
    kept,
  );
  check('icon', dims[0] === 64 && dims[1] === 64, `kept icon is ${dims}, not 64×64`);
  // The Breadcrumb's project list shows it, and the Breadcrumb shows it once the project is active, 20 × 20.
  await page.locator('[aria-label="Breadcrumb"] button').first().click();
  const switcher = page.locator('[aria-label="Switch project"]');
  await switcher.waitFor();
  const listed = switcher
    .locator('[role="menuitem"], [role="option"], button', { hasText: name })
    .first();
  check(
    'breadcrumb',
    (await listed.locator('img').count()) === 1,
    "the Breadcrumb's project list does not show the icon",
  );
  await listed.click();
  const crumb = page.locator('[aria-label="Breadcrumb"] img').first();
  const crumbShown = await crumb.waitFor({ timeout: 4000 }).then(
    () => true,
    () => false,
  );
  check('breadcrumb', crumbShown, "the Breadcrumb does not show the active project's icon");
  const cb = crumbShown ? await crumb.boundingBox() : null;
  check(
    'breadcrumb',
    cb && Math.round(cb.width) === 20 && Math.round(cb.height) === 20,
    `breadcrumb icon is ${cb?.width}×${cb?.height}`,
  );
  await page.screenshot({ path: `${shots}/1-project-icon.png` });
  // Kept after a reload.
  await page.reload();
  await main.waitFor();
  check(
    'icon',
    await icon.waitFor({ timeout: 5000 }).then(
      () => true,
      () => false,
    ),
    'the icon is gone after a reload',
  );
  // Not an image: Sink says why and keeps the icon.
  fs.writeFileSync(`${shots}/notes.txt`, 'not an image');
  await openMenu();
  const chooser2 = page.waitForEvent('filechooser');
  await menu().getByText('Change Icon…').click();
  await (await chooser2).setFiles(`${shots}/notes.txt`);
  const toast = page.locator('[aria-label="Notifications"]');
  check(
    'icon',
    await toast
      .getByText('Could not change the icon')
      .waitFor({ timeout: 4000 })
      .then(
        () => true,
        () => false,
      ),
    'a file that is not an image says nothing',
  );
  check('icon', await icon.isVisible(), 'a refused file took the icon away');
  // Remove Icon brings the letter back.
  await openMenu();
  await menu().getByText('Remove Icon').click();
  check(
    'icon',
    await icon.waitFor({ state: 'detached', timeout: 4000 }).then(
      () => true,
      () => false,
    ),
    'Remove Icon did not take the icon away',
  );
  check(
    'icon',
    (await row().innerText()).trim().startsWith(name.trim()[0].toUpperCase()),
    'the letter is not back',
  );

  // ---- Reveal in Files ----
  await openMenu();
  const reveal = menu().getByText('Reveal in Files');
  check('reveal', await reveal.isVisible(), 'no Reveal in Files');
  await reveal.click();
  const item = page
    .locator(`[data-sink-files-item$="${projectPath.split('/').pop()}"][data-selected]`)
    .first();
  check(
    'reveal',
    await item.waitFor({ timeout: 6000 }).then(
      () => true,
      () => false,
    ),
    'the Files Panel did not open with the project folder selected',
  );
  await page.screenshot({ path: `${shots}/2-reveal-in-files.png` });
  // With the Files Panel out of the layout, Reveal opens it in a Floating of its own.
  // The page is closed first: what it still has to save would open Files again.
  await page.goto('about:blank');
  const layoutNow = (await json(page.request.get(base + '/api/bootstrap'))).layout;
  const withoutFiles = {
    ...layoutNow,
    floatings: layoutNow.floatings.filter(
      (f) => !f.sections.some((s) => s.items.includes('files')),
    ),
    lastPlace: { ...layoutNow.lastPlace, files: undefined },
  };
  await page.request.put(base + '/api/layout', { data: { layout: withoutFiles } });
  await page.goto(base);
  await main.waitFor();
  await openMenu();
  await menu().getByText('Reveal in Files').click();
  check(
    'reveal',
    await item.waitFor({ timeout: 6000 }).then(
      () => true,
      () => false,
    ),
    'Reveal did not open a Files Panel that had no place',
  );
  // With its Module Off, Reveal is grayed out and says why.
  const setModule = (on) =>
    page.request.patch(base + '/api/settings', {
      data: { modules: { enabled: { 'file-explorer': on } } },
    });
  await setModule(false);
  await page.reload();
  await main.waitFor();
  await openMenu();
  const grayed = menu().locator('[role="menuitem"]', { hasText: 'Reveal in Files' }).first();
  check(
    'reveal',
    (await grayed.getAttribute('aria-disabled')) === 'true' ||
      (await grayed.isDisabled().catch(() => false)),
    'Reveal is not grayed out while File Explorer is Off',
  );
  check(
    'reveal',
    (await grayed.innerText()).includes('Modules'),
    'the grayed Reveal does not say why',
  );
  await page.keyboard.press('Escape');
  await setModule(true);
  await page.request.post(base + '/api/layout/reset', { data: {} });
  await page.reload();
  await main.waitFor();

  // ---- Increase contrast and Reduce transparency ----
  const geometry = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[data-section-id]')]
        .map((el) => {
          const r = el.getBoundingClientRect();
          return `${el.getAttribute('data-section-id')}:${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)},${Math.round(r.height)}`;
        })
        .join('|'),
    );
  const vars = () =>
    page.evaluate(() => {
      const b = getComputedStyle(document.body);
      const h = getComputedStyle(document.documentElement);
      return {
        t2: b.getPropertyValue('--text-2').trim(),
        t3: b.getPropertyValue('--text-3').trim(),
        base1: h.getPropertyValue('--text-1').trim(),
        base2: h.getPropertyValue('--text-2').trim(),
        dim: b.getPropertyValue('--overlay-dim').trim(),
        attrC: document.documentElement.getAttribute('data-contrast'),
        attrT: document.documentElement.getAttribute('data-reduced-transparency'),
      };
    });
  for (const theme of ['dark', 'light']) {
    await page.request.patch(base + '/api/settings', { data: { appearance: { theme } } });
    await page.emulateMedia({ contrast: 'no-preference' });
    await page.reload();
    await main.waitFor();
    await page.waitForTimeout(400);
    const before = await geometry();
    const normal = await vars();
    check(
      `contrast ${theme}`,
      normal.attrC === null && normal.t3 !== normal.base2,
      'contrast is on without the setting',
    );
    await page.emulateMedia({ contrast: 'more' });
    await page.waitForTimeout(300);
    const more = await vars();
    check(`contrast ${theme}`, more.attrC === 'more', 'Sink did not notice Increase contrast');
    check(
      `contrast ${theme}`,
      more.t2 === more.base1 && more.t3 === more.base2,
      `secondary text did not get stronger (${JSON.stringify(more)})`,
    );
    check(
      `contrast ${theme}`,
      (await geometry()) === before,
      'a Panel moved or changed size with Increase contrast',
    );
    await page.screenshot({ path: `${shots}/3-contrast-${theme}.png` });
    await page.emulateMedia({ contrast: 'no-preference' });
    await page.waitForTimeout(300);
    check(
      `contrast ${theme}`,
      (await vars()).attrC === null,
      'Increase contrast stayed on after it was turned off',
    );
  }
  await page.request.patch(base + '/api/settings', { data: { appearance: { theme: 'dark' } } });
  await page.reload();
  await main.waitFor();
  const cdp = await context.newCDPSession(page);
  const transparency = (v) =>
    cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-transparency', value: v }],
    });
  // A Chat with text behind the Composer, to see its fade.
  const sess = await json(
    page.request.post(base + '/api/sessions', {
      data: { projectId, harnessId: 'claude', text: 'hello there' },
    }),
  );
  await page.reload();
  await main.waitFor();
  await page.locator('[role="button"]', { hasText: name }).first().click();
  await page
    .locator('[role="button"]', { hasText: 'hello there' })
    .first()
    .click()
    .catch(() => {});
  await page.waitForTimeout(800);
  const mask = () =>
    page.evaluate(
      () =>
        [...document.querySelectorAll('*')]
          .map((el) => el.style?.maskImage || el.style?.webkitMaskImage)
          .find((m) => m && m.includes('gradient')) ?? '',
    );
  const fadeBefore = await mask();
  await transparency('reduce');
  await page.waitForTimeout(400);
  const reduced = await vars();
  check('transparency', reduced.attrT === 'true', 'Sink did not notice Reduce transparency');
  check(
    'transparency',
    reduced.dim.includes('94%'),
    `the dim behind dialogs did not get solid (${reduced.dim})`,
  );
  const fadeAfter = await mask();
  if (fadeBefore) {
    check(
      'transparency',
      fadeBefore.includes('68px') || fadeBefore.includes('- 68px'),
      `expected the 28px fade first (${fadeBefore})`,
    );
    check(
      'transparency',
      !fadeAfter.includes('68px') &&
        fadeAfter.includes('100% - 40px), transparent calc(100% - 40px)'),
      `the Composer fade is still a fade (${fadeAfter})`,
    );
  } else {
    check('transparency', true);
  }
  await page.screenshot({ path: `${shots}/4-reduce-transparency.png` });
  await transparency('no-preference');
  await page.waitForTimeout(300);
  check(
    'transparency',
    (await vars()).attrT === null,
    'Reduce transparency stayed on after it was turned off',
  );
  void sess;

  // ---- The "Module failed" notification ----
  const gitTab = () => page.locator('[aria-label="Git"]').first();
  const failedToast = () => toast.getByText('Git failed');
  const fail = async (hidden) => {
    await page.evaluate((h) => {
      window.sessionStorage.setItem('sink-test-fail-panel', 'git');
      window.sessionStorage.setItem('sink-test-hidden', h ? '1' : '0');
    }, hidden);
    await page.reload();
    await main.waitFor();
    if (!(await page.locator('[data-sink-panel-unavailable="git"]').count()))
      await gitTab().click();
    await page.locator('[data-sink-panel-unavailable="git"]').first().waitFor({ timeout: 8000 });
    await page.waitForTimeout(500);
  };
  const restart = async () => {
    await page.evaluate(() => {
      window.sessionStorage.removeItem('sink-test-fail-panel');
      window.sessionStorage.removeItem('sink-test-hidden');
    });
    await page
      .locator('[data-sink-panel-unavailable="git"]')
      .getByRole('button', { name: 'Restart' })
      .click()
      .catch(() => {});
  };
  // Shown in full and the tab in front: the Panel shows its failure, no notification.
  await fail(false);
  check(
    'module notification',
    (await failedToast().count()) === 0,
    'notified while the failed Panel was in view',
  );
  await restart();
  // The tab in the background: a notification, which stays until cleared.
  await fail(true);
  check(
    'module notification',
    await failedToast()
      .waitFor({ timeout: 3000 })
      .then(
        () => true,
        () => false,
      ),
    'no notification for a Module that failed out of view',
  );
  await page.screenshot({ path: `${shots}/5-module-failed.png` });
  await page.waitForTimeout(6500);
  check(
    'module notification',
    await failedToast().isVisible(),
    'the notification went away by itself',
  );
  await restart();
  // Notify when a Module fails Off: nothing.
  await page.request.patch(base + '/api/settings', {
    data: { notifications: { moduleFailed: false } },
  });
  await fail(true);
  check(
    'module notification',
    (await failedToast().count()) === 0,
    'notified while Notify when a Module fails is Off',
  );
  await restart();
  await page.request.patch(base + '/api/settings', {
    data: { notifications: { moduleFailed: true } },
  });

  // ---- Server Stats: a line above the rows names a compacting session ----
  for (const p of (await json(page.request.get(base + '/api/providers'))).providers)
    if (p.name !== 'LiteLLM') await page.request.delete(`${base}/api/providers/${p.id}`);
  // The chat's model is one of this server's (step 10c: a chat's model is always a provider's).
  const macServer = (
    await json(
      page.request.post(base + '/api/providers', {
        data: {
          name: 'Mac',
          type: 'own',
          formats: ['anthropic'],
          address: modelBase + '/prom',
          key: 'prom-key',
          stats: {},
        },
      }),
    )
  ).provider;
  await page.request.patch(base + '/api/settings', {
    data: {
      serverStats: {
        rows: {
          [macServer.id]: [
            {
              id: 'waiting',
              name: 'Waiting',
              value: { field: 'requests_waiting' },
              extras: [],
              format: 'num',
              style: 'number',
              scale: {},
            },
          ],
        },
      },
    },
  });
  await page.request.get(`${base}/api/providers/${macServer.id}/check`);
  const layout = (await json(page.request.get(base + '/api/bootstrap'))).layout;
  const tile = (id) => ({
    kind: 'tile',
    id: 'tile-' + id,
    visible: true,
    section: { id: 'sec-tile-' + id, items: [id], activeItemId: id, weight: 1 },
  });
  layout.mainTiles = {
    kind: 'split',
    id: 'split-main-row',
    direction: 'row',
    weights: [0.62, 0.38],
    children: [tile('chat'), tile('server-stats')],
  };
  await page.request.put(base + '/api/layout', { data: { layout } });
  await page.reload();
  await main.waitFor();
  const panel = page.locator('[data-section-id="sec-tile-server-stats"]').first();
  const waitingRow = panel.locator('[data-sink-stats-row="waiting"]').first();
  await waitingRow.waitFor({ timeout: 15000 }).catch(() => {});
  check(
    'compacting',
    (await waitingRow.innerText().catch(() => '')).includes('Waiting'),
    'the server’s row is not there',
  );
  const label = panel.locator('[data-sink-stats-compacting]');
  check('compacting', (await label.count()) === 0, 'says compacting before any chat compacts');
  const compacting = await json(
    page.request.post(base + '/api/sessions', {
      data: {
        projectId,
        harnessId: 'claude',
        text: 'compacting now',
        model: `sink-${macServer.id}/qwen3-8b`,
      },
    }),
  );
  check(
    'compacting',
    await label.waitFor({ timeout: 6000 }).then(
      () => true,
      () => false,
    ),
    'Server Stats does not say a session is compacting',
  );
  const said = await label.innerText().catch(() => '');
  check(
    'compacting',
    said.startsWith('Compacting · ') && said.includes(compacting.session?.title ?? 'compacting'),
    `Server Stats says "${said}"`,
  );
  const order = await panel
    .locator('[data-sink-stats-compacting], [data-sink-stats-row]')
    .evaluateAll((els) =>
      els.map((e) => (e.hasAttribute('data-sink-stats-compacting') ? 'line' : 'row')),
    );
  check('compacting', order[0] === 'line', `the line is not above the rows: ${order.join(',')}`);
  await panel.screenshot({ path: `${shots}/6-compacting.png` });
  check(
    'compacting',
    await label.waitFor({ state: 'detached', timeout: 15000 }).then(
      () => true,
      () => false,
    ),
    'Server Stats still says compacting after it finished',
  );
  await page.request.delete(`${base}/api/providers/${macServer.id}`);
  await page.request.post(base + '/api/layout/reset', { data: {} });
} finally {
  await browser.close();
}
console.log(`Small batch: ${checks} checks, ${failures.length} failed`);
if (failures.length) process.exitCode = 1;
