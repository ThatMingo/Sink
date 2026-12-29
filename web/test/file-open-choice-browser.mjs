// File Explorer's right-click Open in Code Editor / Open in Preview (FILE-EXPLORER.md "Opening files"): an
// HTML page opens as code or as a page on request; PDF/Word/images get no Code Editor item; a Module that is
// Off grays its item out and says why. Double-click keeps the docs' open rule (HTML → Preview).
// Run against an isolated fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/file-open-choice-browser.mjs
// SINK_PROJECT: a folder for the fake Sink to open (default /tmp/fk/projects/demo).
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const projectDir = process.env.SINK_PROJECT ?? '/tmp/fk/projects/demo';
let checks = 0,
  failed = 0;
const check = (name, ok, info = '') => {
  checks += 1;
  if (!ok) {
    failed += 1;
    console.log(`FAIL ${name} ${info}`);
  }
};
const stamp = Date.now();
const html = `choice-${stamp}.html`,
  png = `choice-${stamp}.png`,
  md = `choice-${stamp}.md`;
fs.writeFileSync(path.join(projectDir, html), '<h1>Choice page</h1>\n');
// A Markdown document's own HTML (a README's fold) is part of the document: Preview draws it (unlike chat words).
fs.writeFileSync(
  path.join(projectDir, md),
  '# Choice doc\n\n<details><summary>More</summary>\n\nHidden part\n\n</details>\n',
);
fs.writeFileSync(
  path.join(projectDir, png),
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  ),
);
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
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
  const added = await (
    await page.request.post(base + '/api/projects', { data: { path: projectDir } })
  ).json();
  projectId = added.project?.id;
  check('project added', Boolean(projectId), JSON.stringify(added));
  await page.request.patch(base + '/api/settings', {
    data: { modules: { enabled: { preview: true, 'code-editor': true } } },
  });
  await page.request.post(base + '/api/layout/reset', { data: {} });
  const saved = (await (await page.request.get(base + '/api/bootstrap')).json()).layout;
  await page.request.put(base + '/api/layout', {
    data: { layout: { ...saved, activeProjectId: projectId, activeSessionId: null } },
  });
  const openMenu = async (name) => {
    await page.reload();
    await main.waitFor();
    await page.waitForTimeout(600);
    await page.locator('[aria-label="File Explorer"]').first().click();
    const row = page.getByText(name, { exact: true }).first();
    await row.waitFor({ timeout: 8000 }).catch(async (e) => {
      await page.screenshot({ path: '/tmp/fo-debug.png' });
      throw e;
    });
    await row.click({ button: 'right' });
    await page.waitForTimeout(200);
  };
  const item = (label) => page.getByRole('menuitem', { name: new RegExp(`^${label}`) }).first();

  await openMenu(html);
  check('HTML: Open in Code Editor offered', await item('Open in Code Editor').isVisible());
  check('HTML: Open in Preview offered', await item('Open in Preview').isVisible());
  await page.screenshot({ path: '/tmp/file-open-choice-menu.png' });
  await item('Open in Code Editor').click();
  await page.waitForTimeout(1200);
  check(
    'HTML opens as code in the Code Editor',
    await page
      .locator('.cm-content')
      .filter({ hasText: 'Choice page' })
      .first()
      .isVisible()
      .catch(() => false),
  );
  await page.screenshot({ path: '/tmp/file-open-choice-code.png' });

  await openMenu(html);
  await item('Open in Preview').click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: '/tmp/file-open-choice-preview.png' });
  if (process.env.DEBUG)
    console.log(
      await page.evaluate(() =>
        [...document.querySelectorAll('iframe')].map((f) => [
          f.src,
          (f.getAttribute('srcdoc') ?? '').slice(0, 60),
          f.getBoundingClientRect().width,
        ]),
      ),
    );
  const shown = await page
    .frameLocator('iframe')
    .first()
    .getByText('Choice page')
    .waitFor({ timeout: 8000 })
    .then(
      () => true,
      () => false,
    );
  if (!shown && process.env.DEBUG) {
    console.log(
      'frames',
      page.frames().map((f) => [f.url(), f.isDetached()]),
    );
    for (const f of page.frames().slice(1))
      console.log(
        'frame body',
        await f
          .evaluate(() => document.documentElement.outerHTML.slice(0, 200))
          .catch((e) => String(e)),
      );
    console.log(
      await page.evaluate(() =>
        [...document.querySelectorAll('iframe')].map((f) => [
          f.getAttribute('srcdoc')?.slice(0, 40),
          f.contentDocument?.body?.innerHTML?.slice(0, 80),
        ]),
      ),
    );
  }
  check('HTML opens as a page in Preview', shown);

  await openMenu(md);
  await item('Open in Preview').click();
  await page.waitForTimeout(1500);
  check(
    'Markdown document: its own HTML is drawn in Preview',
    (await page.locator('.sink-md details summary', { hasText: 'More' }).count()) === 1,
  );
  await page.screenshot({ path: '/tmp/file-open-choice-markdown.png' });

  await openMenu(png);
  check('image: no Open in Code Editor', (await item('Open in Code Editor').count()) === 0);
  check('image: Open in Preview offered', await item('Open in Preview').isVisible());
  await page.keyboard.press('Escape');

  await page.request.patch(base + '/api/settings', {
    data: { modules: { enabled: { preview: false } } },
  });
  await openMenu(html);
  const off = item('Open in Preview');
  check(
    'Preview Off: item grayed out',
    (await off.getAttribute('data-disabled')) === 'true' || (await off.isDisabled()),
  );
  check(
    'Preview Off: item says why',
    /Preview/i.test(await off.innerText()) && (await off.innerText()).split('\n').length > 1,
    JSON.stringify(await off.innerText()),
  );
  await page.screenshot({ path: '/tmp/file-open-choice-off.png' });
} finally {
  await page.request
    .patch(base + '/api/settings', { data: { modules: { enabled: { preview: true } } } })
    .catch(() => {});
  fs.rmSync(path.join(projectDir, html), { force: true });
  fs.rmSync(path.join(projectDir, png), { force: true });
  fs.rmSync(path.join(projectDir, md), { force: true });
  if (projectId) await page.request.delete(`${base}/api/projects/${projectId}`).catch(() => {});
  await page.request.post(base + '/api/layout/reset', { data: {} }).catch(() => {});
  await browser.close();
}
console.log(`Open in Code Editor / Preview: ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
