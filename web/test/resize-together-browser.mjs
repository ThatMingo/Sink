// A box and what is in it change size in the same picture (owner, 2026-12-28): dragging the Sidebar's or the Right Bar's
// edge fast showed the Chat under the Right Bar, or a gap beside it, because Dockview followed one picture late.
// Drags both edges and changes the window's size in jumps, and looks at every picture drawn: the Tiles, the Sidebar's
// and the Right Bar's sections must fill their boxes in each of them.
// Run against a fresh fake Sink: SINK_URL=http://127.0.0.1:3091 node web/test/resize-together-browser.mjs
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const { dropPanelOnContainer, updateContainerConfig } = await import(
  pathToFileURL(path.join(here, '../../shared/dist/index.js')).href
);
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
let failed = 0;
const check = (name, ok, info = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`);
};
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
    : {},
);

try {
  const ctx = await browser.newContext({ viewport: { width: 1728, height: 1080 } });
  await ctx.request.post(base + '/api/auth/login', {
    data: { username: 'admin', password: process.env.SINK_PASSWORD ?? 'test-pass-secret-123' },
  });
  const projects = await (await ctx.request.get(base + '/api/projects')).json();
  const projectId = (projects.projects ?? projects).find((p) => p.name === 'demo-project')?.id;
  const made = await ctx.request.post(base + '/api/sessions', {
    data: { projectId, harnessId: 'claude', text: 'hello there' },
  });
  const saved = (await (await ctx.request.get(base + '/api/bootstrap')).json()).layout;
  let layout = saved;
  for (const id of ['agent-activity', 'server-stats']) {
    if (!JSON.stringify(layout.containers.rightBar).includes(id))
      layout = dropPanelOnContainer(layout, id, 'rightBar', { kind: 'insert-section', index: 0 });
  }
  layout = updateContainerConfig(layout, 'rightBar', { enabled: true, visible: true, size: 320 });
  layout = updateContainerConfig(layout, 'sidebar', { enabled: true, visible: true, size: 260 });
  const put = await ctx.request.put(base + '/api/layout', {
    data: {
      layout: {
        ...layout,
        activeProjectId: projectId,
        activeSessionId: (await made.json()).session.id,
      },
      baseRevision: saved.revision,
      saveId: 'resize-together',
    },
  });
  check('layout saved', put.ok(), String(put.status()));

  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(base);
  for (const place of ['[data-container-id=sidebar]', '[data-container-id=rightBar]'])
    await page.locator(`${place} .dv-groupview`).first().waitFor();
  await page.locator('.sink-workspace-center .dv-groupview:visible').first().waitFor();
  await page.waitForTimeout(1000);

  // A message sent from an animation frame arrives after that frame is drawn, so what it measures is what was on the
  // screen, unless the page changed again before it arrived: those are left out.
  await page.evaluate(() => {
    const places = {
      Sidebar: '[data-container-id=sidebar]',
      Tiles: '.sink-workspace-center',
      'Right Bar': '[data-container-id=rightBar]',
    };
    const boxes = () =>
      Object.values(places)
        .map((place) => {
          const box = document.querySelector(place).getBoundingClientRect();
          return `${Math.round(box.width)}x${Math.round(box.height)}`;
        })
        .join();
    window.pictures = [];
    let drawn = '';
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      if (boxes() !== drawn) return;
      const off = {};
      for (const [name, place] of Object.entries(places)) {
        const host = document.querySelector(`${place} .sink-dock-host`);
        const box = host.getBoundingClientRect();
        const ends = [...host.querySelectorAll('.dv-groupview')].map((group) => {
          const rect = group.getBoundingClientRect();
          return { right: rect.right, bottom: rect.bottom };
        });
        off[name] = Math.max(
          Math.abs(Math.max(...ends.map((end) => end.right)) - box.right),
          Math.abs(Math.max(...ends.map((end) => end.bottom)) - box.bottom),
        );
      }
      window.pictures.push({ boxes: drawn, off });
    };
    const frame = () => {
      drawn = boxes();
      channel.port2.postMessage(0);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  const seen = async (name, act, sizes) => {
    await page.evaluate(() => {
      window.pictures = [];
    });
    await act();
    await page.waitForTimeout(300);
    const pictures = await page.evaluate(() => window.pictures);
    const different = new Set(pictures.map((picture) => picture.boxes)).size;
    check(`${name}: the sizes were on the screen`, different >= sizes, `${different} sizes`);
    for (const place of ['Sidebar', 'Tiles', 'Right Bar']) {
      const late = pictures.filter((picture) => picture.off[place] > 1.5);
      const worst = Math.max(0, ...late.map((picture) => picture.off[place]));
      check(
        `${name}: ${place} filled in every picture`,
        !late.length,
        `${late.length} of ${pictures.length} late, by up to ${Math.round(worst)} px`,
      );
    }
  };

  for (const [id, name, toward] of [
    ['sidebar', 'Sidebar edge', 1],
    ['rightBar', 'Right Bar edge', -1],
  ]) {
    const edge = await page.locator(`[data-container-id=${id}] > [role=separator]`).boundingBox();
    const x = edge.x + edge.width / 2;
    await seen(
      name,
      async () => {
        await page.mouse.move(x, 500);
        await page.mouse.down();
        for (const step of [100, 200, 300, 200, 100, 0, 100, 200, 300, 200, 100, 0]) {
          await page.mouse.move(x + toward * step, 500);
          await page.waitForTimeout(50);
        }
        await page.mouse.up();
      },
      4,
    );
  }
  await seen(
    'Window',
    async () => {
      for (const [width, height] of [
        [1500, 900],
        [1728, 1080],
        [1600, 1000],
        [1728, 1080],
      ]) {
        await page.setViewportSize({ width, height });
        await page.waitForTimeout(100);
      }
    },
    3,
  );
  check('no errors on the page', !errors.length, errors.join(' | '));
} finally {
  await browser.close();
}
console.log(failed ? `${failed} FAILED` : 'All passed');
process.exit(failed ? 1 : 0);
