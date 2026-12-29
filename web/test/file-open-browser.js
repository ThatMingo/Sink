/*
 * File Explorer opens files like a Chat file link (CHAT.md, TERMS.md): documents in
 * Preview, code files in the Code Editor. Run on a fresh fake Sink:
 *   node --import tsx server/test/fake-server.ts /tmp/sink-open-test 3091
 * then open port 3091 in Playwright CLI and run
 *   playwright-cli run-code --filename web/test/file-open-browser.js
 */
async (page) => {
  const expect = (condition, message) => {
    if (!condition) throw new Error(message);
  };
  if (await page.locator('input[type="password"]').count()) {
    await page.locator('input').nth(0).fill('admin');
    await page.locator('input[type="password"]').fill('test-pass-secret-123');
    await page.keyboard.press('Enter');
  }
  await page.locator('textarea[data-sink-composer-input="true"]').first().waitFor();
  const absolute = (p) => new URL(p, page.url()).href;
  const boot = await (await page.request.get(absolute('/api/bootstrap'))).json();
  const project = boot.projects.find((p) => p.name === 'second-project') ?? boot.projects[0];
  const name = `open-check-${Date.now()}.html`;
  const created = await page.request.post(absolute(`/api/projects/${project.id}/fs/create`), {
    data: { parentPath: '', name, kind: 'file' },
  });
  expect(created.ok(), `Could not create ${name}: ${created.status()}`);
  const written = await page.request.put(absolute(`/api/projects/${project.id}/fs/file`), {
    data: { path: name, content: '<h1>Open check page</h1>', force: true },
  });
  expect(written.ok(), `Could not write ${name}: ${written.status()}`);
  await page.reload();
  await page.locator('[aria-label="File Explorer"]').first().click();
  const row = page.getByText(name, { exact: true }).first();
  await row.waitFor();
  await row.click({ button: 'right' });
  await page
    .getByRole('menuitem', { name: 'Open', exact: true })
    .or(page.getByText('Open', { exact: true }))
    .first()
    .click();
  const frame = page.frameLocator('iframe').first();
  await frame.getByText('Open check page').waitFor({ timeout: 8000 });
  return 'File open regressions passed';
};
