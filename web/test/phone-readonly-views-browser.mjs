// Run against an isolated server/test/fake-server.ts.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { startFakeModelServers } from '../../server/test/fake-model-servers.mjs';

const { devices, webkit } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3375';
const screenshots = process.env.SINK_SCREENSHOTS ?? 'output/playwright/phone-readonly-views';
const browser = await webkit.launch();
const fake = await startFakeModelServers({ port: Number(process.env.FAKE_MODEL_PORT ?? 3397) });
const button = (page, name) => page.getByRole('button', { name, exact: true });

async function request(context, path, method = 'GET', data) {
  const response = await context.request.fetch(base + '/api' + path, { method, data });
  assert.ok(response.ok(), await response.text());
  return response.json();
}

async function openView(page, name) {
  await button(page, 'More views').tap();
  await page.getByRole('menuitem', { name, exact: true }).tap();
  const dialog = page.getByRole('dialog', { name });
  await dialog.waitFor();
  return dialog;
}

async function assertFits(dialog) {
  const { width, content } = await dialog
    .locator('.sink-phone-readonly-scroll')
    .evaluate((scroll) => ({
      width: scroll.clientWidth,
      content: scroll.scrollWidth,
    }));
  assert.ok(content <= width + 1, `Horizontal overflow: ${content} > ${width}`);
}

