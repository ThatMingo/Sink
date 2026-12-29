import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  PANEL_REGISTRY,
  canRevealPanel,
  closeFloating,
  computeLayoutInvariants,
  createDefaultLayoutState,
  dropPanelOnContainer,
  dropPanelOnFloating,
  dropPanelOnMainEdge,
  dropPanelOnTile,
  dropTileOnTarget,
  filterLayoutForModules,
  clampFloatingRect,
  findLayoutProblem,
  findPanelLocation,
  getFloatingDisplayLabel,
  getSplitDisplayWeights,
  getSectionTree,
  getTileDisplayLabel,
  reclaimSplitWeights,
  resizeLayoutSections,
  updateFloatingBounds,
  updateSplitWeightsByIds,
  findTileById,
  isPanelPlaced,
  listAllTiles,
  migrateLayoutState,
  normalizeLayoutState,
  removePanelFromLayout,
  removeTileFromLayout,
  reorderSectionTabsByItem,
  resetLayoutState,
  revealPanel,
  setActiveSectionTab,
  setHideContainerToggleButtons,
  showPanelInFloating,
  toggleFloatingVisible,
  toggleTileVisible,
  updateContainerConfig,
} from '@sink/shared';
import * as sizing from '../src/lib/layout-sizing.js';

// Rules about Floatings start from the default layout without its hidden Files Floating (web only,
// SINK-WEB.md "Files Panel"); the default-layout rule below checks that Floating itself.
const defaults = () => ({ ...createDefaultLayoutState(), floatings: [] });
const chat = 'tile-chat';
const projects = 'sec-sidebar-projects';
const viewport = { width: 1440, height: 900 };
const layoutDoc = readFileSync(
  new URL('../../docs/NEW DOCS/LAYOUT.md', import.meta.url),
  'utf8',
).split('\n');
const featuresDoc = readFileSync(
  new URL('../../docs/NEW DOCS/FEATURES.md', import.meta.url),
  'utf8',
).split('\n');

function rule(lines: number[], verify: () => void) {
  test(lines.map((line) => layoutDoc[line - 1].replace(/^\s*-\s*/, '')).join(' / '), verify);
}

function skip(doc: string[], lines: number[], reason: string) {
  for (const line of lines) {
    test(doc[line - 1].replace(/^\s*-\s*/, ''), { skip: reason }, () => {});
  }
}

skip(
  layoutDoc,
  [16, 202],
  'Owner’s web scope skips captured pictures. Drag geometry remains a separate browser check.',
);
skip(featuresDoc, [79, 81], 'Owner’s web scope skips frozen pictures while dragging or resizing.');
skip(layoutDoc, [46], 'SINK-WEB.md §7 replaces Phone Remote with the phone layout.');
skip(
  layoutDoc,
  [
    100, 101, 102, 103, 105, 109, 131, 132, 134, 165, 166, 167, 168, 170, 171, 172, 173, 174, 175,
    176, 177, 178, 179, 180, 181, 182, 183, 184, 185, 186, 187, 188, 189, 226, 231,
  ],
  'SINK-WEB.md §7 replaces native window, display, menu, Dock and Quit behavior.',
);
skip(
  featuresDoc,
  [61, 65, 108, 110, 111, 112, 113, 114, 115, 116, 117, 118, 124],
  'SINK-WEB.md §7 replaces native window, menu, Dock and Quit behavior.',
);

rule([85, 86, 87, 88, 126], () => {
  const layout = defaults();
  const { sidebar, topBar, rightBar, bottomBar } = layout.containers;
  assert.deepEqual(
    sidebar.sections.map((s) => s.items),
    [['projects-sessions', 'file-explorer', 'git'], ['settings']],
  );
  assert.deepEqual(
    topBar.sections.map((s) => s.items),
    [['breadcrumb'], ['spacer:top-default'], ['transfers'], ['view'], ['edit-layout']],
  );
  assert.deepEqual(
    [sidebar.enabled, topBar.enabled, rightBar.enabled, bottomBar.enabled],
    [true, true, false, false],
  );
  assert.deepEqual(
    listAllTiles(layout.mainTiles).map((tile) => [tile.section.activeItemId, tile.visible]),
    [
      ['code-editor', false],
      ['chat', true],
      ['terminal', false],
      ['preview', false],
    ],
  );
  const row = layout.mainTiles!;
  assert.equal(row.kind, 'split');
  assert.equal(row.direction, 'row');
  assert.equal(row.children[0].id, 'tile-code-editor');
  assert.equal(row.children[2].id, 'tile-preview');
  const center = row.children[1];
  assert.equal(center.kind, 'split');
  assert.equal(center.direction, 'column');
  assert.deepEqual(
    center.children.map((tile) => tile.id),
    ['tile-chat', 'tile-terminal'],
  );
  assert.equal(isPanelPlaced(layout, 'steps'), false);
  // Web only: Files waits in its own hidden Floating, opened from its View entry.
  const withFiles = createDefaultLayoutState();
  assert.deepEqual(
    withFiles.floatings.map((f) => [f.visible, f.sections.map((sec) => sec.items)]),
    [[false, [['files']]]],
  );
});

