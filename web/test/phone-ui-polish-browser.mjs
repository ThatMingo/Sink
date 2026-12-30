// Run against an isolated server/test/fake-server.ts.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const { devices, webkit } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3375';
const before = process.env.SINK_BEFORE === '1';
const screenshots = join(
  process.env.SINK_SCREENSHOTS ?? 'output/playwright/phone-ui-polish',
  before ? 'before' : 'after',
);
const browser = await webkit.launch();
const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const projectName = 'Phone release workshop';
const paste = Array.from(
  { length: 60 },
  (_, i) => `Line ${i + 1} of the pasted release checklist, ready for the phone review.`,
).join('\n');

async function request(context, path, method = 'GET', data) {
  const response = await context.request.fetch(base + '/api' + path, { method, data });
  assert.ok(response.ok(), await response.text());
  return response.json();
}

async function until(read, check, message) {
  for (let i = 0; i < 360; i += 1) {
    const value = await read();
    if (check(value)) return value;
    await pause(125);
  }
  assert.fail(message);
}

try {
  await mkdir(screenshots, { recursive: true });
  const setup = await browser.newContext();
  await request(setup, '/auth/login', 'POST', {
    username: 'admin',
    password: 'test-pass-secret-123',
  });
  const { project } = await request(setup, '/projects', 'POST', { mode: 'new', name: projectName });
  const { session } = await request(setup, '/sessions', 'POST', {
    projectId: project.id,
    harnessId: 'pi',
    // Exercise the same label width even when the fake server changes its default.
    model: 'mac-oai/demo',
    text: 'Review the release checklist',
  });
  const sessionPath = '/sessions/' + session.id;
  const { attachment } = await request(setup, '/attachments', 'POST', {
    name: 'Pasted text',
    textContent: paste,
  });
  const followup = Array.from({ length: 21 }, (_, i) => `Release note ${i + 1}`);
  for (const text of followup) {
    await request(setup, sessionPath + '/turns', 'POST', { text, mode: 'queue' });
  }
  await request(setup, sessionPath + '/turns', 'POST', {
    text: '',
    attachments: [attachment],
    mode: 'queue',
  });
  await until(
    () => request(setup, sessionPath),
    ({ session: current, turns }) => turns.length === 23 && !current.activeTurnId,
    'The fixture should contain all 23 completed turns',
  );
  const storageState = await setup.storageState();
  const profiles = ['iPhone 16 Pro', 'iPhone SE', 'iPhone 15', 'iPhone 15 Pro Max'].flatMap(
    (device) =>
      [false, true].flatMap((landscape) =>
        ['light', 'dark'].map((colorScheme) => ({
          device: device + (landscape ? ' landscape' : ''),
          name: `${device.toLowerCase().replaceAll(' ', '-')}-${landscape ? 'landscape' : 'portrait'}-${colorScheme}`,
          colorScheme,
        })),
      ),
  );

  const screens = await Promise.all(
    profiles.map(async ({ device, name, colorScheme }) => {
      const profile = devices[device];
      const context = await browser.newContext({ ...profile, colorScheme, storageState });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const save = (screen) =>
        page.screenshot({ path: join(screenshots, name + '-' + screen + '.png'), scale: 'css' });
      const assertHeaderCircle = async (control, { horizontalOffset = -2, iconSize } = {}) => {
        await control.waitFor();
        const { bounds, glyph, borderRadius, boxShadow } = await control.evaluate((el) => {
          const { borderRadius, boxShadow } = getComputedStyle(el);
          return {
            bounds: el.getBoundingClientRect().toJSON(),
            glyph: el.querySelector('svg').getBoundingClientRect().toJSON(),
            borderRadius,
            boxShadow,
          };
        });
        assert.equal(bounds.width, 44);
        assert.equal(bounds.height, 44);
        if (iconSize) {
          assert.equal(glyph.width, iconSize);
          assert.equal(glyph.height, iconSize);
        }
        assert.equal(borderRadius, '999px');
        assert.notEqual(boxShadow, 'none');
        assert.ok(
          Math.abs(glyph.x + glyph.width / 2 - (bounds.x + bounds.width / 2 + horizontalOffset)) <=
            1,
        );
        assert.ok(Math.abs(glyph.y + glyph.height / 2 - (bounds.y + bounds.height / 2)) <= 1);
      };
      await page.goto(base);
      const projectRow = button(page, new RegExp(projectName)).filter({ hasText: projectName });
      await projectRow.waitFor();
      if (before) await button(page, 'Collapse ' + projectName).waitFor();
      else
        await until(
          () => projectRow.getAttribute('aria-expanded'),
          (value) => value === 'true',
          `${name} opens the default project`,
        );
      await button(page, 'New session in ' + projectName).waitFor();
      await save('home');
      const home = page.locator('.sink-phone-home-header');
      const homeBox = before ? null : await home.boundingBox();
      if (!before) {
        assert.equal(await home.innerText(), 'Sink');
        const homeStyle = await home.evaluate((el) => {
          const { backgroundColor, backdropFilter } = getComputedStyle(el);
          return { backgroundColor, backdropFilter };
        });
        await button(page, 'Phone Settings').tap();
        const settingsHeader = page.locator('.sink-phone-settings-header');
        assert.deepEqual(
          await settingsHeader.evaluate((el) => {
            const { backgroundColor, backdropFilter } = getComputedStyle(el);
            return { backgroundColor, backdropFilter };
          }),
          homeStyle,
        );
        assert.equal(homeStyle.backdropFilter, 'blur(16px)');
        await button(page, 'Appearance').tap();
        const settingsBack = button(page, 'Back');
        await assertHeaderCircle(settingsBack);
        await save('back-appearance');
        await settingsBack.tap();
        const closeSettings = button(page, 'Close Phone Settings');
        await assertHeaderCircle(closeSettings, { horizontalOffset: 0, iconSize: 24 });
        await save('close-settings');
        await closeSettings.tap();
        assert.ok(
          await home
            .getByRole('heading')
            .evaluate((el) => parseFloat(getComputedStyle(el).fontSize) >= 24),
        );
        for (const label of ['Phone Settings', 'Transfers']) {
          const control = button(home, label);
          const box = await control.boundingBox();
          assert.ok(box.width >= 44 && box.height >= 44);
          assert.equal(
            await control.locator('svg').evaluate((el) => el.getBoundingClientRect().width),
            24,
          );
          assert.equal(
            await control.evaluate((el) => getComputedStyle(el).webkitTapHighlightColor),
            'rgba(0, 0, 0, 0)',
          );
        }
      }

      if (before) {
        await projectRow.tap();
      } else {
        const sessionRow = page
          .locator('.sink-phone-tree-session')
          .getByText(session.title, { exact: true });
        await projectRow.tap();
        assert.equal(await projectRow.getAttribute('aria-expanded'), 'false');
        await sessionRow.waitFor({ state: 'hidden' });
        await projectRow.tap();
        assert.equal(await projectRow.getAttribute('aria-expanded'), 'true');
        await sessionRow.tap();
      }
      await page.locator('[data-pasted-text]').waitFor();
      await save('chat');
      if (before) {
        await button(page, 'Find in chat').tap();
        await save('search');
        return null;
      }

      const header = page.locator('.sink-phone-session-header');
      const chatBox = await header.boundingBox();
      assert.equal(chatBox.y, homeBox.y);
      assert.equal(chatBox.height, homeBox.height);
      const glass = await header.evaluate((el) => {
        const style = getComputedStyle(el.parentElement, '::before');
        return {
          blur: style.backdropFilter,
          height: parseFloat(style.height),
          mask: style.maskImage,
          pointerEvents: style.pointerEvents,
        };
      });
      assert.equal(glass.blur, 'blur(3px)');
      assert.equal(glass.height, chatBox.height + 16);
      assert.ok(glass.mask.startsWith('linear-gradient('));
      assert.equal(glass.pointerEvents, 'none');
      const chrome = await header.evaluate((el) => {
        const style = getComputedStyle(el);
        return { blur: style.backdropFilter, line: style.boxShadow };
      });
      assert.deepEqual(chrome, { blur: 'none', line: 'none' });
      const back = header.getByRole('button', { name: 'Back', exact: true });
      const files = button(page, 'Project files');
      const more = button(page, 'More views');
      const actions = header.locator('.sink-phone-session-actions');
      const [backBox, filesBox, moreBox, actionsBox] = await Promise.all(
        [back, files, more, actions].map((element) => element.boundingBox()),
      );
      assert.equal(backBox.x - chatBox.x, 10);
      assert.equal(chatBox.x + chatBox.width - (actionsBox.x + actionsBox.width), 10);
      assert.equal(backBox.y, actionsBox.y);
      assert.equal(backBox.height, actionsBox.height);
      assert.equal(moreBox.x - filesBox.x - filesBox.width, 2);
      assert.equal(filesBox.x - actionsBox.x, 8);
      assert.equal(actionsBox.x + actionsBox.width, moreBox.x + moreBox.width);
      assert.ok(
        [backBox, filesBox, moreBox].every(({ width, height }) => width >= 44 && height >= 44),
      );
      await assertHeaderCircle(back);
      assert.notEqual(await actions.evaluate((el) => getComputedStyle(el).boxShadow), 'none');
      const iconBoxes = await Promise.all(
        [back, files, more].map((element) => element.locator('svg').boundingBox()),
      );
      const iconAlignment = [
        [backBox, -2],
        [filesBox, 0],
        [moreBox, 0],
      ];
      for (const [index, [control, offset]] of iconAlignment.entries()) {
        const icon = iconBoxes[index];
        assert.equal(icon.x + icon.width / 2, control.x + control.width / 2 + offset);
        assert.equal(icon.y + icon.height / 2, control.y + control.height / 2);
      }
      const transcript = page.locator('.sink-phone-transcript');
      const assertTitleStationary = async () => {
        assert.deepEqual(
          await header.boundingBox(),
          chatBox,
          name + ' keeps the title bar in place',
        );
        assert.equal(
          await page.evaluate(() => window.scrollY),
          0,
          name + ' scrolls only the transcript',
        );
      };
      const geometry = await header.evaluate((el) => {
        const page = el.closest('.sink-phone-page');
        const originalTop = el.getBoundingClientRect().top;
        page.style.paddingTop = '48px';
        const rect = el.getBoundingClientRect();
        const bounds = {
          shift: rect.top - originalTop,
          height: rect.height,
          frostTop: el.parentElement.getBoundingClientRect().top,
          titleTop: rect.top,
        };
        page.style.removeProperty('padding-top');
        return bounds;
      });
      assert.equal(geometry.shift, 48, 'the whole title sits below the system inset');
      assert.equal(geometry.height, chatBox.height, 'the system inset does not enlarge the title');
      assert.equal(geometry.frostTop, geometry.titleTop, 'the frost starts under the system inset');
      if (name === 'iphone-16-pro-landscape-light') {
        const field = page.locator('textarea[data-sink-composer-input]');
        const phonePage = page.locator('.sink-phone-page');
        await field.focus();
        await page.evaluate(() => {
          Object.defineProperties(window.visualViewport, {
            height: { configurable: true, value: 110 },
            offsetTop: { configurable: true, value: 24 },
          });
          window.visualViewport.dispatchEvent(new Event('resize'));
        });
        await phonePage.and(page.locator('[data-keyboard-open]')).waitFor();
        const [titleBox, fieldBox, actionsBox] = await Promise.all([
          header.boundingBox(),
          field.boundingBox(),
          page.locator('.sink-phone-composer-actions').boundingBox(),
        ]);
        assert.equal(titleBox.y, 24);
        assert.ok(fieldBox.y >= titleBox.y + titleBox.height);
        assert.ok(fieldBox.y + fieldBox.height <= 134);
        assert.ok(actionsBox.y + actionsBox.height <= 134);
        await field.blur();
        await page.evaluate(() => {
          Reflect.deleteProperty(window.visualViewport, 'height');
          Reflect.deleteProperty(window.visualViewport, 'offsetTop');
          window.visualViewport.dispatchEvent(new Event('resize'));
        });
        await phonePage.and(page.locator('[data-keyboard-open]')).waitFor({ state: 'detached' });
        await assertTitleStationary();
      }
      const box = page.locator('.sink-phone-message-box');
      const send = box
        .getByRole('button', { name: 'Send', exact: true })
        .locator('.sink-icon-btn-disc');
      const [boxBounds, sendBounds] = await Promise.all([box.boundingBox(), send.boundingBox()]);
      const sendRightGap = boxBounds.x + boxBounds.width - sendBounds.x - sendBounds.width;
      const sendBottomGap = boxBounds.y + boxBounds.height - sendBounds.y - sendBounds.height;
      const attachmentBounds = await box
        .getByRole('button', { name: 'Add attachment' })
        .boundingBox();
      assert.equal(
        sendRightGap,
        sendBottomGap,
        'Send has equal room from both edges of the message box',
      );
      assert.equal(
        sendRightGap,
        attachmentBounds.x - boxBounds.x,
        'The toolbar shares one side inset',
      );
      const menu = page.getByRole('menu', { name: 'More views' });
      assert.equal(await more.locator('svg path').getAttribute('transform'), 'rotate(90 8 8)');
      await more.tap();
      await menu.getByRole('menuitem', { name: 'Git status' }).tap();
      const viewBack = button(page.getByRole('dialog', { name: 'Git status' }), 'Back');
      await assertHeaderCircle(viewBack);
      await save('back-git');
      await viewBack.tap();
      assert.equal(await more.getAttribute('aria-expanded'), 'false');
      assert.equal(await more.evaluate((el) => el.matches(':focus-visible')), false);
      assert.equal(
        await more
          .locator('.sink-icon-btn-disc')
          .evaluate((el) => getComputedStyle(el).backgroundColor),
        'rgba(0, 0, 0, 0)',
      );
      await more.tap();
      await menu.getByRole('menuitem', { name: 'Search' }).tap();
      const search = page.getByRole('textbox', { name: 'Find in chat…' });
      assert.ok(await search.evaluate((el) => el === document.activeElement));
      const searchBox = await search.locator('..').boundingBox();
      const searchBar = await page.locator('.sink-phone-find').boundingBox();
      assert.ok(searchBar.width <= 440 && searchBar.height <= 56);
      assert.ok(searchBox.width >= searchBar.width - 164);
      const searchCenter = searchBox.y + searchBox.height / 2;
      for (const action of ['Previous match', 'Next match', 'Close find']) {
        const control = await button(page, action).boundingBox();
        assert.ok(Math.abs(control.y + control.height / 2 - searchCenter) <= 1);
      }
      await save('search');
      await search.fill('Release note 1');
      await page.locator('mark.sink-find-mark').first().waitFor({ state: 'attached' });
      const matchCount = await page.locator('.sink-phone-find-count').boundingBox();
      assert.ok(Math.abs(matchCount.y + matchCount.height / 2 - searchCenter) <= 1);
      const closeFind = button(page, 'Close find');
      assert.equal(await closeFind.evaluate((el) => getComputedStyle(el).boxShadow), 'none');
      await closeFind.tap();

      await files.tap();
      const projectFiles = page.getByRole('dialog', { name: 'Project files' });
      const filesBack = button(projectFiles, 'Back');
      await assertHeaderCircle(filesBack);
      await save('back-files');
      await button(projectFiles, 'Transfers').tap();
      const transfersBack = button(page.getByRole('dialog', { name: 'Transfers' }), 'Back');
      await assertHeaderCircle(transfersBack);
      await save('back-transfers');
      await transfersBack.tap();
      await filesBack.tap();

      const latest = button(page, 'Jump to latest');
      if (await latest.isVisible()) await latest.tap();
      const pasted = page.locator('[data-pasted-text]');
      assert.equal(await pasted.locator('> div').textContent(), paste);
      await pasted.scrollIntoViewIfNeeded();
      await save('pasted-text');
      if (await latest.isVisible()) await latest.tap();
      const model = button(page, 'Model and effort');
      assert.equal(await model.getAttribute('data-kind'), 'picker');
      const pillBox = await model.boundingBox();
      assert.equal(pillBox.height, 36);
      assert.ok(pillBox.width <= 192);
      assert.equal(await model.innerText(), 'mac-oai/demo');
      await model.tap();
      const modelDock = page.locator('[data-phone-dock="model"]');
      // The model has no levels: the list opens by itself, and the arrow goes back to the message box.
      const modelBack = button(page, 'Back to message box');
      await assertHeaderCircle(modelBack);
      await save('back-model');
      await modelBack.tap();
      await modelDock.waitFor({ state: 'detached' });

      const imageName = 'Preview.png';
      await page.locator('.sink-phone-message-box input[type="file"]').setInputFiles({
        name: imageName,
        mimeType: 'image/png',
        buffer: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAGAAAAA2CAIAAAC3LQuFAAAAbUlEQVR4nO3QMQ0AIADAMNRhBmW4xAEPBzuaTMDSMdfWpfH9IB4gQIAAAQoHCBAgQIDCAQIECBCgcIAAAQIEKBwgQIAAAQoHCBAgQIDCAQIECBCgcIAAAQIEKBwgQIAAAQoHCBAgQIDCAQL01gGzdGAW16hH1AAAAABJRU5ErkJggg==',
          'base64',
        ),
      });
      const thumbnail = button(page, imageName);
      await thumbnail.tap();
      const imagePreview = page.getByRole('dialog', { name: imageName });
      const closePreview = button(imagePreview, 'Close preview');
      await until(
        () => imagePreview.getByRole('img').evaluate((img) => img.naturalWidth),
        (width) => width > 0,
        'Image preview loads',
      );
      await assertHeaderCircle(closePreview, { horizontalOffset: 0, iconSize: 24 });
      await save('close-preview');
      await closePreview.tap();
      await imagePreview.waitFor({ state: 'hidden' });
      await thumbnail.hover();
      await button(page, `Remove ${imageName}`).tap();

      // Keep an older turn in view as the reply starts to stream.
      await transcript.evaluate((el) => {
        el.scrollTop = Math.round(el.scrollHeight / 2);
      });
      await latest.waitFor();
      const jumpBox = await latest.boundingBox();
      assert.equal(jumpBox.width, 44);
      assert.equal(jumpBox.height, 44);
      assert.equal(jumpBox.x + jumpBox.width / 2, chatBox.x + chatBox.width / 2);
      assert.equal(await latest.innerText(), '');
      const jumpAppearance = await latest.evaluate((el) => {
        const { backdropFilter, borderRadius, maskImage } = getComputedStyle(el);
        return { backdropFilter, borderRadius, maskImage };
      });
      assert.deepEqual(jumpAppearance, {
        backdropFilter: 'blur(3px)',
        borderRadius: '999px',
        maskImage: 'none',
      });
      await save('jump');
      await assertTitleStationary();
      return {
        page,
        name,
        save,
        errors,
        latest,
        transcript,
        assertTitleStationary,
        height: profile.viewport.height,
      };
    }),
  );

  if (!before) {
    const text =
      'Streaming paragraph ' + Array.from({ length: 330 }, (_, i) => `detail-${i}`).join(' ');
    await request(setup, sessionPath + '/turns', 'POST', { text });
    await Promise.all(
      screens.map(async ({ page, name, latest, transcript, assertTitleStationary }) => {
        const stream = page.getByText(/^Fake answer to: Streaming paragraph/).last();
        await stream.waitFor({ state: 'attached' });
        const initialText = await stream.textContent();
        const bottomGap = () =>
          transcript.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
        assert.ok((await bottomGap()) > 100, name + ' stays at the older message until the tap');
        await latest.tap();
        await until(bottomGap, (gap) => gap <= 1, name + ' reaches the bottom from one tap');
        await until(
          () => stream.textContent(),
          (value) => value.length > initialText.length + 100,
          name + ' received more of the streaming answer',
        );
        assert.ok((await bottomGap()) <= 1, name + ' follows the streaming answer');
        await assertTitleStationary();
        assert.equal(await latest.isVisible(), false);
      }),
    );
    await until(
      () => request(setup, sessionPath),
      ({ session: current }) => !current.activeTurnId,
      'The long reply should finish',
    );

    await request(setup, sessionPath + '/turns', 'POST', {
      text: 'bigask about the release workflow',
    });
    await Promise.all(
      screens.map(async ({ page, name, save, errors, height }) => {
        const checkApproval = async () => {
          const card = page.locator('.sink-approval-card');
          const actions = card.locator('.sink-approval-actions button');
          await actions.last().waitFor();
          assert.equal(await actions.count(), 3);
          const rows = await actions.evaluateAll((elements) =>
            elements.map((el) => {
              const box = el.getBoundingClientRect();
              return { top: box.top, bottom: box.bottom, height: box.height };
            }),
          );
          assert.ok(
            rows.every(
              (row) =>
                row.height >= 44 && row.top === rows[0].top && row.top >= 0 && row.bottom <= height,
            ),
            name + ' approval answers fit on screen in one row: ' + JSON.stringify(rows),
          );
          const canScroll = await card
            .locator('[data-sink-approval-body]')
            .evaluate((el) => el.scrollHeight > el.clientHeight + 100);
          assert.ok(canScroll, name + ' very long approval body scrolls');
        };

        await checkApproval();
        await save('approval');
        await button(page, 'Back').tap();
        await checkApproval();
        await save('home-approval');
        assert.deepEqual(errors, []);
        console.log('Passed ' + name);
      }),
    );
  }
} finally {
  await browser.close();
}
