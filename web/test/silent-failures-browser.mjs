// A button, switch or dialog whose work fails on the server says so instead of doing nothing (ESLint rule
// `no-misused-promises`, 2026-12-09). The server's answer is made to fail for one kind of request at a time;
// each check fails on the code before this change (no message appeared).
// Run against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 SINK_PROJECT=/tmp/fk/projects/demo-project node web/test/silent-failures-browser.mjs
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const shots = process.env.SHOTS_DIR ?? '/tmp/silent-failures-shots';
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  } else console.log(`ok   ${name}`);
};
const fs = await import('node:fs');
fs.mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const json = async (r) => (await r).json();
const settingsNow = () => json(page.request.get(base + '/api/settings'));
const toastText = () =>
  page
    .locator('.sink-toast-banner')
    .allInnerTexts()
    .then((t) => t.join(' | '))
    .catch(() => '');
const waitToast = async (re, ms = 6000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (re.test(await toastText())) return true;
    await page.waitForTimeout(150);
  }
  return false;
};
const closeToasts = async () => {
  // Toasts close by themselves; wait until none is left so the next check starts clean.
  const end = Date.now() + 15000;
  while (Date.now() < end && (await page.locator('.sink-toast-banner').count()) > 0) {
    await page.waitForTimeout(250);
  }
};
// Fail every request of one method to one address while `work` runs.
const failing = async (method, match, work) => {
  const handler = (route) =>
    route.request().method() === method
      ? route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: '{"error":"test failure"}',
        })
      : route.fallback();
  await page.route(match, handler);
  try {
    await work();
  } finally {
    await page.unroute(match, handler);
  }
};
const openSection = async (name) => {
  if (!(await page.getByRole('dialog', { name: 'Settings' }).isVisible())) {
    await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  }
  await page.getByRole('button', { name, exact: true }).first().click();
};
const closeSettings = () => page.keyboard.press('Escape');