rule([94, 95, 96, 206], () => {
  for (const direction of ['left', 'right', 'top', 'bottom'] as const) {
    const initial = defaults();
    initial.mainTiles = findTileById(initial.mainTiles, chat);
    const layout = dropPanelOnTile(initial, 'steps', chat, direction);
    assert.equal(layout.mainTiles?.kind, 'split');
    if (layout.mainTiles?.kind !== 'split') continue;
    assert.equal(
      layout.mainTiles.direction,
      direction === 'left' || direction === 'right' ? 'row' : 'column',
    );
    assert.deepEqual(layout.mainTiles.weights, [0.5, 0.5]);
    const leading = direction === 'left' || direction === 'top';
    assert.equal(layout.mainTiles.children[leading ? 1 : 0].id, chat);
  }
  let layout = defaults();
  for (const [panel, edge] of [
    ['steps', 'left'],
    ['plan', 'bottom'],
    ['usage', 'right'],
  ] as const) {
    layout = dropPanelOnTile(layout, panel, chat, edge);
  }
  assert.equal(listAllTiles(layout.mainTiles).length, 7);
});

rule([205, 214, 222, 223], () => {
  let layout = dropPanelOnTile(defaults(), 'steps', chat, 'center');
  const section = findTileById(layout.mainTiles, chat)!.section;
  assert.deepEqual(section.items, ['chat', 'steps']);
  layout = setActiveSectionTab(layout, section.id, 'chat');
  assert.equal(findTileById(layout.mainTiles, chat)?.section.activeItemId, 'chat');
  layout = reorderSectionTabsByItem(layout, section.id, 'chat', 'steps');
  assert.deepEqual(findTileById(layout.mainTiles, chat)?.section.items, ['steps', 'chat']);
  assert.equal(findTileById(layout.mainTiles, chat)?.section.activeItemId, 'chat');
});

rule([97, 98, 107, 111, 113, 114], () => {
  const original = defaults();
  const shown = toggleTileVisible(original, 'tile-code-editor');
  assert.equal(findTileById(shown.mainTiles, 'tile-code-editor')?.visible, true);
  assert.deepEqual(toggleTileVisible(shown, 'tile-code-editor').mainTiles, original.mainTiles);
  const closed = removePanelFromLayout(shown, 'code-editor');
  assert.equal(findTileById(closed.mainTiles, 'tile-code-editor'), null);
  const removed = removeTileFromLayout(shown, 'tile-code-editor');
  assert.equal(isPanelPlaced(removed, 'code-editor'), false);
  assert.equal(
    sizing.tileMinimum(removed.mainTiles!, 'row', false),
    sizing.tileMinimum(original.mainTiles!, 'row', false),
  );
});

rule([112, 213], () => {
  let layout = dropPanelOnTile(defaults(), 'steps', chat, 'center');
  layout = dropTileOnTarget(layout, chat, { kind: 'main-edge', edge: 'top' });
  assert.equal(layout.mainTiles?.kind, 'split');
  if (layout.mainTiles?.kind !== 'split') return;
  assert.equal(layout.mainTiles.direction, 'column');
  assert.equal(layout.mainTiles.children[0].id, chat);
  assert.deepEqual(findTileById(layout.mainTiles, chat)?.section.items, ['chat', 'steps']);
  const edge = dropPanelOnMainEdge(layout, 'plan', 'left');
  assert.equal(edge.mainTiles?.kind, 'split');
  if (edge.mainTiles?.kind !== 'split') return;
  assert.equal(edge.mainTiles.direction, 'row');
  assert.equal(edge.mainTiles.children[1].id, layout.mainTiles.id);
});

