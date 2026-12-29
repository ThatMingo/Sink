/*
 * Run with Playwright CLI run-code in an already signed-in, isolated Sink instance.
 * The fixture has the TEST project open on a populated Codex chat, with File Explorer
 * selected and hello.html and signatures.md in the project. Its Code Editor Tile is visible.
 */
async (page) => {
  const expect = (condition, message) => {
    if (!condition) throw new Error(message);
  };
  const button = (name) => page.getByRole('button', { name, exact: true });
  const absolute = (pathname) => new URL(pathname, page.url()).href;
  const getLayout = async () =>
    (await (await page.request.get(absolute('/api/bootstrap'))).json()).layout;
  const putLayout = async (layout) => {
    const response = await page.request.put(absolute('/api/layout'), { data: { layout } });
    expect(response.ok(), 'Could not set the isolated layout fixture');
  };
  const center = ({ x, y, width, height }) => [x + width / 2, y + height / 2];

  await page.setViewportSize({ width: 1920, height: 1000 });
  await button('Edit Layout').waitFor();
  const original = await getLayout();
  try {
    const layout = structuredClone(original);
    const top = layout.containers.topBar.sections.filter(
      (section) => !section.items[0].startsWith('spacer:'),
    );
    top.splice(1, 0, {
      id: 'browser-test-spacer',
      items: ['spacer:browser-test'],
      activeItemId: 'spacer:browser-test',
      weight: 1,
      spacerSize: 220,
    });
    layout.containers.topBar.sections = top;
    await putLayout(layout);
    await page.reload();

    const topBar = page.getByRole('banner', { name: 'Top Bar' });
    expect(
      (await topBar.getByRole('button', { name: /Stop all running work|Account menu/ }).count()) ===
        0,
      'Extra Top Bar controls are visible',
    );
    await button('Edit Layout').click();

    const spacer = page.locator('[data-spacer-id="spacer:browser-test"]');
    const before = await spacer.boundingBox();
    const separator = page.getByRole('separator', { name: 'Resize Spacer' });
    const [handleX, handleY] = center(await separator.boundingBox());
    await page.mouse.move(handleX, handleY);
    await page.mouse.down();
    await page.mouse.move(handleX - 64, handleY, { steps: 8 });
    await page.mouse.up();
    expect(
      (await spacer.boundingBox()).width < before.width - 30,
      'Spacer resize left its old gap',
    );

    const sections = page.getByRole('tablist', { name: 'Section panels' }).first();
    const projectTab = sections.getByRole('tab', { name: 'Projects', exact: true });
    const gitTab = sections.getByRole('tab', { name: 'Git', exact: true });
    await page.mouse.move(...center(await projectTab.boundingBox()));
    await page.mouse.down();
    const chat = page.locator('[data-tile-id][aria-label=Chat]');
    await page.mouse.move(...center(await chat.boundingBox()));
    await chat.locator('[data-layout-zone]').first().waitFor();
    expect(
      (await chat.locator('[data-layout-zone]').count()) === 5,
      'The Tile did not show all five drop zones',
    );
    await page.keyboard.press('Escape');
    await page.mouse.up();

    const names = () =>
      sections.getByRole('tab').evaluateAll((tabs) => tabs.map((tab) => tab.ariaLabel));
    const originalTabs = await names();
    await page.mouse.move(...center(await projectTab.boundingBox()));
    await page.mouse.down();
    await page.mouse.move(...center(await gitTab.boundingBox()), { steps: 5 });
    await page.mouse.up();
    expect((await names()).join() !== originalTabs.join(), 'Tab order reverted on release');
    await button('Exit').click();

    const composer = page.getByRole('textbox', { name: 'Message Codex…' });
    const fits = await composer.evaluate((textarea) => {
      const panel = textarea.closest('section[aria-label=Chat]');
      const scroll = [...panel.querySelectorAll('div')].find(
        (element) =>
          element.style.overflowY === 'auto' && element.scrollHeight > element.clientHeight,
      );
      return (
        scroll && scroll.getBoundingClientRect().bottom <= textarea.getBoundingClientRect().top
      );
    });
    expect(fits, 'Messages extend underneath the Composer');
    expect(
      (await page.getByRole('button', { name: 'Choose harness', exact: true }).count()) === 0,
      'Composer still has a harness dropdown',
    );

    let reads = 0;
    const onRequest = (request) => {
      if (request.url().includes('/fs/tree')) reads += 1;
    };
    page.on('request', onRequest);
    const draft = await composer.inputValue();
    try {
      await composer.pressSequentially('test', { delay: 150 });
      expect(reads === 0, 'Typing reloaded the File Explorer tree');
    } finally {
      page.off('request', onRequest);
      await composer.fill(draft);
    }

    const sidebar = page.getByRole('complementary', { name: 'Sidebar' });
    const editor = page.locator('[data-tile-id][aria-label="Code Editor"]');
    for (const [file, text] of [
      ['hello.html', 'Hello'],
      ['signatures.md', 'Signed by'],
    ]) {
      await sidebar.getByRole('button', { name: file, exact: true }).dblclick();
      await editor
        .locator('.cm-content')
        .first()
        .getByText(text, { exact: false })
        .first()
        .waitFor();
    }
    await editor.getByRole('tab', { name: /hello\.html/ }).click();
    await editor
      .locator('.cm-content')
      .first()
      .getByText('Hello', { exact: false })
      .first()
      .waitFor();
  } finally {
    await putLayout(original);
    await page.reload();
  }
  return 'Browser regressions passed';
};
