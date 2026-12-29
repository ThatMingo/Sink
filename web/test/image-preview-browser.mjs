// An attached picture opens large, over the whole page: from the composer before sending, from a sent message and from
// one steered into a turn, on the desktop and the phone (CHAT.md "Composer").
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/image-preview-browser.mjs
// SHOTS: a folder for screenshots.
import path from 'node:path';
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const { createDefaultLayoutState, dropPanelOnContainer, updateContainerConfig } = await import(
  new URL('../../shared/dist/index.js', import.meta.url).href
);
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
let checks = 0;
let failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`);
};

const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);
const desktop = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: process.env.SHOTS ? 2 : 1,
});
const call = async (url, options = {}) => {
  const res = await desktop.request.fetch(`${base}/api${url}`, { method: 'POST', ...options });
  if (!res.ok()) throw new Error(`${url}: ${await res.text()}`);
  return res.json();
};
/** A picture as big as a photo, drawn by the browser itself. */
const picture = async (from, to) => {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1200 } });
  await page.setContent(
    `<body style="margin:0;height:100vh;background:radial-gradient(circle at 70% 30%,#fff3c4 0 9%,transparent 9.5%),linear-gradient(${from},${to} 60%,#24402f 60.3%,#10231a)">`,
  );
  const shot = await page.screenshot();
  await page.close();
  return shot;
};

let projectId = null;
try {
  const [blue, red] = await Promise.all([
    picture('#5b8fd6', '#f6c79b'),
    picture('#7a2f5c', '#f08a4b'),
  ]);
  await call('/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
  const { project } = await call('/projects', {
    data: { mode: 'new', name: `Pictures ${Date.now()}` },
  });
  projectId = project.id;
  const upload = async (name, buffer) =>
    (await call('/attachments', { multipart: { file: { name, mimeType: 'image/png', buffer } } }))
      .attachment;
  const { session } = await call('/sessions', {
    data: {
      projectId,
      harnessId: 'claude',
      text: 'Work long on this',
      attachments: [await upload('Sent.png', blue)],
    },
  });
  await new Promise((r) => setTimeout(r, 1200));
  await call(`/sessions/${session.id}/steer`, {
    data: { text: 'And mind this', attachments: [await upload('Steered.png', red)] },
  });
  const working = async () =>
    Boolean((await call(`/sessions/${session.id}`, { method: 'GET' })).session.activeTurnId);

  const open = async (page, where, name) => {
    const button = page.getByRole('button', { name, exact: true }).first();
    const dialog = page.getByRole('dialog', { name, exact: true });
    // A working chat follows its end until the user scrolls, so a picture above the view is scrolled to as a user does.
    const size = page.viewportSize();
    await button.waitFor({ state: 'attached' });
    for (let i = 0; i < 20 && ((await button.boundingBox())?.y ?? 0) < 80; i += 1) {
      await page.mouse.move(size.width / 2, size.height / 2);
      await page.mouse.wheel(0, -100);
      await page.waitForTimeout(100);
    }
    const ok = await button.click({ timeout: 4000 }).then(
      () => true,
      () => false,
    );
    check(`${where}: ${name} can be clicked`, ok);
    if (!ok) return null;
    await dialog.waitFor({ timeout: 4000 }).catch(() => {});
    const img = dialog.getByRole('img', { name });
    await img.evaluate((el) => el.decode()).catch(() => {});
    // The frame's corner is as round as the picture's plus the frame's width, in every corner style (DESIGN.md).
    const corners = await img.evaluate((el) => {
      const root = document.documentElement;
      const before = root.getAttribute('data-corners');
      const px = (node, what) => parseFloat(getComputedStyle(node)[what]);
      const all = ['rounded', 'soft', 'square'].map((style) => {
        root.setAttribute('data-corners', style);
        const frame = el.parentElement;
        return {
          style,
          frame: px(frame, 'borderBottomRightRadius'),
          picture: px(el, 'borderBottomRightRadius'),
          width: px(frame, 'paddingBottom'),
        };
      });
      if (before === null) root.removeAttribute('data-corners');
      else root.setAttribute('data-corners', before);
      return all;
    });
    check(
      `${where}: ${name}'s frame fits the picture's corners`,
      corners.every((c) => c.picture > 0 && c.frame === c.picture + c.width),
      JSON.stringify(corners),
    );
    const seen = await img
      .evaluate((el) => {
        const box = el.getBoundingClientRect();
        const overlay = el.closest('[role="dialog"]');
        const covered = [];
        // Over the whole page, sidebar and bars included, nothing may lie on top of it.
        for (let i = 1; i < 20; i += 1)
          for (let j = 1; j < 20; j += 1) {
            const hit = document.elementFromPoint((innerWidth * i) / 20, (innerHeight * j) / 20);
            if (!overlay.contains(hit)) covered.push(`${i},${j}`);
          }
        return {
          loaded: el.naturalWidth === 1600,
          ratio: box.width / box.height,
          inside:
            box.left >= 0 &&
            box.top >= 0 &&
            box.right <= innerWidth &&
            box.bottom <= innerHeight &&
            box.width > 0,
          share: Math.max(box.width / innerWidth, box.height / innerHeight),
          covered: covered.length,
        };
      })
      .catch(() => null);
    check(
      `${where}: ${name} shows large, whole and on top`,
      Boolean(seen) &&
        seen.loaded &&
        seen.inside &&
        seen.covered === 0 &&
        seen.share > 0.7 &&
        Math.abs(seen.ratio - 4 / 3) < 0.02,
      JSON.stringify(seen),
    );
    if (process.env.SHOTS)
      await page.screenshot({
        path: path.join(process.env.SHOTS, `${where}-${name}`.replaceAll(' ', '-')),
      });
    return { dialog, button };
  };
  const closed = async (what, dialog) =>
    check(
      what,
      await dialog.waitFor({ state: 'detached', timeout: 3000 }).then(
        () => true,
        () => false,
      ),
    );
  const attach = async (page, scope) => {
    await scope.locator('input[type="file"]').last().setInputFiles({
      name: 'Attached.png',
      mimeType: 'image/png',
      buffer: blue,
    });
    await page.getByRole('button', { name: 'Attached.png' }).first().waitFor();
  };

  const page = await desktop.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(base);
  await page.locator('[data-sink-main-area]').waitFor();
  const { layout } = await call('/bootstrap', { method: 'GET' });
  await page.goto('about:blank');
  await call('/layout', {
    method: 'PUT',
    data: {
      layout: {
        ...createDefaultLayoutState(),
        activeProjectId: projectId,
        activeSessionId: session.id,
      },
      baseRevision: layout.revision,
      saveId: `ip${Date.now()}`,
    },
  });
  await page.goto(base);
  await page.locator('[data-steer-message]').first().waitFor();
  await attach(page, page);
  if (process.env.SHOTS)
    await page.screenshot({ path: path.join(process.env.SHOTS, 'desktop-chat.png') });
  for (const name of ['Attached.png', 'Sent.png', 'Steered.png']) {
    let shown = await open(page, 'desktop', name);
    if (!shown) continue;
    await page.keyboard.press('Escape');
    await closed(`desktop: Escape closes ${name}`, shown.dialog);
    check(
      `desktop: the keyboard is back on ${name}`,
      await shown.button.evaluate((el) => el === document.activeElement),
    );
    shown = await open(page, 'desktop', name);
    await page.mouse.click(8, 450);
    await closed(`desktop: a click beside ${name} closes it`, shown.dialog);
    shown = await open(page, 'desktop', name);
    await shown.dialog.getByRole('img').click();
    check(`desktop: a click on ${name} itself keeps it open`, await shown.dialog.isVisible());
    await shown.dialog.getByRole('button', { name: 'Close preview' }).click();
    await closed(`desktop: Close closes ${name}`, shown.dialog);
  }
  check('Escape on a picture leaves the agent working', await working());

  await page.route('**/api/attachments/**', (route) => route.abort());
  await page.reload();
  await page.locator('[data-steer-message]').first().waitFor();
  await page.getByRole('button', { name: 'Sent.png', exact: true }).first().click();
  check(
    'a picture that is gone says so',
    await page
      .getByText('Couldn’t open this picture.')
      .waitFor({ timeout: 4000 })
      .then(
        () => true,
        () => false,
      ),
  );
  await page.unroute('**/api/attachments/**');

  // The Chat in a bar shows as an icon with a popup: Escape closes the picture, not the popup it was opened from.
  const now = (await call('/bootstrap', { method: 'GET' })).layout;
  await page.goto('about:blank');
  const inBar = dropPanelOnContainer(
    updateContainerConfig(now, 'topBar', { enabled: true, visible: true }),
    'chat',
    'topBar',
    { kind: 'insert-section', index: 0 },
  );
  await call('/layout', {
    method: 'PUT',
    data: { layout: inBar, baseRevision: now.revision, saveId: `ib${Date.now()}` },
  });
  await page.goto(base);
  await page.locator('[data-sink-panel-icon="chat"] button').first().click();
  await page.locator('[data-steer-message]').first().waitFor();
  const inPopup = await open(page, 'popup', 'Steered.png');
  await page.keyboard.press('Escape');
  await closed('popup: Escape closes the picture', inPopup.dialog);
  check('popup: the Chat stays open', await inPopup.button.isVisible());
  await page.keyboard.press('Escape');
  await closed('popup: the next Escape closes the Chat', inPopup.button);
  await page.close();

  for (const colorScheme of ['light', 'dark']) {
    const phone = await browser.newContext({
      ...devices['iPhone 15'],
      colorScheme,
      storageState: await desktop.storageState(),
    });
    const phonePage = await phone.newPage();
    phonePage.setDefaultTimeout(8000);
    await phonePage.goto(`${base}/?phone-session=${session.id}`);
    await phonePage.locator('[data-steer-message]').first().waitFor();
    await attach(phonePage, phonePage.locator('.sink-phone-message-box'));
    for (const name of ['Attached.png', 'Sent.png', 'Steered.png']) {
      const shown = await open(phonePage, `phone ${colorScheme}`, name);
      if (!shown) continue;
      await shown.dialog.getByRole('button', { name: 'Close preview' }).tap();
      await closed(`phone ${colorScheme}: Close closes ${name}`, shown.dialog);
    }
    await phone.close();
  }
} catch (err) {
  check('the test ran to its end', false, err instanceof Error ? err.message : String(err));
} finally {
  if (projectId) await desktop.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  await browser.close();
}
console.log(`Image preview: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