rule([64, 121, 122, 211], () => {
  const initial = defaults();
  const spacer = 'spacer:spec';
  assert.equal(dropPanelOnTile(initial, spacer, chat, 'center'), initial);
  assert.equal(
    dropPanelOnContainer(initial, 'steps', 'topBar', {
      kind: 'section-tab',
      sectionId: 'sec-top-spacer',
    }),
    initial,
  );
  const newSpacer = dropPanelOnContainer(initial, spacer, 'topBar', {
    kind: 'insert-section',
    index: 0,
  });
  assert.equal(
    newSpacer.containers.topBar.sections.filter((section) => section.items[0].startsWith('spacer:'))
      .length,
    2,
  );
  assert.equal(
    removePanelFromLayout(newSpacer, spacer).containers.topBar.sections.some((section) =>
      section.items.includes(spacer),
    ),
    false,
  );
});

rule([120, 209, 210, 238], () => {
  const initial = defaults();
  const right = { kind: 'insert-section', sectionId: projects, side: 'right' } as const;
  const layout = dropPanelOnContainer(initial, 'steps', 'sidebar', right);
  const topology = layout.containers.sidebar.sectionTree;
  assert.ok(topology && typeof topology !== 'string');
  assert.equal(topology.direction, 'column');
  assert.ok(typeof topology.children[0] !== 'string');
  assert.equal(topology.children[0].direction, 'row');
  const tabs = dropPanelOnContainer(layout, 'plan', 'sidebar', {
    kind: 'section-tab',
    sectionId: projects,
  });
  assert.equal(
    tabs.containers.sidebar.sections.find((s) => s.id === projects)?.items.at(-1),
    'plan',
  );
  const floatingLayout = showPanelInFloating(initial, 'steps', 'new', viewport);
  const floating = floatingLayout.floatings[0];
  const target = {
    kind: 'insert-section',
    sectionId: floating.sections[0].id,
    side: 'right',
  } as const;
  const split = dropPanelOnFloating(floatingLayout, 'plan', floating.id, target);
  const floatingTree = split.floatings[0].sectionTree;
  assert.ok(floatingTree && typeof floatingTree !== 'string');
  assert.equal(floatingTree.direction, 'row');
});

rule([127, 128, 130, 133], () => {
  let layout = defaults();
  layout = updateContainerConfig(layout, 'sidebar', { canHide: false, autoHide: true });
  assert.equal(layout.containers.sidebar.autoHide, false);
  layout = updateContainerConfig(layout, 'sidebar', { visible: false, size: 133 });
  assert.equal(layout.containers.sidebar.visible, true);
  layout = updateContainerConfig(layout, 'sidebar', { enabled: false });
  assert.equal(layout.containers.sidebar.visible, false);
  assert.equal(findPanelLocation(layout, 'projects-sessions')?.sectionId, projects);
  layout = updateContainerConfig(layout, 'sidebar', { enabled: true });
  assert.equal(layout.containers.sidebar.visible, true);
  assert.equal(layout.containers.sidebar.size, 133);
  assert.equal(setHideContainerToggleButtons(layout, true).hideContainerToggleButtons, true);
});

rule([11, 13, 108, 136, 147, 245], () => {
  const panel = PANEL_REGISTRY['projects-sessions'];
  assert.ok(panel.minWidth <= 160, 'Project–Sessions still works in a small Sidebar');
  const collapse = sizing.shouldCollapsePanel;
  const minimum = { width: 145, height: 112 };
  assert.equal(collapse({ width: 150, height: 111 }, minimum, false), true);
  assert.equal(collapse({ width: 144, height: 180 }, minimum, false), true);
  assert.equal(collapse({ width: 145, height: 112 }, minimum, false), false);
  assert.equal(collapse({ width: 145, height: 112 }, minimum, true), true);
  assert.equal(collapse({ width: 170, height: 137 }, minimum, true), false);
});