let projectId = null;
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
  await page.waitForTimeout(1500);
  check('a normal start shows no error', !/Could not/.test(await toastText()), await toastText());

  // 1. A switch in Settings → Chat.
  await openSection('Chat');
  const ring = page.getByRole('switch', { name: 'Show context ring' });
  const before = (await settingsNow()).chat.showContextInComposer;
  await failing('PATCH', '**/api/settings', async () => {
    await ring.click();
    check('Chat switch: a failed save says so', await waitToast(/Could not save the setting/));
  });
  await page.screenshot({ path: `${shots}/chat-switch-failed.png` });
  check(
    'Chat switch: the message shows on top of Settings, not under it',
    await page.evaluate(() => {
      const t = document.querySelector('.sink-toast-banner > *');
      if (!t) return false;
      const r = t.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return Boolean(hit && t.contains(hit));
    }),
  );
  check(
    'Chat switch: the setting stays as it was',
    (await settingsNow()).chat.showContextInComposer === before &&
      (await ring.getAttribute('aria-checked')) === String(before),
  );
  await closeToasts();
  await ring.click();
  await page.waitForTimeout(800);
  check(
    'Chat switch: a working save changes it, with no error',
    (await settingsNow()).chat.showContextInComposer === !before &&
      !/Could not/.test(await toastText()),
  );
  await ring.click();
  await page.waitForTimeout(800);

  // 2. A switch in Settings → Notifications.
  await openSection('Notifications');
  await failing('PATCH', '**/api/settings', async () => {
    await page.getByRole('switch', { name: 'Notify when agent finishes' }).click();
    check(
      'Notifications switch: a failed save says so',
      await waitToast(/Could not save the setting/),
    );
  });
  await closeToasts();

  // 3. A Module option in Settings → Modules (was `void`, silent before).
  await openSection('Modules');
  const wrap = page.getByRole('switch', { name: /word wrap/i }).first();
  if ((await wrap.count()) === 0) {
    // Options are folded: open the Code Editor's.
    await page
      .getByRole('button', { name: /Code Editor/ })
      .first()
      .click();
  }
  if ((await wrap.count()) > 0) {
    await failing('PATCH', '**/api/settings', async () => {
      await wrap.click();
      check('Modules option: a failed save says so', await waitToast(/Could not save the setting/));
    });
  } else check('Modules option: found the word wrap switch', false);
  await closeToasts();

  // 4. Settings → General → Diagnostics Refresh (the error was thrown away before).
  await openSection('General');
  await failing('GET', '**/api/diagnostics', async () => {
    await page.getByRole('button', { name: 'Refresh', exact: true }).first().click();
    check(
      'Diagnostics: a failed refresh says so',
      await waitToast(/Could not load the diagnostics/),
    );
  });
  await closeToasts();

  // 5. Restore defaults (was `void`, silent before).
  await openSection('Chat');
  await failing('PATCH', '**/api/settings', async () => {
    await page.getByRole('button', { name: 'Restore defaults', exact: true }).first().click();
    check(
      'Restore defaults: a failed save says so',
      await waitToast(/Could not restore the defaults/),
    );
  });
  await closeToasts();
  await closeSettings();

  // 6. Remove a project from the Sidebar (the dialog only stopped spinning before).
  const made = await json(
    page.request.post(base + '/api/projects', {
      data: { path: process.env.SINK_PROJECT ?? '/tmp/fk/projects/demo-project' },
    }),
  );
  projectId = made.project?.id;
  check('project added', Boolean(projectId), JSON.stringify(made));
  await page.reload();
  await main.waitFor();
  await page.waitForTimeout(1000);
  const row = page.getByText(made.project.name, { exact: true }).first();
  await row.click({ button: 'right' });
  await page.getByText('Remove from Sink', { exact: true }).click();
  const dialog = page.getByRole('dialog', { name: /Remove .* from Sink\?/ });
  await dialog.waitFor();
  await failing('DELETE', `**/api/projects/${projectId}*`, async () => {
    await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
    check('Remove project: a failure says so', await waitToast(/Could not remove the project/));
  });
  await page.screenshot({ path: `${shots}/remove-project-failed.png` });
  check('Remove project: the dialog stays open', await dialog.isVisible());
  check(
    'Remove project: the button is usable again',
    await dialog.getByRole('button', { name: 'Remove', exact: true }).isEnabled(),
  );
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();

  // 7. Rename and delete a session (said before too; now without a stray promise).
  const session = (
    await json(
      page.request.post(base + '/api/sessions', {
        data: { projectId, harnessId: 'pi', text: 'hello there' },
      }),
    )
  ).session;
  const layout = (await json(page.request.get(base + '/api/bootstrap'))).layout;
  await page.request.put(base + '/api/layout', {
    data: { layout: { ...layout, activeProjectId: projectId, activeSessionId: session.id } },
  });
  await page.reload();
  await main.waitFor();
  await page.waitForTimeout(1500);
  // Open the project in the Sidebar to show its sessions.
  await page
    .locator('[data-container-id="sidebar"]')
    .getByText(made.project.name, { exact: true })
    .first()
    .click();
  const target = page
    .locator('[role=button]', { hasText: session.customLabel || session.title || 'hello there' })
    .last();
  await target.waitFor();
  await target.click({ button: 'right' });
  await page.getByText('Rename', { exact: true }).click();
  const rename = page.getByRole('dialog', { name: 'Rename session' });
  await rename.waitFor();
  await rename.getByRole('textbox').fill('Renamed by test');
  await failing('PATCH', `**/api/sessions/${session.id}`, async () => {
    await rename.getByRole('button', { name: 'Save', exact: true }).click();
    check('Rename session: a failure says so', await waitToast(/Could not rename/));
  });
  check('Rename session: the dialog stays open', await rename.isVisible());
  await closeToasts();
  await rename.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForTimeout(800);
  check('Rename session: a working save closes the dialog', !(await rename.isVisible()));
  check(
    'Rename session: the name is saved',
    (await json(page.request.get(`${base}/api/sessions/${session.id}`))).session.customLabel ===
      'Renamed by test',
  );
  await page.getByText('Renamed by test', { exact: true }).first().click({ button: 'right' });
  const deleteItem = page.getByText('Delete', { exact: true });
  await page.waitForTimeout(300);
  if ((await deleteItem.count()) === 0) {
    console.log('note: this harness offers no Delete; delete not checked');
    await page.keyboard.press('Escape');
  } else {
    await deleteItem.click();
    const del = page.getByRole('dialog', { name: 'Delete session?' });
    await del.waitFor();
    await failing('DELETE', `**/api/sessions/${session.id}`, async () => {
      await del.getByRole('button', { name: 'Delete', exact: true }).click();
      check('Delete session: a failure says so', await waitToast(/Could not delete/));
    });
    check('Delete session: the dialog stays open', await del.isVisible());
    await del.getByRole('button', { name: 'Cancel', exact: true }).click();
  }

  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (err) {
  failed += 1;
  console.log('FAIL crashed', err);
  await page.screenshot({ path: `${shots}/crash.png` }).catch(() => {});
} finally {
  if (projectId) await page.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  await browser.close();
}
console.log(`${checks - failed}/${checks} checks passed`);
process.exit(failed ? 1 : 0);
