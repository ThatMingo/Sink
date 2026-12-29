// Run against the fake server with SINK_FAKE_PUSH_CAPTURE set to the same file.
import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const { chromium, request } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const origin = process.env.SINK_URL ?? 'http://127.0.0.1:3375';
const capture = process.env.SINK_FAKE_PUSH_CAPTURE;
assert.ok(capture, 'Set SINK_FAKE_PUSH_CAPTURE to the fake server capture file.');
const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});
const otherDevice = await request.newContext({ baseURL: origin });
const ecdh = createECDH('prime256v1');
const subscription = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/sink-test-' + randomBytes(8).toString('hex'),
  keys: {
    p256dh: ecdh.generateKeys().toString('base64url'),
    auth: randomBytes(16).toString('base64url'),
  },
};
const login = { username: 'admin', password: 'test-pass-secret-123' };

async function api(client, path, method = 'GET', data) {
  const response = await client.fetch(origin + '/api' + path, { method, data });
  assert.ok(response.ok(), await response.text());
  return response.json();
}

async function until(get, match = Boolean) {
  let value;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    value = await get();
    if (match(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 75));
  }
  throw new Error('Timed out waiting for phone notification state: ' + JSON.stringify(value));
}

async function outgoing() {
  const lines = await readFile(capture, 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  return lines
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

try {
  await context.addInitScript((data) => {
    const saved = () => window.localStorage.getItem('mock-push-subscription');
    Object.defineProperty(Notification, 'permission', {
      get: () => (saved() ? 'granted' : 'default'),
    });
    const active = {
      endpoint: data.endpoint,
      toJSON: () => data,
      unsubscribe: async () => {
        window.localStorage.removeItem('mock-push-subscription');
        return true;
      },
    };
    PushManager.prototype.getSubscription = async () => (saved() ? active : null);
    PushManager.prototype.subscribe = async (options) => {
      if (
        !navigator.userActivation.isActive ||
        !options.userVisibleOnly ||
        !options.applicationServerKey
      ) {
        throw new Error('Notifications need a user gesture and the VAPID public key.');
      }
      window.localStorage.setItem('mock-push-subscription', 'yes');
      return active;
    };
  }, subscription);

  const missingLogin = await context.request.get(origin + '/api/phone/notifications');
  assert.equal(missingLogin.status(), 401);
  await api(context.request, '/auth/login', 'POST', login);
  await api(otherDevice, '/auth/login', 'POST', login);
  const refused = await context.request.put(origin + '/api/phone/notifications', {
    data: { ...subscription, endpoint: 'https://example.com' },
  });
  assert.equal(refused.status(), 400);

  const page = await context.newPage();
  await page.goto(origin);
  await page.getByRole('button', { name: 'Phone Settings' }).click();
  await page.getByRole('button', { name: 'Notifications', exact: true }).click();
  const toggle = page.getByRole('switch', { name: 'Notifications' });
  await toggle.click();
  await until(
    () => toggle.getAttribute('aria-checked'),
    (checked) => checked === 'true',
  );
  assert.equal(
    (await api(context.request, '/phone/notifications')).endpoint,
    subscription.endpoint,
  );
  assert.equal((await api(otherDevice, '/phone/notifications')).endpoint, null);

  const { project } = await api(otherDevice, '/projects', 'POST', {
    mode: 'new',
    name: 'Phone alerts test ' + randomBytes(4).toString('hex'),
  });
  const start = (text) =>
    api(otherDevice, '/sessions', 'POST', { projectId: project.id, harnessId: 'codex', text });
  const finished = (id) =>
    until(
      () => api(otherDevice, '/sessions/' + id),
      (chat) => chat.turns.some(({ status }) => status === 'completed'),
    );
  const { session: foreground } = await start('Read the foreground notes');
  const foregroundNotice = page
    .locator('[data-session-notification]')
    .filter({ hasText: foreground.title });
  await foregroundNotice.waitFor();
  await finished(foreground.id);
  assert.ok(!(await outgoing()).some(({ alert }) => alert.sessionId === foreground.id));
  const worker = context
    .serviceWorkers()
    .find((item) => item.url().endsWith('/phone-notifications.js'));
  assert.ok(worker);
  await page.close();

  const { session: background } = await start('Review the release');
  const { session: needsApproval } = await start('bigask to review changes');
  const bgIds = [background.id, needsApproval.id];
  const sent = await until(
    async () => (await outgoing()).filter(({ alert }) => bgIds.includes(alert.sessionId)),
    (found) => found.length === 2,
  );
  assert.deepEqual(sent.map(({ alert }) => alert.title).sort(), [
    'Approval needed',
    'Turn finished',
  ]);
  for (const { alert, encoding, signed } of sent) {
    assert.equal(encoding, 'aes128gcm');
    assert.equal(signed, true);
    assert.deepEqual(Object.keys(alert).sort(), ['sessionId', 'tag', 'title']);
  }

  // The phone's own choice: Failed on and Finished off, saved on the server (owner, 2026-12-25).
  const choosing = await context.newPage();
  await choosing.goto(origin);
  await choosing.getByRole('button', { name: 'Phone Settings' }).click();
  await choosing.getByRole('button', { name: 'Notifications', exact: true }).click();
  const pick = async (label, on) => {
    await choosing.getByRole('switch', { name: label }).click();
    await choosing.locator(`[role=switch][aria-label="${label}"][aria-checked=${on}]`).waitFor();
    await choosing.locator(`[role=switch][aria-label="${label}"]:enabled`).waitFor();
  };
  await pick('Agent failed', true);
  await pick('Agent finished', false);
  if (process.env.SINK_SCREENSHOTS)
    await choosing.screenshot({ path: process.env.SINK_SCREENSHOTS + '/notifications.png' });
  assert.deepEqual((await api(context.request, '/phone/notifications')).alerts, {
    finished: false,
    failed: true,
    approval: true,
  });
  assert.equal(
    (
      await context.request.put(origin + '/api/phone/notifications', {
        data: { ...subscription, alerts: { finished: 'yes' } },
      })
    ).status(),
    400,
  );
  // On the open page: a failure shows, a finished turn doesn't.
  const { session: quiet } = await start('Quiet please');
  await finished(quiet.id);
  const { session: broken } = await start('fail on this page');
  const notice = choosing.locator('[data-session-notification]');
  await notice.filter({ hasText: 'Turn failed' }).waitFor();
  assert.equal(await notice.filter({ hasText: quiet.title }).count(), 0);
  await choosing.close();
  // With the page closed: the same.
  const { session: brokenAway } = await start('fail while away');
  await until(
    async () => (await outgoing()).filter(({ alert }) => alert.sessionId === brokenAway.id),
    (found) => found.length === 1 && found[0].alert.title === 'Turn failed',
  );
  const { session: quietAway } = await start('Quiet while away');
  await finished(quietAway.id);
  assert.ok(
    !(await outgoing()).some(({ alert }) => [quietAway.id, broken.id].includes(alert.sessionId)),
  );

  // Bypass the external push provider. Run the real service worker with no app page open.
  const received = await worker.evaluate(
    async (alerts) => {
      const received = [];
      const show = self.registration.showNotification;
      try {
        // Headless Chromium has no OS notification permission for the worker.
        self.registration.showNotification = async (title, options) => {
          received.push({ title, tag: options.tag, sessionId: options.data.sessionId });
        };
        for (const alert of alerts) {
          const event = new PushEvent('push', { data: JSON.stringify(alert) });
          let shown;
          event.waitUntil = (promise) => {
            shown = promise;
          };
          self.dispatchEvent(event);
          await shown;
        }
      } finally {
        self.registration.showNotification = show;
      }
      return received;
    },
    sent.map(({ alert }) => alert),
  );
  assert.deepEqual(
    received,
    sent.map(({ alert }) => alert),
  );

  // Simulate the OS tap inside the worker. Use its chosen URL to open a real phone page.
  const opened = await worker.evaluate(
    (alert) => {
      const current = self.clients.openWindow;
      let openedUrl;
      let closed = false;
      try {
        self.clients.openWindow = (url) => {
          openedUrl = url;
          return Promise.resolve(null);
        };
        const tap = Object.assign(new Event('notificationclick'), {
          notification: {
            data: alert,
            close: () => {
              closed = true;
            },
          },
          waitUntil: () => {},
        });
        self.dispatchEvent(tap);
        return closed ? openedUrl : undefined;
      } finally {
        self.clients.openWindow = current;
      }
    },
    received.find(({ sessionId }) => sessionId === needsApproval.id),
  );
  assert.equal(new URL(opened).searchParams.get('phone-session'), needsApproval.id);
  const foregroundAgain = await context.newPage();
  await foregroundAgain.goto(opened);
  await foregroundAgain.locator('.sink-phone-dock-content .sink-approval-card').waitFor();
  assert.ok(
    await foregroundAgain
      .locator('.sink-phone-session-title')
      .getByText(needsApproval.title)
      .isVisible(),
  );
  assert.equal(new URL(foregroundAgain.url()).searchParams.has('phone-session'), false);

  await foregroundAgain.getByRole('button', { name: 'Back', exact: true }).click();
  await foregroundAgain.getByRole('button', { name: 'Phone Settings' }).click();
  await foregroundAgain.getByRole('button', { name: 'Notifications', exact: true }).click();
  const enabled = foregroundAgain.getByRole('switch', { name: 'Notifications' });
  assert.equal(
    (await api(context.request, '/phone/notifications')).endpoint,
    subscription.endpoint,
  );
  const reopened = await foregroundAgain.evaluate(async () => ({
    permission: Notification.permission,
    subscription: (await (await navigator.serviceWorker.ready).pushManager.getSubscription())
      ?.endpoint,
  }));
  assert.deepEqual(reopened, { permission: 'granted', subscription: subscription.endpoint });
  await until(
    () => enabled.getAttribute('aria-checked'),
    (checked) => checked === 'true',
  );
  await enabled.click();
  await until(
    () => enabled.getAttribute('aria-checked'),
    (checked) => checked === 'false',
  );
  assert.equal((await api(context.request, '/phone/notifications')).endpoint, null);
  await enabled.click();
  await until(
    () => enabled.getAttribute('aria-checked'),
    (checked) => checked === 'true',
  );

  await foregroundAgain.getByRole('button', { name: 'Back', exact: true }).click();
  await foregroundAgain.getByRole('button', { name: 'Log out' }).click();
  await foregroundAgain.locator('#sink-login-username').waitFor();
  assert.equal((await context.request.get(origin + '/api/bootstrap')).status(), 401);
  assert.ok(
    (await api(otherDevice, '/bootstrap')).pendingApprovals.some(
      ({ sessionId }) => sessionId === needsApproval.id,
    ),
  );
  const { session: afterLogout } = await start('Review after logging out');
  await finished(afterLogout.id);
  assert.ok(!(await outgoing()).some(({ alert }) => alert.sessionId === afterLogout.id));
  console.log(
    'Localhost approved: foreground banner, both closed-page push alerts, notification link, Off and Log out.',
  );
} finally {
  await otherDevice.dispose();
  await browser.close();
}