rule([24, 26, 218, 219, 221], () => {
  const initial = defaults();
  assert.equal(
    isPanelPlaced(initial, 'preview'),
    true,
    'Hidden Tiles retain their Panel placements',
  );
  assert.equal(isPanelPlaced(initial, 'plan'), false);
  // Opening something in a Panel without a place gives it a Tile at the side of the main area; nothing else moves.
  assert.equal(canRevealPanel(initial, 'plan'), true);
  const opened = revealPanel(initial, 'plan').mainTiles;
  assert.equal(opened?.kind, 'split');
  if (opened?.kind !== 'split') return;
  assert.deepEqual(opened.children[0], initial.mainTiles);
  assert.equal(opened.children[1].id, 'tile-plan');
  assert.equal(
    findTileById(revealPanel(initial, 'preview').mainTiles, 'tile-preview')?.visible,
    true,
  );
  const added = dropPanelOnContainer(initial, 'plan', 'sidebar', {
    kind: 'section-tab',
    sectionId: projects,
  });
  const removed = removePanelFromLayout(added, 'plan');
  assert.equal(isPanelPlaced(removed, 'plan'), false);
  assert.equal(findPanelLocation(revealPanel(removed, 'plan'), 'plan')?.sectionId, projects);
});

rule([68, 69, 70, 73, 74, 75, 77, 78, 79, 269, 270], () => {
  let layout = defaults();
  for (const panel of ['composer', 'steps', 'changed-files', 'approvals'] as const) {
    layout = dropPanelOnContainer(layout, panel, 'sidebar', {
      kind: 'section-tab',
      sectionId: projects,
    });
  }
  const collapsed = new Set(['approvals'] as const);
  const icons = computeLayoutInvariants(layout, null, collapsed);
  assert.equal(icons.hideInlineComposerInChat, true);
  assert.equal(icons.collapseStepsInChat, true);
  assert.equal(icons.hideFilesChangedInChat, true);
  assert.equal(icons.hideInlineApprovalsInChat, false);
  assert.equal(
    computeLayoutInvariants(layout, 'approvals', collapsed).hideInlineApprovalsInChat,
    true,
  );
  const hidden = computeLayoutInvariants(
    updateContainerConfig(layout, 'sidebar', { visible: false }),
    null,
    new Set(),
  );
  assert.equal(hidden.hideInlineComposerInChat, false);
  assert.equal(hidden.collapseStepsInChat, false);
  assert.equal(hidden.hideFilesChangedInChat, false);
});

rule([237, 246, 247, 248, 249, 250], () => {
  const layout = showPanelInFloating(defaults(), 'plan', 'new', viewport);
  const floating = layout.floatings[0];
  const two = showPanelInFloating(layout, 'steps', floating.id, viewport);
  assert.equal(two.floatings.length, 1);
  assert.equal(toggleFloatingVisible(two, floating.id).floatings[0].visible, false);
  const closed = closeFloating(two, floating.id);
  assert.equal(isPanelPlaced(closed, 'plan'), false);
  const moved = dropPanelOnTile(layout, 'plan', chat, 'center');
  assert.equal(moved.floatings.length, 0);
  assert.equal(findPanelLocation(moved, 'plan')?.host, 'tile');
});

rule([261, 262, 263, 265], () => {
  let layout = dropPanelOnTile(defaults(), 'terminal', chat, 'right');
  const tile = findPanelLocation(layout, 'terminal');
  const projected = filterLayoutForModules(layout, { terminal: false });
  assert.equal(findPanelLocation(projected, 'terminal'), null);
  assert.deepEqual(
    findPanelLocation(filterLayoutForModules(layout, { terminal: true }), 'terminal'),
    tile,
  );
  layout = resetLayoutState(layout);
  assert.equal(
    isPanelPlaced(filterLayoutForModules(layout, { terminal: false }), 'terminal'),
    false,
  );
  assert.equal(
    findPanelLocation(filterLayoutForModules(layout, { terminal: true }), 'terminal')?.sectionId,
    'sec-tile-terminal',
  );
});

rule([254, 255, 256], () => {
  const initial = defaults();
  const layout = updateContainerConfig(
    dropPanelOnTile(initial, 'plan', chat, 'center'),
    'rightBar',
    { enabled: true },
  );
  assert.deepEqual(
    migrateLayoutState(JSON.parse(JSON.stringify(layout))).layout,
    normalizeLayoutState(layout),
  );
  assert.equal(migrateLayoutState(null).wasCorrupt, true);
  const reset = resetLayoutState(layout);
  assert.equal(reset.containers.rightBar.enabled, true);
  assert.equal(isPanelPlaced(reset, 'plan'), false);
});

