/*
 * Terminal regressions (VPS playground, 2026-12-04). Run on a fresh fake Sink:
 *   node --import tsx server/test/fake-server.ts /tmp/sink-terminal-test 3091
 * then open port 3091 in Playwright CLI and run
 *   playwright-cli run-code --filename web/test/terminal-browser.js
 * Checks: typing in the Chat composer stays in the composer while a Terminal is shown
 * (the Terminal used to be re-created and re-focused on every draft save), typing in
 * the Terminal reaches the shell, the cursor is a thin bar, the Terminal is not re-created
 * (flicker) while a chat streams, its scrollbar is as thin as Sink's others, the cursor
 * is text height and the output keeps space from the bottom edge.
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
  await page.locator('[aria-label="Terminal"]').first().click();
  const newShell = page.getByRole('button', { name: /New shell/ });
  if (await newShell.count()) await newShell.first().click();
  await page
    .locator('.xterm-rows')
    .first()
    .getByText('$', { exact: false })
    .or(page.locator('.xterm-rows').first().getByText('#', { exact: false }))
    .first()
    .waitFor();

  const composer = page.locator('textarea[data-sink-composer-input="true"]').first();
  await composer.fill('');
  await composer.click();
  const marker = 'composer-typing-check';
  await page.keyboard.type(marker, { delay: 80 });
  await page.waitForTimeout(1000);
  expect((await composer.inputValue()).includes(marker), 'Composer lost typed letters');
  const rowsAfterComposer = await page.locator('.xterm-rows').first().innerText();
  expect(!rowsAfterComposer.includes(marker.slice(1)), 'Composer typing leaked into the Terminal');
  expect(
    await page.evaluate(
      () => document.activeElement?.getAttribute('data-sink-composer-input') === 'true',
    ),
    'Focus moved away from the composer',
  );
  await composer.fill('');

  await page.locator('.xterm-screen').first().click();
  await page.keyboard.type('echo terminal-typing-check', { delay: 20 });
  await page.keyboard.press('Enter');
  await page.locator('.xterm-rows').first().getByText('terminal-typing-check').nth(1).waitFor();

  const cursorClass = await page.evaluate(
    () => document.querySelector('.xterm .xterm-cursor')?.className ?? '',
  );
  expect(cursorClass.includes('xterm-cursor-bar'), `Cursor is not a bar: ${cursorClass}`);
  // The bar is drawn at text height, not over the whole (1.55 line-height) cell.
  const cursorSize = await page.evaluate(() => {
    const c = document.querySelector('.xterm .xterm-cursor');
    if (!c) return null;
    return {
      bar: parseFloat(getComputedStyle(c, '::before').height),
      cell: c.getBoundingClientRect().height,
    };
  });
  expect(
    cursorSize && cursorSize.bar > 0 && cursorSize.bar < cursorSize.cell * 0.8,
    `Cursor is too tall: ${JSON.stringify(cursorSize)}`,
  );
  // Output keeps space-12 (12px) from the bottom edge.
  const bottomPad = await page.evaluate(() => {
    // The box that keeps the room is the one around the box that xterm measures (its fit counts padding as room).
    const measured = document.querySelector('.xterm')?.parentElement;
    if (!measured || parseFloat(getComputedStyle(measured).paddingBottom) !== 0) return -1;
    return parseFloat(getComputedStyle(measured.parentElement).paddingBottom);
  });
  expect(bottomPad >= 12, `Terminal bottom padding is ${bottomPad}px`);

  // Streaming in the chat must not re-create the Terminal (it flickered on every event).
  const termNode = await page.locator('.xterm').first().elementHandle();
  await composer.click();
  await page.keyboard.type('long');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(3000);
  expect(
    await termNode.evaluate((el) => el.isConnected),
    'The Terminal was re-created while the chat streamed',
  );
  const stop = page.getByRole('button', { name: /^Stop/ });
  if (await stop.count()) await stop.first().click();

  // Thin scrollbar like the rest of Sink.
  await page.locator('.xterm-screen').first().click();
  await page.keyboard.type('seq 1 300', { delay: 10 });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(800);
  const barWidth = await page.evaluate(() => {
    const bar = document.querySelector('.xterm .xterm-scrollable-element > .scrollbar.vertical');
    return bar ? bar.getBoundingClientRect().width : -1;
  });
  expect(barWidth > 0 && barWidth <= 6, `Terminal scrollbar is ${barWidth}px wide`);
  return 'Terminal regressions passed';
};
