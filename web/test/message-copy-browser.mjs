// Copying the user's own message (CHAT.md): **Copy** under a sent message gives exactly the words sent, and text marked
// by hand and copied stays on its line when it holds a link (owner, 2026-12-26: a prompt copied from one chat into
// another got a line break before and after its link). On the desktop and the phone, also for a message steered into a turn.
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/message-copy-browser.mjs
// SHOTS: a folder for screenshots.
import path from 'node:path';
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
let checks = 0;
let failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};
const same = (name, got, wanted) =>
  check(name, got === wanted, `got ${JSON.stringify(got?.slice(0, 200))}`);

const LINE = "Use WebFetch on https://pypi.org/project/flask/ and tell me. Don't use curl.";
const FILE = 'Open [the notes](notes.md) and go on';
const TYPED = [LINE, FILE, '', '- **bold** `code`', '  - __init__  two  spaces', '<b>x</b>'].join(
  '\n',
);
const PASTED = Array.from({ length: 80 }, (_, i) => `# pasted ${i + 1}  **x**`).join('\n');
const HUGE = Array.from({ length: 40_000 }, (_, i) => `huge line ${i + 1}`).join('\n');
const STEERED = 'Steered https://example.com/a and on';

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const permissions = ['clipboard-read', 'clipboard-write'];
const desktop = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: process.env.SHOTS ? 2 : 1,
  permissions,
});
const call = async (url, data, method = 'POST') => {
  const res = await desktop.request.fetch(`${base}/api${url}`, { method, data });
  if (!res.ok()) throw new Error(`${url}: ${await res.text()}`);
  return res.json();
};
const shot = async (page, name) => {
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, name) });
};
const clipboard = (page) => page.evaluate(() => navigator.clipboard.readText());

/** Marks everything in the element by hand and copies it with the keyboard, as a user does. */
const copyMarked = async (page, locator) => {
  await locator.evaluate((el) => getSelection().selectAllChildren(el));
  await page.keyboard.press('ControlOrMeta+c');
  return clipboard(page);
};
const pressCopy = async (page, button, touch) => {
  await page.evaluate(() => navigator.clipboard.writeText('nothing yet'));
  await button.scrollIntoViewIfNeeded();
  await (touch ? button.tap() : button.click());
  await page.getByRole('button', { name: 'Copied', exact: true }).first().waitFor();
  return clipboard(page);
};

const checkChat = async (page, where, touch) => {
  const copy = page.getByRole('button', { name: 'Copy message', exact: true });
  await copy.first().waitFor();
  await page.waitForTimeout(600);
  // The sent message's first paragraph: two typed lines, one with a web link, one with a file link.
  const typed = page.locator('.sink-md p', { hasText: 'Use WebFetch on' }).first();
  same(
    `${where}: marked text with links keeps its lines`,
    (await copyMarked(page, typed)).trim(),
    `${LINE}\nOpen the notes and go on`,
  );
  const steer = page.locator('[data-steer-message]').first();
  const reply = page.locator('[data-agent-message] p', { hasText: 'Use WebFetch on' }).first();
  check(
    `${where}: marked reply text keeps its line`,
    (await copyMarked(page, reply)).includes(LINE),
    JSON.stringify(await clipboard(page)),
  );
  // Icon and first words of a link stay together, and the icon sits on the text's line.
  const link = await typed.locator('.sink-md-link-ext').evaluate((el) => {
    const icon = el.querySelector('.sink-md-link-icon svg').getBoundingClientRect();
    const words = el.querySelector('span:last-child').getClientRects()[0];
    return {
      gap: words.left - icon.right,
      off: (icon.top + icon.bottom) / 2 - (words.top + words.bottom) / 2,
    };
  });
  check(
    `${where}: link icon beside its words`,
    link.gap >= 2 && link.gap <= 6 && Math.abs(link.off) <= 2,
    JSON.stringify(link),
  );
  await page.evaluate(() => getSelection().removeAllRanges());
  same(
    `${where}: Copy message gives the words sent, the paste too`,
    await pressCopy(page, copy.first(), touch),
    `${TYPED}\n\n${PASTED}`,
  );
  await page.waitForTimeout(1800);
  if (await steer.count())
    same(
      `${where}: Copy on a steered message`,
      await pressCopy(page, steer.getByRole('button', { name: 'Copy message' }), touch),
      STEERED,
    );
  else check(`${where}: steered message on screen`, false);
  await page.waitForTimeout(1800);
  same(
    `${where}: Copy reads a huge paste from the server`,
    await pressCopy(page, copy.nth(1), touch),
    HUGE,
  );
  // Reply and Copy stand as far under a steered message as under any other (owner, 2026-12-31).
  const under = (button) =>
    button.evaluate((el) => {
      const row = el.parentElement;
      return (
        row.getBoundingClientRect().top - row.previousElementSibling.getBoundingClientRect().bottom
      );
    });
  const normal = await under(copy.first());
  const steered = await under(steer.getByRole('button', { name: 'Copy message' }));
  check(
    `${where}: the buttons under a steered message stand as under any other`,
    normal > 0 && Math.abs(normal - steered) < 0.5,
    `${normal} and ${steered}`,
  );
  const box = await copy.first().boundingBox();
  if (touch) check(`${where}: button big enough for a finger`, box.width >= 44 && box.height >= 44);
  await copy.first().scrollIntoViewIfNeeded();
  await shot(page, `${where}.png`);
};