rule([99, 104, 106, 107, 118, 119, 123, 124], () => {
  const initial = defaults();
  const shown = (id: keyof typeof initial.containers) =>
    initial.containers[id].enabled && initial.containers[id].visible;
  const full = sizing.fitWorkspace(initial, viewport, shown, { host: 'sidebar' });
  assert.equal(full.fits, true);
  assert.equal(full.sizes.sidebar, initial.containers.sidebar.size);
  assert.equal(full.sizes.topBar, initial.containers.topBar.size);
  assert.equal(full.sizes.rightBar, 0);
  assert.deepEqual(reclaimSplitWeights([0.2, 0.3, 0.5], [0, 2]), [0.5, 0.5]);
  assert.deepEqual(reclaimSplitWeights([0.2, 0.3, 0.5], [1, 2]), [0.5, 0.5]);
  const small = sizing.fitWorkspace(initial, { width: 260, height: 180 }, shown, {
    host: 'sidebar',
  });
  assert.equal(small.fits, true);
  // The Top Bar is above the Sidebar, so the Sidebar shares its width with the main area alone.
  assert.ok(Math.abs(small.sizes.sidebar - 215) < 0.01);
  const clipped = sizing.fitWorkspace(initial, { width: 100, height: 70 }, shown, {
    host: 'sidebar',
  });
  assert.equal(clipped.fits, false);
  assert.ok(clipped.width > 100 && clipped.height > 70);
  // As wide as the Top Bar needs. Without it, the Sidebar goes down to one icon.
  assert.equal(clipped.sizes.sidebar, clipped.width - 45);
  const bare = updateContainerConfig(initial, 'topBar', { enabled: false });
  const least = sizing.fitWorkspace(
    bare,
    { width: 100, height: 70 },
    (id) => bare.containers[id].enabled && bare.containers[id].visible,
    { host: 'sidebar' },
  );
  assert.equal(least.fits, false);
  assert.equal(least.sizes.sidebar, 57);
  const old = structuredClone(initial);
  old.containers.topBar.sections[0].weight = 1.07;
  assert.equal(normalizeLayoutState(old).containers.topBar.sections[0].weight, 0);
  const resized = resizeLayoutSections(
    initial,
    { kind: 'container', containerId: 'sidebar' },
    new Map([
      [projects, { weight: 0.8 }],
      ['sec-sidebar-settings', { weight: 0, fixedSize: 64 }],
    ]),
  );
  assert.equal(resized.containers.sidebar.sections[1].weight, 0);
  assert.equal(resized.containers.sidebar.sections[1].fixedSize, 64);
});

rule([47, 48, 49], () => {
  let layout = showPanelInFloating(defaults(), 'plan', 'new', viewport);
  const float = layout.floatings[0];
  layout = dropPanelOnFloating(layout, 'steps', float.id, {
    kind: 'section-tab',
    sectionId: float.sections[0].id,
  });
  assert.equal(layout.floatings[0].sections[0].activeItemId, 'steps');
  assert.deepEqual(getFloatingDisplayLabel(layout.floatings[0]), {
    primaryPanelId: 'plan',
    label: 'Plan +1',
    panelIds: ['plan', 'steps'],
  });
  const tileLayout = dropPanelOnTile(defaults(), 'plan', chat, 'center');
  const tile = findTileById(tileLayout.mainTiles, chat)!;
  assert.equal(tile.section.activeItemId, 'plan');
  assert.deepEqual(getTileDisplayLabel(tile), {
    primaryPanelId: 'chat',
    label: 'Chat +1',
    panelIds: ['chat', 'plan'],
  });
});

