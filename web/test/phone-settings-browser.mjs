// Run against an isolated server/test/fake-server.ts.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

const { devices, webkit } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3375';
const screenshots = process.env.SINK_SCREENSHOTS ?? 'output/playwright/phone-settings';
const browser = await webkit.launch();
const button = (page, name) => page.getByRole('button', { name, exact: true });
const chat = (page, title) =>
  page.locator('.sink-phone-tree-session').getByText(title, { exact: true });
await mkdir(screenshots, { recursive: true });

async function request(context, path, method = 'GET', data) {
  const response = await context.request.fetch(base + '/api' + path, { method, data });
  assert.ok(response.ok(), await response.text());
  return response.json();
}

async function assertCard(card) {
  const body = await card.locator('[data-sink-approval-body]').evaluate((el) => ({
    rendered: el.clientHeight,
    content: el.scrollHeight,
    overflow: getComputedStyle(el).overflowY,
    textLength: el.textContent.length,
  }));
  assert.ok(
    body.textLength > 15_000 &&
      body.rendered > 0 &&
      body.content > body.rendered * 2 &&
      body.overflow === 'auto',
    JSON.stringify(body),
  );
  const buttons = await card.locator('.sink-approval-actions button').evaluateAll((buttons) =>
    buttons.map((button) => {
      const rect = button.getBoundingClientRect();
      return {
        label: button.textContent,
        w: rect.width,
        h: rect.height,
        top: rect.top,
        bottom: rect.bottom,
        height: innerHeight,
      };
    }),
  );
  assert.deepEqual(
    buttons.map(({ label }) => label),
    ['Approve', 'Approve for session', 'Deny'],
  );
  assert.ok(
    buttons.every(
      ({ w, h, top, bottom, height }) =>
        w >= 44 && h >= 44 && top >= 0 && bottom <= height && Math.abs(top - buttons[0].top) < 1,
    ),
    JSON.stringify(buttons),
  );
}