let projectId = null;
try {
  await call('/auth/login', { username: 'admin', password: 'test-pass-secret-123' });
  const { project } = await call('/projects', { mode: 'new', name: `Copy ${Date.now()}` });
  projectId = project.id;
  const upload = async (textContent) =>
    (await call('/attachments', { name: 'Pasted text', textContent })).attachment;
  const paste = await upload(PASTED);
  const huge = await upload(HUGE);
  const { session } = await call('/sessions', {
    projectId,
    harnessId: 'claude',
    text: TYPED,
    attachments: [paste],
  });
  const until = async (ready) => {
    for (let i = 0; i < 200; i++) {
      const s = await call(`/sessions/${session.id}`, undefined, 'GET');
      if (ready(s)) return s;
      await new Promise((r) => setTimeout(r, 50));
    }
    const { turns } = await call(`/sessions/${session.id}`, undefined, 'GET');
    throw new Error(`the chat never got there: ${turns.map((t) => t.status)}`);
  };
  await until((s) => s.turns?.at(-1)?.completedAt);
  await call(`/sessions/${session.id}/turns`, { text: '', attachments: [huge] });
  await until((s) => s.turns?.length === 2 && s.turns.at(-1).completedAt);
  await call(`/sessions/${session.id}/turns`, { text: 'Work long now', attachments: [] });
  await until((s) => s.turns?.at(-1)?.status === 'running');
  await new Promise((r) => setTimeout(r, 800));
  await call(`/sessions/${session.id}/steer`, { text: STEERED, attachments: [] });
  await new Promise((r) => setTimeout(r, 300));
  await call(`/sessions/${session.id}/interrupt`, {});
  await until((s) => s.turns?.at(-1)?.completedAt);

  const page = await desktop.newPage();
  page.setDefaultTimeout(8000);
  const { layout } = await call('/bootstrap', undefined, 'GET');
  await call(
    '/layout',
    {
      layout: { ...layout, activeProjectId: projectId, activeSessionId: session.id },
      baseRevision: layout.revision,
      saveId: `mc${Date.now()}`,
    },
    'PUT',
  );
  await page.goto(base);
  await checkChat(page, 'desktop', false);

  const phone = await browser.newContext({
    ...devices['iPhone 15'],
    storageState: await desktop.storageState(),
    permissions,
  });
  const phonePage = await phone.newPage();
  phonePage.setDefaultTimeout(8000);
  await phonePage.goto(`${base}/?phone-session=${session.id}`);
  await checkChat(phonePage, 'phone', true);
} catch (err) {
  check('the test ran to its end', false, err instanceof Error ? err.message : String(err));
} finally {
  if (projectId) await desktop.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  await browser.close();
}
console.log(`Copying a message: ${checks} checks, ${failed} failed`);
if (failed) process.exitCode = 1;
