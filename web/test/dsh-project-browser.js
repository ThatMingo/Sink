async (page) => {
  // Run on the repo's fake Sink server on port 3091 with a fresh project fixture.
  const base = 'http://127.0.0.1:3091';
  const check = (condition, message) => {
    if (!condition) throw new Error(message);
  };
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(base);
  const username = page.locator('#sink-login-username');
  const sidebar = page.locator('[data-container-id="sidebar"]');
  await username.or(sidebar).first().waitFor();
  if (await username.isVisible()) {
    await username.fill('admin');
    await page.locator('input[type=password]').fill('test-pass-secret-123');
    await page.locator('button[type=submit]').click();
  }
  const demo = sidebar.getByText('demo-project', { exact: true });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const dshRow = sidebar.getByRole('button', { name: 'dsh', exact: true });
  const dshFrame = page.locator('iframe[title="dsh"]');
  const dshPage = page.frameLocator('iframe[title="dsh"]');
  await demo.waitFor();
  check((await dshRow.count()) === 0, 'dsh appeared in a project before it was opened');

  await demo.hover();
  await button('New session in demo-project').click();
  await page
    .getByRole('menu', { name: 'Choose harness for new session' })
    .getByText('dsh', { exact: true })
    .click();
  await dshRow.waitFor({ timeout: 5000 });
  await dshPage.getByText('dsh page', { exact: true }).waitFor({ timeout: 10000 });
  check((await dshRow.count()) === 1, 'Expected one dsh row in the project');
  check(
    (await button('Choose harness').count()) === 0,
    'Sink displayed a harness picker under dsh',
  );

  const bootstrap = await (await page.request.get(base + '/api/bootstrap')).json();
  const project = bootstrap.projects.find((entry) => entry.name === 'demo-project');
  const caption = 'Example session ' + Date.now();
  const response = await page.request.post(base + '/api/sessions', {
    data: { projectId: project.id, harnessId: 'pi', text: caption },
  });
  check(response.ok(), 'Could not create an ordinary session for the navigation test');
  await sidebar.getByText(caption, { exact: true }).click({ timeout: 10000 });
  await dshFrame.waitFor({ state: 'hidden' });
  check((await dshFrame.count()) === 1, 'Switching sessions discarded dsh’s page');
  await dshRow.click();
  await dshFrame.waitFor({ state: 'visible' });

  await dshRow.click({ button: 'right' });
  const tabPromise = page.context().waitForEvent('page', { timeout: 5000 });
  await page.getByRole('menuitem', { name: 'Open in new tab' }).click();
  const tab = await tabPromise;
  await tab
    .frameLocator('iframe[title="dsh"]')
    .getByText('dsh page', { exact: true })
    .waitFor({ timeout: 10000 });
  const path = await tab.locator('iframe[title="dsh"]').getAttribute('src');
  await tab.close();
  const anonymous = await page.context().browser().newContext();
  try {
    const guest = await anonymous.newPage();
    await guest.goto(base + '/?dsh=1');
    await guest.getByRole('heading', { name: 'Sign in to Sink' }).waitFor();
    check((await anonymous.request.get(path)).status() === 401, 'dsh opened without Sink’s login');
  } finally {
    await anonymous.close();
  }
  await page.reload();
  await dshRow.waitFor({ timeout: 5000 });
  await dshRow.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Remove from project' }).click();
  await dshRow.waitFor({ state: 'detached' });
  check((await page.request.get(path)).ok(), 'Removing the row stopped dsh');
  const saved = await (await page.request.get(base + '/api/projects')).json();
  check(
    saved.projects.every((entry) => !entry.dshOpened),
    'Removing the row changed another project’s dsh state',
  );
  return 'dsh row creation, ordinary session navigation, preserved page, authenticated tab, and row removal passed.';
};
