// Where icons sit, measured. Every setup of icons in the Sidebar and Right Bar is loaded, then measured in normal
// mode, in Edit Layout mode, after leaving and entering Edit Layout again, after Save, and after a reload.
//
// The rules (LAYOUT.md, "Panels as icons" and "Containers"):
//  1. An icon sits the same small margin from its section's top-left corner, in every section.
//  2. Edit Layout mode never moves an icon or changes a section's size in a Container. Only a section holding the
//     Edit Layout Panel may grow, to fit Add Panel, Save and Exit.
//  3. Separate sections side by side share the room evenly until resized by hand.
//  4. Stacked sections line their icons up on the same left edge.
//  5. Leaving Edit Layout, Save and reload bring back exactly the same picture.
//  6. Icons in one section: a row when the section is wider than tall, a column when taller, the same gap between.
//
// Run against an isolated fake Sink:  node web/test/icon-layout.mjs   (SINK_URL, PLAYWRIGHT_MODULE, CHROME_PATH)

import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const shared = await import(pathToFileURL(path.join(here, '../../shared/dist/index.js')).href);
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const {
  createDefaultLayoutState,
  dropPanelOnContainer,
  createSpacerId,
  findPanelLocation,
  updateContainerConfig,
  setSectionAlign,
} = shared;

const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const failures = [];
let checks = 0;
const check = (name, ok, what) => {
  checks += 1;
  if (!ok) {
    failures.push(`${name}: ${what}`);
    console.log(`FAIL ${name}: ${what}`);
  }
};

