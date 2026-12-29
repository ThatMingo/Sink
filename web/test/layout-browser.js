async (page) => {
  // Run on the fake Sink fixture with the Playwright CLI's run-code --filename.
  const check = (condition, message) => {
    if (!condition) throw new Error(message);
  };
  const rect = async (target) => {
    const bounds = await target.boundingBox({ timeout: 3000 });
    if (!bounds) throw new Error('Expected a visible element');
    return bounds;
  };
  const near = (a, b) => Math.abs(a - b) <= 1;
  const middle = ({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 });
  const button = (name) => page.getByRole('button', { name, exact: true });
  // Edit Layout's own buttons. When Edit Layout is an icon (too little room), they are in its popup: open it first.
  const control = async (name) => {
    await page.waitForTimeout(300);
    const target = button(name).filter({ visible: true });
    if (!(await target.count())) {
      const icon = page.locator('[data-sink-panel-icon="edit-layout"]').filter({ visible: true });
      if (await icon.count()) {
        await icon.first().click({ timeout: 3000 });
        await page.waitForTimeout(150);
      }
    }
    return target.first();
  };
  const tile = (id) => page.locator('[data-tile-id="tile-' + id + '"]');
  const bar = (id) => page.locator('[data-container-id="' + id + '"]');
  const main = page.locator('[data-sink-main-area]');
  const edit = page.locator('[data-edit-mode="true"]');
  const cases = [];
  const verify = async (rule, run) => {
    try {
      await run();
      cases.push({ rule, passed: true });
    } catch (error) {
      cases.push({ rule, failed: error.message });
    }
  };
  const point = async (target) => middle(await rect(target));
  const moveTo = async (target) => {
    const p = await point(target);
    await page.mouse.move(p.x, p.y, { steps: 4 });
  };
  const enterEdit = async () => {
    if (!(await edit.count())) await button('Edit Layout').click({ timeout: 3000 });
  };
  const exitEdit = async () => {
    if (await edit.count()) await (await control('Exit')).click({ timeout: 3000 });
  };
  const startAdd = async (name) => {
    await (await control('Add Panel')).click({ timeout: 3000 });
    const row = page.getByRole('dialog', { name: 'Add Panel' }).getByText(name, { exact: true });
    await row.scrollIntoViewIfNeeded({ timeout: 3000 });
    const p = await point(row);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
  };

  await page.setViewportSize({ width: 1440, height: 900 });
  const base = 'http://127.0.0.1:3091';
  check(new URL(page.url()).origin === base, 'Open the isolated fake Sink on port 3091 first');
  await page.goto(base);
  const username = page.locator('#sink-login-username');
  await username.or(main).first().waitFor({ timeout: 10000 });
  if (await username.isVisible()) {
    await username.fill('admin');
    await page.locator('input[type=password]').fill('test-pass-secret-123');
    await page.locator('button[type=submit]').click();
  }
  await main.waitFor({ timeout: 10000 });
  const reset = await page.request.post(base + '/api/layout/reset', { data: {} });
  check(reset.ok(), 'Could not reset the isolated test layout');
  await page.waitForFunction(
    () =>
      document.querySelector('[data-container-id="sidebar"]')?.getBoundingClientRect().width ===
      276,
  );

  await verify(
    'When the desktop workspace narrows, Tiles shrink inside the page. A phone still gets the phone layout.',
    async () => {
      await enterEdit();
      try {
        // 24 wider than the Chat needs beside the Sidebar: in Edit Layout it was an icon, and only then it opens again.
        await page.setViewportSize({ width: 560, height: 639 });
        await main.waitFor({ timeout: 3000 });
        check(
          (await edit.count()) === 1,
          'The desktop switched to the phone screen and lost Edit Layout',
        );
        check(
          await (await control('Exit')).isEnabled(),
          'Exit is unavailable in the narrow desktop workspace',
        );
        await exitEdit();
        await tile('chat')
          .getByRole('region', { name: 'Chat', exact: true })
          .waitFor({ timeout: 3000 });
      } finally {
        await page.setViewportSize({ width: 1440, height: 900 });
        await exitEdit();
        await bar('topBar')
          .getByRole('tab', { name: 'Chat', exact: true })
          .waitFor({ timeout: 3000 });
      }
      const phone = await page
        .context()
        .browser()
        .newContext({
          viewport: { width: 390, height: 844 },
          isMobile: true,
          hasTouch: true,
          storageState: await page.context().storageState(),
        });
      try {
        const phonePage = await phone.newPage();
        await phonePage.goto(base);
        await phonePage
          .getByRole('button', { name: 'New session in demo-project', exact: true })
          .waitFor({ timeout: 5000 });
        check(
          (await phonePage.locator('[data-sink-main-area]').count()) === 0,
          'Phone loaded the desktop workspace',
        );
      } finally {
        await phone.close();
      }
    },
  );

  await verify(
    'A Panel shown in full always fills its place. The Spacer is the only gap.',
    async () => {
      const [left, top, center, chat] = await page.evaluate(() =>
        [
          '[data-container-id="sidebar"]',
          '[data-container-id="topBar"]',
          '[data-sink-main-area]',
          '[data-tile-id="tile-chat"]',
        ].map((selector) => document.querySelector(selector).getBoundingClientRect().toJSON()),
      );
      check(
        near(left.right, center.x) &&
          near(top.x, left.x) &&
          near(top.right, 1440 - 6) &&
          near(left.y, center.y) &&
          Math.abs(top.bottom - center.y) <= 2,
        'Sidebar, Top Bar and main area have unowned space between them',
      );
      check(
        near(chat.width, center.width) && near(chat.height, center.height),
        'Chat should fill the whole main area',
      );
    },
  );

  await verify(
    'The rounded Panel surfaces use the design gutters inside the contiguous layout',
    async () => {
      const sidebar = bar('sidebar');
      const card = tile('chat').locator('.sink-tile-surface');
      const frame = await rect(sidebar);
      const topBar = await rect(bar('topBar'));
      const surface = await rect(card);
      check(
        near(frame.x, 6) && near(topBar.x, 6) && near(frame.y, 44),
        'The outer window inset differs from the 6 px board frame',
      );
      check(near(surface.x - (frame.x + frame.width), 6), 'Chat lost the visual Sidebar gutter');
      check(near(surface.y, frame.y), 'The Chat and the Sidebar start at different heights');
      check(
        (await sidebar.evaluate((element) => getComputedStyle(element).borderTopLeftRadius)) ===
          '20px',
        'The Sidebar lost its rounded Panel surface',
      );
      check(
        (await card.evaluate((element) => getComputedStyle(element).borderTopLeftRadius)) ===
          '20px',
        'The Tile lost its rounded Panel surface',
      );
    },
  );

  await verify(
    'Entering Edit Layout mode again shows every Tile at the same size as the first time.',
    async () => {
      const sizes = () =>
        page.locator('[data-sink-main-area] [data-section-id]').evaluateAll((els) =>
          els.map((el) => {
            const r = el.getBoundingClientRect();
            return [el.dataset.sectionId, Math.round(r.width), Math.round(r.height)];
          }),
        );
      await enterEdit();
      const first = await sizes();
      await exitEdit();
      await enterEdit();
      const second = await sizes();
      await exitEdit();
      check(
        JSON.stringify(first) === JSON.stringify(second),
        `Tiles changed size on the second Edit Layout: ${JSON.stringify(first)} vs ${JSON.stringify(second)}`,
      );
    },
  );

  await verify(
    'While Edit Layout mode is on, hidden Tiles show in their places, marked as hidden. They stay hidden after Edit Layout mode ends.',
    async () => {
      const before = await rect(tile('chat'));
      await enterEdit();
      const hidden = page.getByLabel('Code Editor, hidden', { exact: true });
      const hiddenBounds = await rect(hidden);
      const chat = await rect(tile('chat'));
      check(
        hiddenBounds.x + hiddenBounds.width <= chat.x + 1,
        'The hidden Code Editor overlaps Chat',
      );
      check(
        (await hidden.evaluate((element) => getComputedStyle(element).backgroundColor)) !==
          'rgba(0, 0, 0, 0)',
        'The hidden Tile is transparent',
      );
      check(
        !(await hidden.getByRole('button', { name: 'Code Editor, hidden' }).count()),
        'A click is required to make the hidden Tile appear as a card',
      );
      await exitEdit();
      check(
        !(await tile('code-editor').count()),
        'Edit Layout showed Code Editor in the normal workspace',
      );
      check(
        near((await rect(tile('chat'))).width, before.width),
        'Chat did not reclaim the hidden Tile space on Exit',
      );
    },
  );

  await verify(
    'The Tile under the pointer shows five drop zones. Only the drop zone or marker under the pointer changes.',
    async () => {
      await enterEdit();
      await startAdd('Plan');
      try {
        await moveTo(tile('chat'));
        const zones = tile('chat').locator('[data-layout-zone]');
        await zones.first().waitFor({ timeout: 3000 });
        check((await zones.count()) === 5, 'Expected exactly five Tile drop squares');
        const area = await rect(main);
        await page.mouse.move(area.x + area.width / 2, area.y + 5);
        await page.mouse.move(area.x + 30, area.y + 35, { steps: 5 });
        await page.mouse.up();
        check(
          !(await page.locator('[data-layout-tab="plan"]').count()) &&
            !(await page.getByLabel('Plan', { exact: true }).count()),
          'Release away from a drop marker placed Plan',
        );
      } finally {
        await page.mouse.up();
      }
    },
  );

  await verify(
    'Markers show on all four sides of every section of the Container or Floating under the pointer.',
    async () => {
      await exitEdit();
      await enterEdit();
      await startAdd('Plan');
      try {
        await moveTo(page.locator('[data-section-id="sec-sidebar-projects"]'));
        await bar('sidebar').locator('[data-layout-insert]').first().waitFor({ timeout: 1500 });
        check(
          (await bar('sidebar').locator('[data-layout-insert]').count()) === 8,
          'Expected four markers per Sidebar section',
        );
        check(
          (await bar('topBar').locator('[data-layout-insert]').count()) === 0,
          'Another Container shows drop markers',
        );
      } finally {
        await page.keyboard.press('Escape');
        await page.mouse.up();
      }
    },
  );

  await verify(
    'A Panel turns into an icon when its space gets smaller than its minimum size, and turns back when the space is a little bigger.',
    async () => {
      await exitEdit();
      const dragSidebar = async (x) => {
        const resize = page.getByRole('separator', { name: 'Resize Sidebar' });
        await moveTo(resize);
        await page.mouse.down();
        await page.mouse.move(x, (await point(resize)).y, { steps: 8 });
        await page.mouse.up();
      };
      const section = page.locator('[data-section-id="sec-sidebar-projects"]');
      // Dockview lays out on the next frame after the Sidebar changes size, so give the icon a moment to settle.
      const collapsedSoon = async (wanted) => {
        for (let i = 0; i < 20; i++) {
          if (((await section.getAttribute('data-collapsed')) === 'true') === wanted) return true;
          await page.waitForTimeout(50);
        }
        return false;
      };
      await dragSidebar(170);
      check(await collapsedSoon(false), 'Project–Sessions is already an icon at a 170 px Sidebar');
      await dragSidebar(70);
      check(await collapsedSoon(true), 'Project–Sessions did not become an icon');
      await dragSidebar(196);
      check(await collapsedSoon(false), 'Project–Sessions did not reopen');
    },
  );

  await verify(
    'A Panel icon opens a working popup at the main area’s edge. It remembers its size and closes with Escape.',
    async () => {
      await exitEdit();
      const resizer = page.getByRole('separator', { name: 'Resize Sidebar' });
      const resizeTo = async (x) => {
        const p = await point(resizer);
        await page.mouse.move(p.x, p.y);
        await page.mouse.down();
        await page.mouse.move(x, p.y, { steps: 6 });
        await page.mouse.up();
      };
      await resizeTo(75);
      const icon = page.locator('[data-sink-panel-icon="projects-sessions"] button');
      await icon.click({ timeout: 3000 });
      const popup = page.getByRole('dialog', { name: 'Project–Sessions', exact: true });
      const before = await rect(popup);
      check(near(before.x, (await rect(main)).x), 'The popup did not start at the main area edge');
      check(
        await popup.getByRole('region', { name: 'Projects and sessions' }).count(),
        'The popup did not mount Projects content',
      );
      await page.mouse.move(before.x + before.width - 1, before.y + before.height / 2);
      await page.mouse.down();
      await page.mouse.move(before.x + before.width + 62, before.y + before.height / 2, {
        steps: 6,
      });
      await page.mouse.up();
      const after = await rect(popup);
      check(after.width > before.width + 50, 'Dragging the popup edge did not resize it');
      await page.keyboard.press('Escape');
      await popup.waitFor({ state: 'detached' });
      await icon.click();
      check(
        near((await rect(popup)).width, after.width),
        'Reopening the popup lost its saved size',
      );
      await icon.click();
      await popup.waitFor({ state: 'detached' });
      await resizeTo(276);
    },
  );

  await verify(
    'Dragging the border between Tiles resizes both at any time, with no gaps, and Tile height can cause collapse.',
    async () => {
      const top = bar('topBar');
      const terminalTab = top.getByRole('tab', { name: 'Terminal', exact: true });
      await terminalTab.click({ timeout: 3000 });
      await tile('terminal').waitFor({ timeout: 3000 });
      const resize = page.getByRole('separator', { name: 'Resize tiles' });
      const p = await point(resize);
      const bounds = await rect(main);
      await page.mouse.move(p.x, p.y);
      await page.mouse.down();
      await page.mouse.move(p.x, bounds.y + 55, { steps: 6 });
      const chat = await rect(tile('chat'));
      const terminal = await rect(tile('terminal'));
      check(near(chat.y + chat.height, terminal.y), 'Tile resize introduced a vertical gap');
      check(chat.height >= 45 && chat.height < 90, 'Chat did not resize to its icon footprint');
      check(
        await tile('chat').locator('[data-sink-panel-icon="chat"]').count(),
        'Chat stayed full even though its height is too small',
      );
      await page.mouse.move(p.x, p.y, { steps: 6 });
      await page.mouse.up();
      check(
        !(await tile('chat').locator('[data-sink-panel-icon="chat"]').count()),
        'Chat did not reopen when height returned',
      );
      await terminalTab.click();
    },
  );

  await verify(
    'When the layout cannot fit, Sink names Reset Layout. Reset is disabled during Edit Layout.',
    async () => {
      await page.setViewportSize({ width: 1440, height: 100 });
      const fitNotice = page.getByRole('status').filter({ hasText: 'This layout doesn’t fit' });
      try {
        await fitNotice.waitFor({ timeout: 3000 });
        check(
          await fitNotice.getByRole('button', { name: 'Reset Layout' }).isEnabled(),
          'Reset Layout is unavailable',
        );
        await enterEdit();
        check(
          await fitNotice.getByRole('button', { name: 'Reset Layout' }).isDisabled(),
          'Reset Layout is enabled during editing',
        );
        check(
          await fitNotice.getByText('Save or Exit first.', { exact: false }).count(),
          'Missing explanation for disabled Reset Layout',
        );
      } finally {
        await page.setViewportSize({ width: 1440, height: 900 });
        await exitEdit();
      }
    },
  );

  await verify(
    'On a Blank Chat the Breadcrumb shows only the project. Its project list closes on Escape or a choice.',
    async () => {
      const topBar = bar('topBar');
      const breadcrumb = topBar.getByRole('navigation', { name: 'Breadcrumb' });
      const noProject = topBar.getByRole('button', { name: 'No project open', exact: true });
      await breadcrumb.or(noProject).waitFor({ timeout: 3000 });
      if (await breadcrumb.count()) {
        check(
          (await breadcrumb.getByRole('button').count()) === 1,
          'Blank Chat shows a session in the Breadcrumb',
        );
      }
      const projectSwitcher = breadcrumb.getByRole('button').first().or(noProject);
      await projectSwitcher.click();
      const menu = page.getByRole('menu', { name: 'Switch project' });
      await menu.waitFor();
      check(
        await menu.getByRole('menuitem').filter({ hasText: 'demo-project' }).count(),
        'The project list omits a project',
      );
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'detached' });
      await projectSwitcher.click();
      await menu.getByRole('menuitem').filter({ hasText: 'demo-project' }).click();
      await menu.waitFor({ state: 'detached' });
      check(
        await breadcrumb.getByText('demo-project', { exact: true }).count(),
        'Choosing a project did not select it',
      );
    },
  );
  await verify(
    'A Panel works the same wherever it is shown. The Breadcrumb opens a list of projects.',
    async () => {
      await enterEdit();
      const source = bar('topBar').locator('[data-section-id="sec-top-breadcrumb"]');
      await moveTo(source);
      await page.mouse.down();
      await moveTo(tile('chat'));
      await tile('chat').locator('[data-layout-zone="bottom"]').first().waitFor({ timeout: 3000 });
      await moveTo(tile('chat').locator('[data-layout-zone="bottom"]'));
      await page.mouse.up();
      await (await control('Save')).click();
      await edit.waitFor({ state: 'detached' });
      const breadcrumbTile = page.locator('[data-tile-id][aria-label="Breadcrumb"]');
      try {
        const separator = main.getByRole('separator', { name: 'Resize tiles', exact: true });
        const p = await point(separator);
        await page.mouse.move(p.x, p.y);
        await page.mouse.down();
        await page.mouse.move(p.x, p.y + (await rect(breadcrumbTile)).height - 72, { steps: 8 });
        await page.mouse.up();
        const buttonInTile = breadcrumbTile.getByRole('button').first();
        await buttonInTile.click();
        const menu = page.getByRole('menu', { name: 'Switch project' });
        await menu.waitFor();
        const destination = menu.getByRole('menuitem').filter({ hasText: 'second-project' });
        if (!(await destination.count()))
          throw new Error('Second browser fixture project is missing');
        const destinationPoint = await point(destination);
        check(
          await menu.evaluate(
            (element, pt) => element.contains(document.elementFromPoint(pt.x, pt.y)),
            destinationPoint,
          ),
          'A Tile clipped its Breadcrumb project list',
        );
        await page.keyboard.press('Escape');
        await menu.waitFor({ state: 'detached' });
      } finally {
        const reset = await page.request.post(base + '/api/layout/reset', { data: {} });
        check(reset.ok(), 'Could not restore the isolated default layout');
        await bar('topBar').locator('[data-section-id="sec-top-breadcrumb"]').waitFor();
      }
    },
  );

  await verify(
    'While Edit Layout mode is on, the Edit Layout Panel shows Add Panel, Save and Exit.',
    async () => {
      try {
        await enterEdit();
        await startAdd('Edit Layout');
        await moveTo(tile('chat'));
        await moveTo(tile('chat').locator('[data-layout-zone="right"]'));
        await page.mouse.up();
        await (await control('Save')).click({ timeout: 5000 });
        await edit.waitFor({ state: 'detached', timeout: 5000 });
        const handle = main.getByRole('separator', { name: 'Resize tiles', exact: true });
        const editingTile = page.locator('[data-tile-id][aria-label="Edit Layout"]');
        const p = await point(handle);
        await page.mouse.move(p.x, p.y);
        await page.mouse.down();
        await page.mouse.move(p.x + (await rect(editingTile)).width - 72, p.y, { steps: 8 });
        await page.mouse.up();
        await enterEdit();
        const exit = await control('Exit');
        const pt = await point(exit);
        check(
          await exit.evaluate(
            (element, p) => element.contains(document.elementFromPoint(p.x, p.y)),
            pt,
          ),
          'A narrow Tile clipped the Exit button',
        );
        await exit.click({ timeout: 3000 });
        await edit.waitFor({ state: 'detached' });
      } finally {
        await page.mouse.up();
        if (await edit.count()) await page.keyboard.press('Alt+Shift+e');
        const reset = await page.request.post(base + '/api/layout/reset', { data: {} });
        check(reset.ok(), 'Could not restore the isolated default layout');
        await bar('topBar').getByRole('button', { name: 'Edit Layout' }).waitFor();
      }
    },
  );

  await verify(
    'When all Tiles are hidden, the main area stays at its last size, empty.',
    async () => {
      await exitEdit();
      const chatEntry = bar('topBar').getByRole('tab', { name: 'Chat', exact: true });
      const before = await rect(main);
      check((await chatEntry.textContent()).includes('Chat'), 'A shown Tile entry lost its name');
      await chatEntry.click();
      try {
        await tile('chat').waitFor({ state: 'detached' });
        const after = await rect(main);
        check(
          near(before.width, after.width) && near(before.height, after.height),
          'Hiding the last Tile resized the main area',
        );
        check(
          !(await main.locator('[data-tile-id]').count()),
          'A Tile was drawn while every Tile was hidden',
        );
        check(
          !(await chatEntry.textContent()).includes('Chat'),
          'A hidden Tile entry still renders its name',
        );
      } finally {
        await chatEntry.click();
        await tile('chat').waitFor();
      }
    },
  );

  await verify(
    'A visible Tile uses the space of a hidden Tile, and showing it brings it back to its place and size.',
    async () => {
      await exitEdit();
      const editorTab = bar('topBar').getByRole('tab', { name: 'Code Editor', exact: true });
      const mainBefore = await rect(main);
      await editorTab.click();
      await tile('code-editor').waitFor();
      const editor = await rect(tile('code-editor'));
      check(
        near(editor.x + editor.width, (await rect(tile('chat'))).x),
        'The Tiles do not meet at their shared edge',
      );
      await editorTab.click();
      await tile('code-editor').waitFor({ state: 'detached' });
      check(
        near((await rect(tile('chat'))).width, mainBefore.width),
        'Chat did not reclaim the entire row',
      );
      await editorTab.click();
      check(
        near((await rect(tile('code-editor'))).width, editor.width),
        'The restored Tile lost its size',
      );
      await editorTab.click();
    },
  );

  await verify(
    'Dragging the border between two Tiles resizes both, at any time. A hidden Tile keeps its place and size.',
    async () => {
      await exitEdit();
      const editorTab = bar('topBar').getByRole('tab', { name: 'Code Editor', exact: true });
      const previewTab = bar('topBar').getByRole('tab', { name: 'Preview', exact: true });
      const divider = () =>
        main.getByRole('separator', { name: 'Resize tiles', exact: true }).first();
      const resizePair = async (delta) => {
        const p = await point(divider());
        await page.mouse.move(p.x, p.y);
        await page.mouse.down();
        await page.mouse.move(p.x + delta, p.y, { steps: 8 });
        await page.mouse.up();
      };
      await editorTab.click();
      await previewTab.click();
      const previewBefore = await rect(tile('preview'));
      await previewTab.click();
      const start = await rect(tile('chat'));
      try {
        await resizePair(start.width - 56);
        const chatBounds = await rect(tile('chat'));
        const editorBounds = await rect(tile('code-editor'));
        check(
          near(chatBounds.width, 56),
          `The hidden Preview share stopped the divider at ${chatBounds.width}px`,
        );
        check(
          near(editorBounds.x + editorBounds.width, chatBounds.x),
          'Resizing left a gap or overlap',
        );
        check(
          await tile('chat').locator('[data-sink-panel-icon="chat"]').count(),
          'Chat did not become an icon',
        );
        await previewTab.click();
        check(
          near((await rect(tile('preview'))).width, previewBefore.width),
          'The hidden Preview lost its stored size',
        );
        const editorWithPreview = await rect(tile('code-editor'));
        await previewTab.click();
        // Owner's decision (LAYOUT-DOCKVIEW.md item 1): the last shown Tile in the row takes a hidden Tile's space.
        const chatAfter = await rect(tile('chat'));
        const mainAfter = await rect(main);
        check(
          near(chatAfter.x + chatAfter.width, mainAfter.x + mainAfter.width),
          "The last shown Tile did not take the hidden Tile's space",
        );
        // The same Tiles shown give the same picture: hiding Preview again brings back the sizes chosen without it.
        check(
          near((await rect(tile('code-editor'))).width, editorBounds.width),
          'Hiding Preview again did not bring back the sizes chosen without it',
        );
        check(
          editorWithPreview.width <= editorBounds.width + 1,
          'Showing Preview grew a Tile that is not last in the row',
        );
      } finally {
        await page.mouse.up();
        if (await tile('preview').count()) await previewTab.click();
        const current = await rect(tile('chat'));
        await resizePair(current.width - start.width);
        await editorTab.click();
      }
    },
  );

  await verify(
    'Edit Layout has no effect on existing places until drop. A side drop splits the Tile half each, and a section drop appends a tab.',
    async () => {
      await enterEdit();
      const before = await rect(tile('chat'));
      await startAdd('Plan');
      await moveTo(tile('chat'));
      const target = tile('chat').locator('[data-layout-zone="right"]');
      await target.waitFor({ timeout: 3000 });
      check(
        near((await rect(tile('chat'))).width, before.width),
        'Dragging changed the Tile before release',
      );
      await moveTo(target);
      await page.mouse.up();
      const plan = page.locator('[data-tile-id][aria-label="Plan"]');
      const planBounds = await rect(plan);
      const chatBounds = await rect(tile('chat'));
      check(
        near(chatBounds.x + chatBounds.width, planBounds.x),
        'Split Tiles have a gap or overlap',
      );
      check(
        near(chatBounds.width, planBounds.width),
        'Dropping on the right did not divide the Tile in half',
      );
      await moveTo(plan);
      await page.mouse.down();
      const projects = page.locator('[data-section-id="sec-sidebar-projects"]');
      await moveTo(projects);
      await page.mouse.up();
      const tabs = projects.locator('[data-layout-tab]');
      await projects.locator('[data-layout-tab="plan"]').waitFor({ timeout: 3000 });
      check(
        (await tabs.last().getAttribute('data-layout-tab')) === 'plan',
        'Plan was not appended after the existing tabs',
      );
      check((await plan.count()) === 0, 'Moving the last Panel out did not close the Tile');
      await moveTo(projects.locator('[data-layout-tab="plan"]'));
      await page.mouse.down();
      await moveTo(tile('chat'));
      const center = tile('chat').locator('[data-layout-zone="center"]');
      await center.waitFor({ timeout: 3000 });
      await moveTo(center);
      await page.mouse.up();
      await tile('chat').locator('[data-layout-tab="plan"]').waitFor({ timeout: 3000 });
      check(
        (await projects.locator('[data-layout-tab="plan"]').count()) === 0,
        'Moving to a Tile duplicated the Panel',
      );
      await exitEdit();
      check(
        (await projects.locator('[data-layout-tab="plan"]').count()) === 0,
        'Exit kept an edit-only move',
      );
      check(
        (await page
          .locator('[data-layout-zone], [data-layout-insert], [data-layout-main-edge]')
          .count()) === 0,
        'Edit Layout drop targets remained after Exit',
      );
    },
  );

  await verify(
    'A Container’s sections can sit side by side, stacked, or both. Dropping on a Spacer does nothing.',
    async () => {
      await enterEdit();
      const projects = page.locator('[data-section-id="sec-sidebar-projects"]');
      await startAdd('Approvals');
      await moveTo(projects);
      const right = bar('sidebar').locator(
        '[data-layout-insert-section="sec-sidebar-projects"][data-layout-insert="right"]',
      );
      await right.waitFor({ timeout: 3000 });
      await moveTo(right);
      await page.mouse.up();
      const projectSlot = bar('sidebar').locator('[data-layout-section="sec-sidebar-projects"]');
      const settingsSlot = bar('sidebar').locator('[data-layout-section="sec-sidebar-settings"]');
      const first = await rect(projectSlot);
      const added = await rect(bar('sidebar').locator('[data-layout-section]').nth(1));
      const settings = await rect(settingsSlot);
      check(
        near(added.x, first.x + first.width) && near(added.y, first.y),
        'A right marker did not create an adjacent section',
      );
      check(
        near(settings.y, first.y + first.height),
        'Settings moved out of the row below Projects',
      );
      const handle = bar('sidebar').locator(
        '[aria-label="Resize container sections"][aria-orientation="vertical"]',
      );
      const p = await point(handle);
      await page.mouse.move(p.x, p.y);
      await page.mouse.down();
      await page.mouse.move(p.x + 32, p.y, { steps: 6 });
      await page.mouse.up();
      const after = await rect(projectSlot);
      const neighbor = await rect(bar('sidebar').locator('[data-layout-section]').nth(1));
      check(
        after.width > first.width + 20 && near(after.x + after.width, neighbor.x),
        'A section divider did not resize both adjacent sections',
      );
      check(
        near((await rect(settingsSlot)).y, settings.y),
        'Resizing the two adjacent sections affected Settings',
      );
      await startAdd('Plan');
      await moveTo(page.locator('[data-spacer-id="spacer:top-default"]'));
      await page.mouse.up();
      check(!(await page.locator('[data-layout-tab="plan"]').count()), 'A Spacer accepted a tab');
      await exitEdit();
    },
  );

  await verify(
    'A Spacer always fills the room left over and has no size of its own, and Add Panel marks Panels by their placement in the draft.',
    async () => {
      await enterEdit();
      const top = bar('topBar');
      const spacer = top.locator('[data-layout-section="sec-top-spacer"]');
      const left = await rect(top.locator('[data-layout-section="sec-top-breadcrumb"]'));
      const right = await rect(top.locator('[data-layout-section="sec-top-transfers"]'));
      const box = await rect(spacer);
      check(
        near(box.x, left.x + left.width) && near(box.x + box.width, right.x),
        'The Spacer does not fill the room between its neighbors',
      );
      check(
        (await top.getByRole('separator', { name: /^Resize Spacer/ }).count()) === 0,
        'A lone Spacer still has its own resize edge',
      );
      await (await control('Add Panel')).click();
      const popup = page.getByRole('dialog', { name: 'Add Panel' });
      await popup.waitFor();
      check(
        (await popup
          .getByRole('button', { name: 'Drag Chat to move it' })
          .getAttribute('data-card')) === null,
        'Placed Chat is missing from the resting rows',
      );
      check(
        (await popup
          .getByRole('button', { name: 'Drag Plan into layout' })
          .getAttribute('data-card')) === 'true',
        'Unplaced Plan is missing its design card',
      );
      await page.keyboard.press('Escape');
      await exitEdit();
    },
  );

  await verify(
    'With a Spacer that fills, Breadcrumb stays at the far left and the controls at the far right, in and out of Edit Layout mode. Every Panel edge resizes its own Panel.',
    async () => {
      await enterEdit();
      const top = bar('topBar');
      const slot = (id) => top.locator(`[data-layout-section="sec-top-${id}"]`);
      const widths = async () =>
        Promise.all(
          ['breadcrumb', 'view', 'edit-layout'].map(async (id) => (await rect(slot(id))).width),
        );
      const drag = async (target, x) => {
        const p = await point(target);
        await page.mouse.move(p.x, p.y);
        await page.mouse.down();
        await page.mouse.move(x, p.y, { steps: 10 });
        await page.mouse.up();
      };
      try {
        const fixed = await widths();
        check(fixed[0] <= 384, 'The Breadcrumb starts wider than a Panel’s own width may be');
        const controls = await rect(slot('edit-layout'));
        const view = await rect(slot('view'));
        const topRect = await rect(top);
        const breadcrumbBefore = await rect(slot('breadcrumb'));
        const buttonsEnd = await page
          .getByRole('button', { name: 'Hide sidebar' })
          .evaluate((el) => el.getBoundingClientRect().right);
        const gap = breadcrumbBefore.x - buttonsEnd;
        check(gap >= 0 && gap <= 12, 'The Breadcrumb is not right after the show/hide buttons');
        check(
          topRect.x + topRect.width - (controls.x + controls.width) <= 12,
          'The controls are not at the far right',
        );
        await exitEdit();
        check(
          near((await rect(slot('breadcrumb'))).x, breadcrumbBefore.x),
          'Leaving Edit Layout mode moved the Breadcrumb',
        );
        const outside = await rect(slot('edit-layout'));
        check(
          near(outside.x + outside.width, controls.x + controls.width),
          'Leaving Edit Layout mode moved the right end',
        );
        await enterEdit();
        check(
          near((await rect(slot('breadcrumb'))).x, breadcrumbBefore.x),
          'Entering Edit Layout mode again moved the Breadcrumb',
        );
        check(
          near((await rect(slot('view'))).x, view.x),
          'Entering Edit Layout mode again moved View',
        );
        for (const name of ['Add Panel', 'Save', 'Exit']) {
          const p = await point(button(name));
          check(
            await button(name).evaluate(
              (element, pt) => element.contains(document.elementFromPoint(pt.x, pt.y)),
              p,
            ),
            `${name} is clipped or covered`,
          );
        }
        const viewEdge = top.getByRole('separator', { name: 'Resize View', exact: true });
        await drag(viewEdge, topRect.x + topRect.width - 1);
        check(
          near((await rect(slot('view'))).width, 45),
          'The View Panel did not stop at one icon',
        );
        check(
          await slot('view').locator('[data-sink-panel-icon="view"]').count(),
          'View did not switch to its icon',
        );
        check(
          near((await rect(slot('edit-layout'))).width, fixed[2]),
          'Resizing View changed the Edit Layout controls',
        );
        const viewFloor = (await rect(slot('view'))).width;
        await drag(viewEdge, (await point(viewEdge)).x - (fixed[1] - viewFloor));
        await slot('view')
          .getByRole('tab', { name: 'Preview', exact: true })
          .waitFor({ timeout: 3000 });
        const breadcrumbEdge = top.getByRole('separator', {
          name: 'Resize Breadcrumb',
          exact: true,
        });
        const breadcrumbStart = await point(breadcrumbEdge);
        // The Breadcrumb's edge faces the Spacer that fills, on its right.
        await drag(breadcrumbEdge, breadcrumbStart.x + 50);
        const resized = await widths();
        check(near(resized[0], fixed[0] + 50), 'The Breadcrumb edge did not resize its Panel');
        check(
          near(resized[1], fixed[1]) && near(resized[2], fixed[2]),
          'Resizing the Breadcrumb changed another Panel',
        );
        await drag(breadcrumbEdge, topRect.x + topRect.width - 1);
        const limit = await rect(slot('edit-layout'));
        check(
          limit.x + limit.width <= topRect.x + topRect.width + 1,
          'Dragging a Panel past the limit overflowed the bar',
        );
        check(
          (await rect(slot('breadcrumb'))).x >= topRect.x - 1,
          'Dragging a Panel past the free room pushed it out of the bar',
        );
      } finally {
        await page.mouse.up();
        await exitEdit();
      }
    },
  );

  await verify(
    "A resized View keeps its width: its entries share the room, and it folds to its icon only below its entries' smallest width.",
    async () => {
      await enterEdit();
      const view = bar('topBar').locator('[data-layout-section="sec-top-view"]');
      const resize = view.getByRole('separator', { name: 'Resize View', exact: true });
      const icon = view.locator('[data-sink-panel-icon="view"]');
      const shiftEdge = async (delta) => {
        const p = await point(resize);
        await page.mouse.move(p.x, p.y);
        await page.mouse.down();
        await page.mouse.move(p.x + delta, p.y, { steps: 8 });
        await page.mouse.up();
      };
      try {
        const initial = await rect(view);
        const smallest = Number(
          await view.locator('[data-section-id]').getAttribute('data-content-min'),
        );
        check(
          smallest > 45 && smallest < initial.width,
          'View has no smallest width below its own width',
        );
        await shiftEdge(20);
        check(
          near((await rect(view)).width, initial.width - 20),
          'A slightly narrower View did not keep the width it was given',
        );
        check(
          (await view.getByRole('tab').count()) > 0 && !(await icon.count()),
          'View turned into its icon while its entries still fit',
        );
        await shiftEdge(initial.width - smallest);
        await icon.waitFor({ timeout: 3000 });
        check(
          near((await rect(view)).width, 45),
          'A View narrower than its entries kept empty room instead of folding to one icon',
        );
        check(
          (await view.getByRole('tab').count()) === 0,
          'View left partially visible tabs beside its icon',
        );
        await shiftEdge(-(initial.width - 45));
        await view.getByRole('tab', { name: 'Chat', exact: true }).waitFor({ timeout: 3000 });
        const back = await rect(view);
        check(
          near(back.width, initial.width),
          'View did not come back at the width it was dragged to',
        );
        await shiftEdge(-150);
        const before = await rect(view);
        check(near(before.width, back.width + 150), 'Widening View did not widen it');
        const lastTab = await rect(view.getByRole('tab').last());
        check(
          before.x + before.width - (lastTab.x + lastTab.width) <= 16,
          'View has empty room after its last entry',
        );
        await startAdd('Plan');
        await moveTo(tile('chat'));
        const target = tile('chat').locator('[data-layout-zone="right"]');
        await target.waitFor({ timeout: 3000 });
        await moveTo(target);
        await page.mouse.up();
        const plan = view.getByRole('tab', { name: 'Plan', exact: true });
        await plan.waitFor({ timeout: 3000 });
        const track = view.getByRole('tablist');
        const trackBounds = await rect(track);
        const final = await rect(view);
        check(
          near(final.width, before.width),
          'View changed the width it was given when a Tile was added',
        );
        const planBounds = await rect(plan);
        check(
          planBounds.x >= trackBounds.x &&
            planBounds.x + planBounds.width <= trackBounds.x + trackBounds.width + 1 &&
            planBounds.x + planBounds.width <= final.x + final.width + 1,
          'The new View entry is clipped',
        );
        const p = await point(plan);
        check(
          await plan.evaluate(
            (element, center) => element.contains(document.elementFromPoint(center.x, center.y)),
            p,
          ),
          'The new entry is covered by another control',
        );
      } finally {
        await page.mouse.up();
        await exitEdit();
      }
    },
  );

  await verify(
    'Tabs show icons, can be reordered by dragging, and Save keeps the new order across a reload.',
    async () => {
      await enterEdit();
      const projects = page.locator('[data-section-id="sec-sidebar-projects"]');
      const order = () =>
        projects
          .locator('[data-layout-tab]')
          .evaluateAll((tabs) => tabs.map((tab) => tab.dataset.layoutTab));
      const before = await order();
      const first = projects.locator('[data-layout-tab]').first();
      const last = projects.locator('[data-layout-tab]').last();
      check(await first.getAttribute('title'), 'A tab is missing its Panel name on hover');
      await moveTo(first);
      await page.mouse.down();
      await moveTo(last);
      check((await order()).join() === before.join(), 'Tabs reordered before release');
      await page.mouse.up();
      const after = await order();
      check(
        after.join() === [...before.slice(1), before[0]].join(),
        'Tabs did not reorder on release',
      );

      // Only the explicit save is rejected. The draft must remain editable for retry.
      const rejected = async (route) => {
        if (route.request().method() === 'PUT')
          await route.fulfill({ status: 503, json: { error: 'Test save failure' } });
        else await route.continue();
      };
      await page.route('**/api/layout', rejected);
      try {
        await (await control('Save')).click();
        await page.getByText('Could not save layout', { exact: true }).waitFor({ timeout: 3000 });
        check(
          (await edit.count()) && (await order()).join() === after.join(),
          'A failed Save lost the draft',
        );
      } finally {
        await page.unroute('**/api/layout', rejected);
      }
      await (await control('Save')).click();
      await edit.waitFor({ state: 'detached', timeout: 5000 });
      const bootstrapped = page.waitForResponse((response) =>
        response.url().endsWith('/api/bootstrap'),
      );
      await page.reload();
      await bootstrapped;
      await projects
        .locator('[data-layout-tab="' + after[0] + '"]')
        .first()
        .waitFor();
      await page.waitForFunction(
        (wanted) =>
          Array.from(
            document.querySelectorAll('[data-section-id="sec-sidebar-projects"] [data-layout-tab]'),
            (tab) => tab.dataset.layoutTab,
          ).join() === wanted,
        after.join(),
        { timeout: 3000 },
      );
    },
  );

  await verify(
    'A Panel can move to a Floating. Close keeps its place, View brings it back, and Remove Floating takes it out.',
    async () => {
      await enterEdit();
      await startAdd('Plan');
      await moveTo(tile('chat'));
      const center = tile('chat').locator('[data-layout-zone="center"]');
      await center.waitFor({ timeout: 3000 });
      await moveTo(center);
      await page.mouse.up();
      const planTab = tile('chat').locator('[data-layout-tab="plan"]');
      await planTab.click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Show in Floating' }).click();
      // The default layout already has a Floating (Files, web only), so Show in Floating asks which one.
      const newFloating = page.getByRole('menuitem', { name: 'New Floating' });
      if (await newFloating.isVisible().catch(() => false)) await newFloating.click();
      const floating = page.getByRole('dialog', { name: 'Floating: Plan' });
      await floating.waitFor({ timeout: 3000 });
      const initial = await rect(floating);
      await (await control('Save')).click();
      await edit.waitFor({ state: 'detached' });
      const handle = { x: initial.x + Math.min(115, initial.width / 2), y: initial.y + 7 };
      await page.mouse.move(handle.x, handle.y);
      await page.mouse.down();
      await page.mouse.move(handle.x + 65, handle.y + 40, { steps: 6 });
      await page.mouse.up();
      const moved = await rect(floating);
      check(moved.x > initial.x + 40, 'Dragging the Floating’s edge did not move it');
      await floating.getByRole('button', { name: 'Close floating' }).click();
      await floating.waitFor({ state: 'detached' });
      const view = bar('topBar').getByRole('tab', { name: 'Plan', exact: true });
      check(
        (await view.getAttribute('aria-selected')) === 'false',
        'A hidden Floating is shown as selected',
      );
      await view.click();
      check(near((await rect(floating)).x, moved.x), 'Showing a Floating lost its saved position');
      // Close hides it; taking it out of the layout is an option in Edit Layout mode.
      await floating.getByRole('button', { name: 'Close floating' }).click();
      await floating.waitFor({ state: 'detached' });
      await view.click();
      await floating.waitFor();
      await (await control('Edit Layout')).click();
      await floating.getByRole('button', { name: 'Plan options' }).click();
      await page.getByRole('menuitem', { name: 'Remove Floating' }).click();
      await view.waitFor({ state: 'detached' });
      await (await control('Save')).click();
      await edit.waitFor({ state: 'detached' });
    },
  );
  await verify(
    'A Container shows and hides from its button, and auto show/hide only opens at the corresponding edge.',
    async () => {
      await button('Hide sidebar').click();
      await bar('sidebar').waitFor({ state: 'detached' });
      await button('Show sidebar').click();
      await bar('sidebar').waitFor();
      await page
        .waitForResponse(
          (response) =>
            response.url().endsWith('/api/layout') && response.request().method() === 'PUT',
          { timeout: 2000 },
        )
        .catch(() => {});
      const response = await page.request.get(base + '/api/bootstrap');
      const { layout } = await response.json();
      const before = structuredClone(layout);
      for (const id of ['sidebar', 'rightBar', 'bottomBar']) {
        Object.assign(layout.containers[id], {
          enabled: true,
          canHide: true,
          autoHide: true,
          visible: true,
        });
      }
      await page.mouse.move(700, 500);
      const issue = async (data, revision) => {
        const result = await page.request.put(base + '/api/layout', {
          data: { layout: data, baseRevision: revision, saveId: 'layout-browser-' + Date.now() },
        });
        check(result.ok(), 'Could not set up Container auto show/hide: ' + result.status());
        return (await result.json()).layout.revision;
      };
      // The Top Bar never hides.
      const hiding = '[data-container-id]:not([data-container-id="topBar"])';
      const revision = await issue(layout, before.revision ?? 0);
      try {
        await page.locator(hiding).first().waitFor({ state: 'detached', timeout: 3000 });
        await page.keyboard.press('Alt+Shift+e');
        await edit.waitFor();
        try {
          check(
            (await page.locator(hiding).count()) === 0,
            'Entering Edit Layout opened auto-hidden Containers',
          );
        } finally {
          await exitEdit();
        }
        for (const [id, x, y] of [
          ['sidebar', 2, 400],
          ['rightBar', 1438, 400],
          ['bottomBar', 700, 898],
        ]) {
          await page.mouse.move(x, y);
          await bar(id).waitFor({ timeout: 3000 });
          check(
            (await page.locator(hiding).count()) === 1,
            'Another Container opened when revealing ' + id,
          );
          await page.mouse.move(700, 500);
          await bar(id).waitFor({ state: 'detached', timeout: 3000 });
        }
      } finally {
        await issue(before, revision);
      }
    },
  );
  await verify(
    'A long session title in the Breadcrumb truncates before the project name.',
    async () => {
      const bootstrap = await (await page.request.get(base + '/api/bootstrap')).json();
      const project = bootstrap.projects.find((entry) => entry.name === 'demo-project');
      const caption =
        'A long title for the Top Bar sizing check ' +
        Date.now() +
        ' with several more words at the end';
      const result = await page.request.post(base + '/api/sessions', {
        data: { projectId: project.id, harnessId: 'pi', text: caption },
      });
      check(result.ok(), 'Could not create the long-title fixture session');
      const { session } = await result.json();
      const { layout } = await (await page.request.get(base + '/api/bootstrap')).json();
      const select = async (data, baseRevision) => {
        const response = await page.request.put(base + '/api/layout', {
          data: { layout: data, baseRevision, saveId: 'breadcrumb-fixture-' + Date.now() },
        });
        check(response.ok(), 'Could not select the fixture session');
        return (await response.json()).layout.revision;
      };
      const revision = await select(
        { ...layout, activeProjectId: project.id, activeSessionId: session.id },
        layout.revision,
      );
      await page.reload();
      try {
        const breadcrumb = bar('topBar').getByRole('navigation', { name: 'Breadcrumb' });
        await breadcrumb.getByRole('button').nth(1).waitFor({ timeout: 5000 });
        const [projectTruncated, sessionTruncated] = await breadcrumb
          .getByRole('button')
          .evaluateAll((buttons) =>
            buttons.map((button) => {
              const label = button.lastElementChild;
              return label.scrollWidth > label.clientWidth + 1;
            }),
          );
        check(
          !projectTruncated && sessionTruncated,
          'The Breadcrumb did not truncate the title before the project',
        );
        check(
          (await rect(bar('topBar').locator('[data-layout-section="sec-top-breadcrumb"]'))).width <=
            (await rect(bar('topBar'))).width / 2,
          'The session title stretched the default Breadcrumb',
        );
      } finally {
        await select(layout, revision);
        await page.reload();
      }
    },
  );

  await exitEdit();
  const failures = cases.filter((entry) => entry.failed);
  if (failures.length) throw new Error(JSON.stringify({ cases }, null, 2));
  return cases;
};