try {
  await mkdir(screenshots, { recursive: true });
  const setup = await browser.newContext();
  await request(setup, '/auth/login', 'POST', {
    username: 'admin',
    password: 'test-pass-secret-123',
  });
  const { project } = await request(setup, '/projects', 'POST', {
    mode: 'new',
    name: 'Release workspace',
  });
  const git = (...args) => execFileSync('git', args, { cwd: project.path, stdio: 'pipe' });
  git('init', '-b', 'release-preview');
  git('config', 'user.name', 'Release team');
  git('config', 'user.email', 'release@example.com');
  await writeFile(join(project.path, 'README.md'), 'Release notes\n');
  git('add', 'README.md');
  git('commit', '-m', 'Write the release checklist');
  await mkdir(join(project.path, 'src'));
  await writeFile(join(project.path, 'src', 'navigation.ts'), 'export const menu = []\n');
  git('add', 'src/navigation.ts');
  git('commit', '-m', 'Add the phone navigation');
  await writeFile(join(project.path, 'README.md'), 'Updated release notes\n');
  await writeFile(join(project.path, 'src', 'navigation.ts'), 'export const menu = ["Plan"]\n');
  git('add', 'src/navigation.ts');
  const untracked = 'src/phone-approval-notification-and-session-navigation.ts';
  await writeFile(join(project.path, untracked), 'new\n');

  const { session } = await request(setup, '/sessions', 'POST', {
    projectId: project.id,
    harnessId: 'pi',
    text: 'Write a plan for the phone release',
  });
  for (let i = 1; i <= 21; i += 1) {
    await request(setup, `/sessions/${session.id}/turns`, 'POST', {
      text: `Release follow-up ${i}`,
      mode: 'queue',
    });
  }
  const sessionPath = `/sessions/${session.id}`;
  let transcript;
  for (let i = 0; i < 200; i += 1) {
    transcript = await request(setup, sessionPath);
    if (transcript.turns.length === 22 && !transcript.session.activeTurnId) break;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  assert.equal(transcript.turns.length, 22);
  assert.equal(transcript.session.activeTurnId, null);
  const latest = await request(setup, sessionPath + '?phone=1');
  assert.equal(latest.turns.length, 20);
  assert.ok(latest.turns.every((turn) => !turn.plan));
  assert.deepEqual(latest.earlierPlan, transcript.turns[0].plan);
  assert.ok(!('earlierPlan' in transcript));

  await setup.request.get(fake.url + '/__fake/json?state=loading');
  const mac = (
    await request(setup, '/providers', 'POST', {
      name: 'Mac',
      type: 'own',
      formats: [],
      address: fake.url + '/json',
      stats: { numbersAddress: fake.url + '/json/stats' },
    })
  ).provider;
  const pc = (
    await request(setup, '/providers', 'POST', {
      name: 'PC',
      type: 'own',
      formats: [],
      address: fake.url + '/ollama',
      stats: {},
    })
  ).provider;
  const row = (id, name, field, more = {}) => ({
    id,
    name,
    value: { field },
    extras: [],
    format: 'num',
    style: 'number',
    scale: {},
    ...more,
  });
  const macRows = [
    row('activity', 'Activity', 'state', {
      format: 'text',
      style: 'activity',
      activity: {
        states: [
          {
            text: 'loading',
            label: 'Loading',
            color: 'warning',
            icon: 'spin',
            progress: { field: 'progress', maxField: 'progress_total' },
            extras: [],
          },
        ],
      },
    }),
    row('gpu', 'GPU', 'gpu.busy_percent', { format: 'percent', style: 'bar', scale: { max: 100 } }),
    row('queue', 'Queue', 'queue', { hidden: true }),
    row('memory', 'GPU memory', 'gpu.memory_used', { format: 'gb' }),
  ];
  await request(setup, '/settings', 'PATCH', {
    modules: { enabled: { 'server-stats': true } },
    serverStats: {
      rows: {
        [mac.id]: macRows,
        [pc.id]: [row('loaded', 'Loaded', 'ps.models.0.name', { format: 'text' })],
      },
    },
  });
  const before = await request(setup, '/bootstrap');

  for (const model of ['iPhone SE', 'iPhone 15', 'iPhone 15 Pro Max']) {
    for (const landscape of [false, true]) {
      for (const colorScheme of ['light', 'dark']) {
        const profile = model + (landscape ? ' landscape' : '');
        const name = `${model.toLowerCase().replaceAll(' ', '-')}-${landscape ? 'landscape' : 'portrait'}-${colorScheme}`;
        const context = await browser.newContext({
          ...devices[profile],
          colorScheme,
          storageState: await setup.storageState(),
        });
        try {
          const page = await context.newPage();
          const errors = [];
          const mutations = [];
          page.on('pageerror', (error) => errors.push(error.message));
          page.on('request', (req) => {
            if (/\/(git|providers|layout|settings)\b/.test(req.url()) && req.method() !== 'GET')
              mutations.push(req.url());
          });
          await page.goto(base);
          await page.locator('.sink-phone-page').waitFor();
          assert.equal(
            await page.locator('.sink-phone-page').getAttribute('data-theme'),
            colorScheme,
          );
          await page
            .locator('.sink-phone-tree-session')
            .getByText('Write a plan for the phone release', { exact: true })
            .tap();
          await page.getByText('Fake answer to: Release follow-up 21').waitFor();
          const trigger = button(page, 'More views');
          const target = await trigger.boundingBox();
          assert.ok(target.width >= 44 && target.height >= 44);
          await trigger.tap();
          const menu = page.getByRole('menu', { name: 'More views' });
          assert.deepEqual(await menu.getByRole('menuitem').allTextContents(), [
            'Search',
            'Git status',
            'Server Stats',
            'Usage',
            'Plan',
          ]);
          await page.screenshot({ path: join(screenshots, name + '-menu.png'), scale: 'css' });
          await menu.getByRole('menuitem', { name: 'Git status' }).tap();
          let dialog = page.getByRole('dialog', { name: 'Git status' });
          await dialog.getByText('release-preview', { exact: true }).waitFor();
          await dialog.getByText(untracked, { exact: true }).waitFor();
          await dialog.getByText('src/navigation.ts', { exact: true }).waitFor();
          await dialog.getByText('README.md', { exact: true }).waitFor();
          await dialog.getByText('Add the phone navigation', { exact: true }).waitFor();
          await dialog.getByText('Write the release checklist', { exact: true }).waitFor();
          assert.equal(await dialog.getByRole('button').count(), 2);
          await assertFits(dialog);
          await page.screenshot({ path: join(screenshots, name + '-git.png'), scale: 'css' });
          await button(dialog, 'Back').tap();

          dialog = await openView(page, 'Server Stats');
          await dialog.locator('[data-sink-activity="loading"]').waitFor();
          await dialog.locator('[data-sink-activity-progress]').waitFor();
          assert.deepEqual(
            await dialog
              .locator('[data-sink-stats-row]')
              .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-sink-stats-row'))),
            macRows.filter((row) => !row.hidden).map((row) => row.id),
          );
          const picker = button(dialog, 'Choose server, Auto · Mac');
          await picker.waitFor();
          assert.equal(await picker.getAttribute('data-kind'), 'picker');
          const targetSize = await picker.evaluate((el) => {
            const rect = el.getBoundingClientRect();
            const x = rect.left + rect.width / 2;
            return {
              height: rect.height,
              top: el.contains(document.elementFromPoint(x, rect.top - 6)),
              bottom: el.contains(document.elementFromPoint(x, rect.bottom + 6)),
            };
          });
          assert.deepEqual(targetSize, { height: 30, top: true, bottom: true });
          const heading = dialog.getByRole('heading', { name: 'Server Stats' });
          assert.ok(
            await heading.evaluate(
              (el) => el.offsetHeight <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight)),
            ),
          );
          const pickerWidth = (await picker.boundingBox()).width;
          assert.equal(await dialog.getByText('Server', { exact: true }).count(), 0);
          assert.equal(await dialog.getByRole('button').count(), 2);
          const card = dialog.locator('.sink-phone-stats-card');
          const rowLayout = await card.locator('[data-sink-stats-row]').evaluateAll((rows) =>
            rows.map((row, i) => ({
              border: getComputedStyle(row).borderTopWidth,
              gap: i
                ? row.getBoundingClientRect().top - rows[i - 1].getBoundingClientRect().bottom
                : 20,
            })),
          );
          assert.ok(
            rowLayout.every(({ border, gap }) => border === '0px' && Math.abs(gap - 20) < 1),
          );
          await assertFits(dialog);
          await page.screenshot({ path: join(screenshots, name + '-stats.png'), scale: 'css' });
          await picker.tap();
          const serverList = dialog.getByRole('listbox', { name: 'Local model servers' });
          await serverList.waitFor();
          assert.equal(
            await serverList.getByRole('option', { name: /^Auto/ }).getAttribute('aria-selected'),
            'true',
          );
          await page.screenshot({
            path: join(screenshots, name + '-stats-picker.png'),
            scale: 'css',
          });
          await serverList.getByRole('option', { name: /^PC/ }).tap();
          await serverList.waitFor({ state: 'hidden' });
          await dialog.getByText('qwen3:8b', { exact: true }).waitFor();
          const selectedPicker = button(dialog, 'Choose server, PC');
          await selectedPicker.waitFor();
          assert.equal((await selectedPicker.boundingBox()).width, pickerWidth);
          assert.equal(await dialog.getByRole('button').count(), 2);
          await button(dialog, 'Back').tap();

          dialog = await openView(page, 'Plan');
          await dialog.getByText('2 of 4 done', { exact: true }).waitFor();
          assert.equal(await dialog.getByRole('listitem').count(), 4);
          assert.equal(await dialog.getByRole('img', { name: 'Done' }).count(), 2);
          assert.equal(await dialog.getByRole('img', { name: 'In progress' }).count(), 1);
          await assertFits(dialog);
          await page.screenshot({ path: join(screenshots, name + '-plan.png'), scale: 'css' });
          await button(dialog, 'Back').tap();
          assert.ok(await trigger.isVisible());
          assert.deepEqual(mutations, []);
          assert.deepEqual(errors, []);
          console.log(`Passed ${profile}, ${colorScheme}`);
        } finally {
          await context.close();
        }
      }
    }
  }
  const after = await request(setup, '/bootstrap');
  assert.deepEqual(after.layout, before.layout);
  assert.deepEqual(after.settings, before.settings);

  const live = await browser.newContext({
    ...devices['iPhone SE'],
    storageState: await setup.storageState(),
  });
  const page = await live.newPage();
  await page.goto(base);
  await page
    .locator('.sink-phone-tree-session')
    .getByText('Write a plan for the phone release', { exact: true })
    .tap();
  const plan = await openView(page, 'Plan');
  await plan.getByText('2 of 4 done', { exact: true }).waitFor();
  await request(setup, sessionPath + '/turns', 'POST', { text: 'Update the plan' });
  await plan.getByText('1 of 4 done', { exact: true }).waitFor();
  await plan.getByText('2 of 4 done', { exact: true }).waitFor();
  console.log('Passed live plan updates and desktop layout/settings isolation');
} finally {
  await browser.close();
  await fake.close();
}