// ---- Setups ----
const sectionOf = (layout, id) => findPanelLocation(layout, id)?.sectionId;
const put = (layout, item, c, target) => dropPanelOnContainer(layout, item, c, target);
const share = (layout, c, weightOf) => ({
  ...layout,
  containers: {
    ...layout.containers,
    [c]: {
      ...layout.containers[c],
      sections: layout.containers[c].sections.map((x) => ({ ...x, shareWeight: weightOf(x) })),
    },
  },
});
function setups(c) {
  const start = () => {
    let layout = createDefaultLayoutState();
    layout = updateContainerConfig(layout, c, { enabled: true, visible: true });
    if (c !== 'sidebar') layout = put(layout, 'settings', c, { kind: 'insert-section', index: 0 });
    return layout;
  };
  const s = (layout) => sectionOf(layout, 'settings');
  return [
    ['Settings alone', () => start()],
    [
      'Edit Layout beside Settings (2 sections side by side)',
      () => {
        const l = start();
        return put(l, 'edit-layout', c, { kind: 'insert-section', sectionId: s(l), side: 'right' });
      },
    ],
    [
      '3 sections side by side',
      () => {
        let l = start();
        l = put(l, 'edit-layout', c, { kind: 'insert-section', sectionId: s(l), side: 'right' });
        return put(l, 'plan', c, {
          kind: 'insert-section',
          sectionId: sectionOf(l, 'edit-layout'),
          side: 'right',
        });
      },
    ],
    [
      'Edit Layout under Settings (stacked)',
      () => {
        const l = start();
        return put(l, 'edit-layout', c, {
          kind: 'insert-section',
          sectionId: s(l),
          side: 'bottom',
        });
      },
    ],
    [
      'Edit Layout above Settings (stacked)',
      () => {
        const l = start();
        return put(l, 'edit-layout', c, { kind: 'insert-section', sectionId: s(l), side: 'top' });
      },
    ],
    [
      '2 icons in one section',
      () => {
        const l = start();
        return put(l, 'edit-layout', c, { kind: 'section-tab', sectionId: s(l) });
      },
    ],
    [
      '3 icons in one section',
      () => {
        let l = start();
        l = put(l, 'edit-layout', c, { kind: 'section-tab', sectionId: s(l) });
        return put(l, 'plan', c, { kind: 'section-tab', sectionId: s(l) });
      },
    ],
    [
      '2 icons in one section, aligned center + middle',
      () => {
        const l = put(start(), 'edit-layout', c, { kind: 'section-tab', sectionId: s(start()) });
        return setSectionAlign(l, s(l), { x: 'center', y: 'center' });
      },
    ],
    [
      'Edit Layout under Settings, both aligned right + bottom',
      () => {
        let l = start();
        l = put(l, 'edit-layout', c, { kind: 'insert-section', sectionId: s(l), side: 'bottom' });
        l = setSectionAlign(l, s(l), { x: 'end', y: 'end' });
        return setSectionAlign(l, sectionOf(l, 'edit-layout'), { x: 'end', y: 'end' });
      },
    ],
    [
      '2 icons in one section beside a Spacer',
      () => {
        let l = start();
        l = put(l, 'edit-layout', c, { kind: 'section-tab', sectionId: s(l) });
        return put(l, createSpacerId(), c, {
          kind: 'insert-section',
          sectionId: s(l),
          side: 'right',
        });
      },
    ],
    // A narrow section beside a wide Spacer: its icons stand in a column (the owner's case, 2026-12-04).
    [
      '2 icons in a narrow section beside a wide Spacer (column)',
      () => {
        let l = start();
        l = put(l, 'edit-layout', c, { kind: 'section-tab', sectionId: s(l) });
        l = put(l, createSpacerId(), c, { kind: 'insert-section', sectionId: s(l), side: 'right' });
        return share(l, c, (x) => (x.items.some((i) => String(i).startsWith('spacer')) ? 4 : 1));
      },
    ],
    [
      '3 icons in a narrow section beside a wide Spacer (column)',
      () => {
        let l = start();
        l = put(l, 'edit-layout', c, { kind: 'section-tab', sectionId: s(l) });
        l = put(l, 'plan', c, { kind: 'section-tab', sectionId: s(l) });
        l = put(l, createSpacerId(), c, { kind: 'insert-section', sectionId: s(l), side: 'left' });
        return share(l, c, (x) => (x.items.some((i) => String(i).startsWith('spacer')) ? 5 : 1));
      },
    ],
    [
      '2 icons in one section with a Spacer under it',
      () => {
        let l = start();
        l = put(l, 'edit-layout', c, { kind: 'section-tab', sectionId: s(l) });
        return put(l, createSpacerId(), c, {
          kind: 'insert-section',
          sectionId: s(l),
          side: 'bottom',
        });
      },
    ],
    [
      'Settings beside a wide Spacer',
      () => {
        const l = put(start(), createSpacerId(), c, {
          kind: 'insert-section',
          sectionId: s(start()),
          side: 'right',
        });
        return share(l, c, (x) => (x.items.some((i) => String(i).startsWith('spacer')) ? 4 : 1));
      },
    ],
  ];
}

// ---- Browser ----
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage();
await page.setViewportSize({ width: 1440, height: 900 });
await page.goto(base);
const main = page.locator('[data-sink-main-area]');
const login = page.locator('#sink-login-username');
await login.or(main).first().waitFor({ timeout: 15000 });
if (await login.isVisible()) {
  await login.fill('admin');
  await page
    .locator('input[type=password]')
    .fill(process.env.SINK_PASSWORD ?? 'test-pass-secret-123');
  await page.locator('button[type=submit]').click();
}
await main.waitFor();
{
  const enabled = Object.fromEntries(
    Object.keys(shared.DEFAULT_MODULE_ENABLED).map((id) => [id, true]),
  );
  await page.request.patch(base + '/api/settings', { data: { modules: { enabled } } });
}
async function load(layout) {
  await page.goto('about:blank');
  await page.waitForTimeout(300);
  const { layout: current } = await (await page.request.get(base + '/api/bootstrap')).json();
  const response = await page.request.put(base + '/api/layout', {
    data: {
      layout: {
        ...layout,
        activeProjectId: current.activeProjectId,
        activeSessionId: current.activeSessionId,
      },
      baseRevision: current.revision,
      saveId: 'icons-' + Date.now(),
    },
  });
  if (!response.ok()) throw new Error('PUT /api/layout ' + response.status());
  if (process.env.DEBUG_ICONS)
    console.log(
      'PUT gave',
      JSON.stringify(
        (await response.json()).layout.containers.sidebar.sections.map((s) => s.items),
      ),
    );
  await page.goto(base);
  await main.waitFor();
  await page.waitForTimeout(500);
  if (process.env.DEBUG_ICONS)
    console.log(
      'server now',
      JSON.stringify(
        (
          await (await page.request.get(base + '/api/bootstrap')).json()
        ).layout.containers.sidebar.sections.map((s) => s.items),
      ),
    );
}
async function press(name) {
  const target = page.getByRole('button', { name, exact: true }).filter({ visible: true });
  if (!(await target.count())) {
    const icon = page.locator('[data-sink-panel-icon="edit-layout"]').filter({ visible: true });
    if (await icon.count()) {
      await icon.first().click();
      await page.waitForTimeout(200);
    }
  }
  await target.first().click({ timeout: 3000 });
  await page.waitForTimeout(500);
}