rule([210, 214, 238, 254, 255, 263], () => {
  let layout = dropPanelOnContainer(defaults(), 'terminal', 'sidebar', {
    kind: 'insert-section',
    sectionId: projects,
    side: 'right',
  });
  assert.equal(findLayoutProblem(layout), null);
  const persisted = migrateLayoutState(JSON.stringify(layout));
  assert.deepEqual(
    persisted.layout.containers.sidebar.sectionTree,
    layout.containers.sidebar.sectionTree,
  );
  const projection = filterLayoutForModules(persisted.layout, { terminal: false });
  assert.equal(findPanelLocation(projection, 'terminal'), null);
  assert.deepEqual(getSectionTree(projection.containers.sidebar), {
    direction: 'column',
    children: [projects, 'sec-sidebar-settings'],
  });
  assert.deepEqual(
    getSectionTree(filterLayoutForModules(persisted.layout, { terminal: true }).containers.sidebar),
    getSectionTree(layout.containers.sidebar),
  );
  layout = removePanelFromLayout(layout, 'terminal');
  assert.equal(findLayoutProblem(layout), null);
  const damaged = structuredClone(persisted.layout);
  damaged.containers.sidebar.sectionTree = { direction: 'row', children: [projects, projects] };
  assert.match(findLayoutProblem(damaged) ?? '', /sections are damaged/);
});

rule([239, 244, 245], () => {
  const layout = showPanelInFloating(defaults(), 'plan', 'new', viewport);
  const floating = layout.floatings[0];
  const saved = { x: 470, y: 430, width: 310, height: 260 };
  const moved = updateFloatingBounds(layout, floating.id, saved, viewport);
  assert.deepEqual(clampFloatingRect(moved.floatings[0], viewport), saved);
  const resizedWindow = clampFloatingRect(moved.floatings[0], { width: 520, height: 380 });
  assert.ok(resizedWindow.x + resizedWindow.width <= 520);
  assert.ok(resizedWindow.y + resizedWindow.height <= 380);
  assert.deepEqual(clampFloatingRect(moved.floatings[0], viewport), saved);
});

rule([98, 99, 107, 197, 254], () => {
  let layout = toggleTileVisible(defaults(), 'tile-code-editor');
  const split = layout.mainTiles!;
  assert.equal(split.kind, 'split');
  const [editor, center] = split.children;
  const initialWeights = [...split.weights];
  layout = updateSplitWeightsByIds(layout, split.id, { [editor.id]: 944, [center.id]: 56 }, [
    editor.id,
    center.id,
  ]);
  const restored = migrateLayoutState(JSON.stringify(layout)).layout.mainTiles!;
  assert.equal(restored.kind, 'split');
  assert.deepEqual(restored.weights, initialWeights);
  assert.deepEqual(getSplitDisplayWeights(restored, [0, 1, 2]), initialWeights);
  assert.deepEqual(getSplitDisplayWeights(restored, [0, 1]), [0.944, 0.056]);

  const changed = dropPanelOnTile(layout, 'steps', editor.id, 'bottom').mainTiles!;
  assert.equal(changed.kind, 'split');
  assert.deepEqual(getSplitDisplayWeights(changed, [0, 1]), [0.944, 0.056]);
  const damaged = structuredClone(restored);
  damaged.visibleWeights = { [editor.id]: -1, [center.id]: 1, 'missing-tile': 4 };
  layout.mainTiles = damaged;
  assert.equal(normalizeLayoutState(layout).mainTiles?.kind, 'split');
  const repaired = normalizeLayoutState(layout).mainTiles!;
  assert.equal(repaired.kind, 'split');
  assert.deepEqual(
    getSplitDisplayWeights(repaired, [0, 1]),
    reclaimSplitWeights(initialWeights, [0, 1]),
  );
});

rule([13, 47, 147, 254], () => {
  const host = { kind: 'container', containerId: 'topBar' } as const;
  const viewId = 'sec-top-view';
  const initial = defaults();
  const compact = resizeLayoutSections(
    initial,
    host,
    new Map([[viewId, { weight: 0, fixedSize: 130, compactView: true }]]),
  );
  const loaded = migrateLayoutState(JSON.stringify(compact)).layout;
  assert.equal(
    loaded.containers.topBar.sections.find((section) => section.id === viewId)?.compactView,
    true,
  );
  const expanded = resizeLayoutSections(
    loaded,
    host,
    new Map([[viewId, { weight: 0, fixedSize: 350, compactView: false }]]),
  );
  assert.equal(
    expanded.containers.topBar.sections.find((section) => section.id === viewId)?.compactView,
    undefined,
  );
  const earlier = resizeLayoutSections(
    initial,
    host,
    new Map([[viewId, { weight: 0, fixedSize: 130 }]]),
  );
  assert.equal(
    migrateLayoutState(JSON.stringify(earlier)).layout.containers.topBar.sections.find(
      (section) => section.id === viewId,
    )?.compactView,
    undefined,
  );
});