try {
  for (const model of ['iPhone SE', 'iPhone 15', 'iPhone 15 Pro Max']) {
    for (const landscape of [false, true]) {
      for (const colorScheme of ['light', 'dark']) {
        const profile = model + (landscape ? ' landscape' : '');
        const name =
          model.toLowerCase().replaceAll(' ', '-') +
          '-' +
          (landscape ? 'landscape' : 'portrait') +
          '-' +
          colorScheme;
        const context = await browser.newContext({
          ...devices[profile],
          colorScheme,
          reducedMotion: 'reduce',
        });
        try {
          await request(context, '/auth/login', 'POST', {
            username: 'admin',
            password: 'test-pass-secret-123',
          });
          const workspace = 'Approval review ' + name;
          const { project } = await request(context, '/projects', 'POST', {
            mode: 'new',
            name: workspace,
          });
          const { session: initial } = await request(context, '/sessions', 'POST', {
            projectId: project.id,
            harnessId: 'pi',
            text: 'Release notes',
          });
          const { session: waiting } = await request(context, '/sessions', 'POST', {
            projectId: project.id,
            harnessId: 'codex',
            text: 'Review changes',
          });

          const page = await context.newPage();
          await page.goto(base);
          const root = page.locator('.sink-phone-page');
          await root.waitFor();
          assert.equal(await root.getAttribute('data-theme'), colorScheme);
          await button(page, 'Phone Settings').click();
          await page.getByRole('heading', { name: 'Phone Settings' }).waitFor();
          const settingsRows = await page
            .locator('.sink-phone-settings-row')
            .evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height));
          assert.ok(settingsRows.length === 7 && settingsRows.every((height) => height >= 56));
          await page.screenshot({ path: screenshots + '/' + name + '-settings.png', scale: 'css' });
          await button(page, 'Notifications').click();
          assert.equal(
            await page.getByRole('switch', { name: 'Notifications' }).getAttribute('aria-checked'),
            'false',
          );
          await button(page, 'Back').click();

          if (profile === 'iPhone SE' && colorScheme === 'light') {
            const before = await request(context, '/bootstrap');
            await button(page, 'Appearance').click();
            await button(page, /^Theme/).click();
            await button(page, 'Dark').click();
            await button(page, 'Larger text').waitFor();
            assert.equal(await root.getAttribute('data-theme'), 'dark');
            assert.deepEqual(
              await page
                .locator('meta[data-sink-phone-color]')
                .evaluateAll((tags) => tags.map((tag) => tag.content)),
              ['#181818', '#181818'],
            );
            const larger = button(page, 'Larger text');
            const smaller = button(page, 'Smaller text');
            for (const control of [larger, smaller]) {
              const metrics = await control.evaluate((el) => ({
                width: el.getBoundingClientRect().width,
                height: el.getBoundingClientRect().height,
                background: getComputedStyle(el).backgroundColor,
              }));
              assert.ok(
                metrics.width >= 44 &&
                  metrics.height >= 44 &&
                  metrics.background === 'rgba(0, 0, 0, 0)',
                JSON.stringify(metrics),
              );
            }
            const back = button(page, 'Back');
            const box = await back.boundingBox();
            assert.ok(box.width === 44 && box.height === 44);
            assert.equal(await back.evaluate((el) => getComputedStyle(el).borderRadius), '999px');
            assert.notEqual(await back.evaluate((el) => getComputedStyle(el).boxShadow), 'none');
            for (let i = 0; i < 7; i += 1) await larger.click();
            assert.equal(await page.getByLabel('Current text size').textContent(), '24');
            await button(page, 'Back').click();
            await button(page, 'Harnesses and models').click();
            await button(page, /^Default harness/).click();
            await button(page, 'Codex').click();
            // The fake LiteLLM's models, as the LiteLLM provider's (step 10c: a model is always a provider's).
            await pickModel(page, /^Codex/, /^Default model/, /^pc-oai\/demo/);
            await pickModel(page, /^Pi/, /^Default model/, /^mac-oai\/demo/);
            await pickModel(page, /^Claude Code/, /^Default model/, /^pc\/demo/);
            await page.reload();
            await button(page, 'Phone Settings').click();
            assert.equal(await root.getAttribute('data-theme'), 'dark');
            await button(page, 'Appearance').click();
            assert.equal(await page.getByLabel('Current text size').textContent(), '24');
            await button(page, /^Theme/).click();
            await button(page, 'Follow phone').click();
            await button(page, 'Larger text').waitFor();
            assert.equal(await root.getAttribute('data-theme'), 'light');
            assert.deepEqual(
              await page
                .locator('meta[data-sink-phone-color]')
                .evaluateAll((tags) => tags.map((tag) => tag.content)),
              ['#E7E7E7', '#E7E7E7'],
            );
            await button(page, 'Back').click();
            await button(page, 'Harnesses and models').click();
            await button(page, /^Codex.*pc-oai/).waitFor();
            await button(page, /^Pi.*mac-oai/).waitFor();
            await button(page, /^Claude Code.*\bpc\/demo · /).waitFor();
            await button(page, 'Back').click();
            await button(page, 'Close Phone Settings').click();
            await expandProject(page, project);
            await button(page, 'New session in ' + workspace).click();
            const choices = page.getByRole('menu', { name: 'Choose harness for new session' });
            await choices.getByText('Default', { exact: true }).waitFor();
            assert.ok(
              await choices
                .getByRole('menuitem')
                .first()
                .evaluate((el) => el.getBoundingClientRect().height >= 50),
            );
            await choices.getByText('Codex', { exact: true }).click();
            assert.equal(
              await page
                .locator('.sink-phone-chat')
                .evaluate((el) => getComputedStyle(el).getPropertyValue('--chat-font-size').trim()),
              '24px',
            );
            const codex = await sendNewSession(page, 'Check Codex model');
            assert.equal(codex.harnessId, 'codex');
            assert.match(codex.model, /^sink-[^/]+\/pc-oai\/demo$/);
            await button(page, 'Back').click();
            await button(page, 'New session in ' + workspace).click();
            await choices.getByText('Claude Code', { exact: true }).click();
            const claude = await sendNewSession(page, 'Check Claude models');
            assert.equal(claude.harnessId, 'claude');
            assert.match(claude.model, /^sink-[^/]+\/pc\/demo$/);
            await button(page, 'Back').click();
            const after = await request(context, '/bootstrap');
            assert.deepEqual(after.layout, before.layout);
            assert.deepEqual(after.settings, before.settings);
            await button(page, 'Phone Settings').click();
            await button(page, 'Appearance').click();
            for (let i = 0; i < 7; i += 1) await smaller.click();
            assert.equal(await page.getByLabel('Current text size').textContent(), '17');
            await button(page, 'Back').click();
          }
          await button(page, 'Close Phone Settings').click();
          await expandProject(page, project);
          await chat(page, initial.title).click();
          await page.getByText('Fake answer to: Release notes').waitFor();
          await request(context, '/sessions/' + waiting.id + '/turns', 'POST', {
            text: 'bigask about the release notes',
          });
          const notice = page.locator('[data-session-notification]');
          await notice.waitFor();
          assert.equal(await notice.count(), 1);
          const size = await notice.evaluate((el) => {
            const title = el.querySelector('.sink-toast-title');
            const body = el.querySelector('.sink-toast-body');
            const bounds = el.getBoundingClientRect();
            const styles = getComputedStyle(body);
            return {
              lines: body.clientHeight / parseFloat(styles.lineHeight),
              length: body.textContent.length,
              title: getComputedStyle(title).whiteSpace,
              left: bounds.left,
              right: bounds.right,
              width: innerWidth,
            };
          });
          assert.ok(
            size.lines <= 3.05 &&
              size.length <= 201 &&
              size.title === 'nowrap' &&
              size.left >= 0 &&
              size.right <= size.width,
            JSON.stringify(size),
          );
          await page.screenshot({ path: screenshots + '/' + name + '-notice.png', scale: 'css' });

          await button(page, 'Open session').click();
          const card = page.locator('.sink-phone-dock-content .sink-approval-card');
          await card.waitFor();
          assert.equal(await notice.count(), 0);
          await assertCard(card);
          await page.screenshot({ path: screenshots + '/' + name + '-approval.png', scale: 'css' });
          await button(card, 'Deny').click();
          await card.waitFor({ state: 'hidden' });
          console.log(profile + ', ' + colorScheme + ' passed');
        } catch (err) {
          for (const page of context.pages())
            console.log(`The page showed: ${(await page.innerText('body')).slice(0, 1000)}`);
          throw err;
        } finally {
          await context.close();
        }
      }
    }
  }
} finally {
  await browser.close();
}

async function expandProject(page, project) {
  const toggle = button(page, project.name);
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
}

async function pickModel(page, harness, setting, choice) {
  await button(page, harness).click();
  await button(page, setting).click();
  await button(page, choice).click();
  await button(page, 'Back').click();
}

async function sendNewSession(page, message) {
  await page.locator('textarea').fill(message);
  const started = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/sessions') && response.request().method() === 'POST',
  );
  await button(page, 'Send').click();
  return (await (await started).json()).session;
}