/** Every section of the Container, and every icon in it, relative to its section. */
async function measure(c) {
  return page.evaluate((c) => {
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return {
        x: Math.round(r.x),
        y: Math.round(r.y),
        w: Math.round(r.width),
        h: Math.round(r.height),
      };
    };
    const out = {};
    const host = document.querySelector(`[data-container-id="${c}"]`);
    if (host) {
      const cs = getComputedStyle(host);
      out.__inner = Math.round(
        host.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
      );
    }
    for (const section of document.querySelectorAll(
      `[data-container-id="${c}"] [data-section-id]`,
    )) {
      const s = box(section);
      const icons = [
        ...section.querySelectorAll('[data-sink-panel-icon], [data-sink-panel-inline]'),
      ]
        .filter((el) => el.getBoundingClientRect().width > 0)
        .map((el) => {
          const b = box(el.querySelector('button') ?? el);
          return {
            id: el.dataset.sinkPanelIcon ?? el.dataset.sinkPanelInline,
            inline: Boolean(el.dataset.sinkPanelInline),
            dx: b.x - s.x,
            dy: b.y - s.y,
            w: b.w,
            h: b.h,
          };
        });
      out[section.dataset.sectionId] = {
        ...s,
        group: section.dataset.iconGroup ?? null,
        spacer:
          Boolean(section.querySelector('[data-layout-spacer]')) ||
          (/Spacer/.test(section.textContent ?? '') && !icons.length),
        icons,
      };
    }
    return out;
  }, c);
}
const fmt = (s) => `${s.w}x${s.h} at ${s.x},${s.y}`;

let INSET = null;
for (const c of ['sidebar', 'rightBar']) {
  for (const [name, build] of setups(c)) {
    const combo = `${c}: ${name}`;
    let layout;
    try {
      layout = build();
    } catch (e) {
      check(combo, false, 'could not be built: ' + e.message);
      continue;
    }
    try {
      if (process.env.DEBUG_ICONS)
        console.log('built', JSON.stringify(layout.containers[c].sections.map((s) => s.items)));
      const sectionAligns = new Map(
        layout.containers[c].sections.filter((x) => x.align).map((x) => [x.id, x.align]),
      );
      await load(layout);
      const normal = await measure(c);
      if (process.env.DEBUG_ICONS) console.log(combo, JSON.stringify(normal));
      await press('Edit Layout');
      const editing = await measure(c);
      await press('Exit');
      const normal2 = await measure(c);
      await press('Edit Layout');
      const editing2 = await measure(c);
      await press('Save');
      const saved = await measure(c);
      await page.reload();
      await main.waitFor();
      await page.waitForTimeout(500);
      const reloaded = await measure(c);

      for (const [state, m] of [
        ['normal', normal],
        ['Edit Layout', editing],
      ]) {
        const sections = Object.entries(m).filter(([id]) => id !== '__inner');
        // Rule 1: the same margin from the top-left corner, everywhere.
        for (const [id, s] of sections) {
          const first = s.icons.find((i) => !i.inline);
          if (!first || s.icons.length === 0) continue;
          const lead = s.icons.reduce((a, b) => (b.dx + b.dy < a.dx + a.dy ? b : a));
          if (lead.inline) continue;
          if (INSET === null) INSET = lead.dx;
          const align = sectionAligns.get(id) ?? { x: 'start', y: 'start' };
          if (align.x === 'start' && align.y === 'start') {
            check(
              combo,
              Math.abs(lead.dx - INSET) <= 1 && Math.abs(lead.dy - INSET) <= 1,
              `${state}: the first icon in ${id} sits ${lead.dx},${lead.dy} from the corner, not ${INSET},${INSET}`,
            );
          } else {
            // Align: the icons as a group sit left/center/right and top/middle/bottom, the same margin from the edges.
            const left = Math.min(...s.icons.map((i) => i.dx));
            const right = s.w - Math.max(...s.icons.map((i) => i.dx + i.w));
            const top = Math.min(...s.icons.map((i) => i.dy));
            const bottom = s.h - Math.max(...s.icons.map((i) => i.dy + i.h));
            const ok = (edge, a, b) =>
              edge === 'start'
                ? Math.abs(a - INSET) <= 1
                : edge === 'end'
                  ? Math.abs(b - INSET) <= 1
                  : Math.abs(a - b) <= 1;
            check(
              combo,
              ok(align.x, left, right),
              `${state}: ${id} is aligned ${align.x} across, but its icons sit ${left}px from the left and ${right}px from the right`,
            );
            check(
              combo,
              ok(align.y, top, bottom),
              `${state}: ${id} is aligned ${align.y} up and down, but its icons sit ${top}px from the top and ${bottom}px from the bottom`,
            );
          }
          // Every icon shows in full inside its section: a narrow section wraps its icons and grows to fit them.
          for (const i of s.icons) {
            check(
              combo,
              i.dx >= 0 && i.dy >= 0 && i.dx + i.w <= s.w + 1 && i.dy + i.h <= s.h + 1,
              `${state}: the ${i.id} icon is cut off: it sits at ${i.dx},${i.dy} (${i.w}x${i.h}) in a ${s.w}x${s.h} section`,
            );
          }
          // Rule 6: icons in one section follow its shape, with one gap.
          if (s.icons.length > 1 && !s.icons.some((i) => i.inline)) {
            const want = s.w >= s.h ? 'row' : 'column';
            check(
              combo,
              s.group === want,
              `${state}: ${id} is ${s.w}x${s.h} but its icons sit in a ${s.group}, not a ${want}`,
            );
            const sorted = [...s.icons].sort((a, b) =>
              want === 'row' ? a.dx - b.dx || a.dy - b.dy : a.dy - b.dy || a.dx - b.dx,
            );
            const gaps = [];
            for (let i = 1; i < sorted.length; i++) {
              const p = sorted[i - 1];
              const q = sorted[i];
              if (want === 'row' && Math.abs(q.dy - p.dy) <= 1) gaps.push(q.dx - (p.dx + p.w));
              if (want === 'column' && Math.abs(q.dx - p.dx) <= 1) gaps.push(q.dy - (p.dy + p.h));
            }
            check(
              combo,
              gaps.every((g) => Math.abs(g - gaps[0]) <= 1),
              `${state}: uneven gaps between icons in ${id}: ${gaps.join(', ')}`,
            );
          }
        }
        // Rule 3: side by side, evenly shared. Rule 4: stacked, the same left edge.
        const rows = new Map();
        for (const [id, s] of sections) {
          const k = `${s.y}:${s.h}`;
          rows.set(k, [...(rows.get(k) ?? []), [id, s]]);
        }
        for (const group of rows.values()) {
          if (group.length < 2) continue;
          const panels = group.filter(([, s]) => s.icons.length > 0);
          if (panels.length < 2 || panels.length !== group.length) continue;
          const widths = panels.map(([, s]) => s.w);
          check(
            combo,
            Math.max(...widths) - Math.min(...widths) <= 2,
            `${state}: sections side by side don't share the room evenly: ${widths.join(' / ')}`,
          );
          // Together they fill the Container's width, like a section on its own does.
          const full = m.__inner;
          const span =
            Math.max(...panels.map(([, t]) => t.x + t.w)) - Math.min(...panels.map(([, t]) => t.x));
          check(
            combo,
            Math.abs(span - full) <= 2,
            `${state}: sections side by side span ${span}px, not the Container's ${full}px`,
          );
        }
        const lefts = sections
          .filter(([, s]) => s.icons.length && !s.icons[0].inline)
          .map(([, s]) => s.x + s.icons[0].dx);
        const xs = sections.map(([, s]) => s.x);
        const columnOf = new Map();
        sections.forEach(([id, s]) => columnOf.set(id, s.x));
        const stacked = sections.filter(
          ([, s]) => s.icons.length && sections.filter(([, t]) => t.x === s.x).length > 1,
        );
        if (stacked.length > 1) {
          const edges = stacked
            .filter(([, s]) => !s.icons[0].inline)
            .map(([, s]) => s.x + Math.min(...s.icons.map((i) => i.dx)));
          check(
            combo,
            edges.every((e) => Math.abs(e - edges[0]) <= 1),
            `${state}: stacked icons don't share a left edge: ${edges.join(', ')}`,
          );
        }
        void lefts;
        void xs;
        void columnOf;
      }
      // Rule 2: Edit Layout mode keeps every section and icon where it is. Only Edit Layout itself may swap its icon for its
      // three buttons, so that one icon is not compared.
      for (const [id, s] of Object.entries(normal).filter(([k]) => k !== '__inner')) {
        const e = editing[id];
        if (!e) {
          check(combo, false, `Edit Layout mode lost section ${id}`);
          continue;
        }
        {
          check(
            combo,
            s.w === e.w && s.h === e.h && s.x === e.x && s.y === e.y,
            `Edit Layout mode changed ${id}: ${fmt(s)} → ${fmt(e)}`,
          );
          const swapped = e.icons.some((k) => k.inline);
          for (const i of s.icons) {
            if (swapped && i.id === 'edit-layout') continue;
            const j = e.icons.find((k) => k.id === i.id);
            check(
              combo,
              j && j.dx === i.dx && j.dy === i.dy,
              `Edit Layout mode moved the ${i.id} icon: ${i.dx},${i.dy} → ${j?.dx},${j?.dy}`,
            );
          }
        }
      }
      // Rule 5: the same picture after leaving Edit Layout, entering again, Save and reload.
      const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
      const diff = (a, b) =>
        Object.keys({ ...a, ...b })
          .filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]))
          .slice(0, 2)
          .map(
            (k) =>
              `${k} ${a[k] ? fmt(a[k]) : '-'} → ${b[k] ? fmt(b[k]) : '-'}${a[k] && b[k] && same({ ...a[k], icons: 0 }, { ...b[k], icons: 0 }) ? ' (icons moved)' : ''}`,
          )
          .join('; ');
      check(
        combo,
        same(normal, normal2),
        `leaving Edit Layout changed the picture: ${diff(normal, normal2)}`,
      );
      check(
        combo,
        same(editing, editing2),
        `entering Edit Layout again changed the picture: ${diff(editing, editing2)}`,
      );
      check(combo, same(normal, saved), `Save changed the picture: ${diff(normal, saved)}`);
      check(combo, same(normal, reloaded), `reload changed the picture: ${diff(normal, reloaded)}`);
    } catch (e) {
      check(combo, false, 'the run broke: ' + String(e.message).split('\n')[0]);
      if (await page.locator('[data-edit-mode="true"]').count())
        await page.keyboard.press('Alt+Shift+E');
    }
  }
}
await page.request.post(base + '/api/layout/reset', { data: {} });
await browser.close();
console.log(`\nIcon layout: ${checks} checks, ${failures.length} failed (margin ${INSET}px)`);
process.exit(failures.length ? 1 : 0);
