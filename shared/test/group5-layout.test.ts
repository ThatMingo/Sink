import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ACTIVE_PANEL_IDS,
  CONTAINER_CONSTRAINTS,
  PANEL_REGISTRY,
  canRevealPanel,
  clampFloatingRect,
  createDefaultLayoutState,
  dropPanelOnContainer,
  dropPanelOnTile,
  filterLayoutForModules,
  findLayoutProblem,
  findPanelLocation,
  listAllTiles,
  migrateLayoutState,
  normalizeLayoutState,
  panelHasPlace,
  panelOffNote,
  removePanelFromLayout,
  resetLayoutState,
  reorderSectionTabsByItem,
  revealPanel,
  showPanelInFloating,
  toggleTileVisible,
  updateContainerConfig,
  updateFloatingBounds,
  type LayoutState,
  type TileTreeNode,
} from '@sink/shared';

describe('Group 5: the layout never changes by itself', () => {
  it('every Panel shows in full in a Sidebar or Right Bar at its usual width', () => {
    // 10 of padding on each side (ContainerRegion.tsx). Server Stats needed 4 more than the Sidebar has.
    const room =
      Math.min(
        CONTAINER_CONSTRAINTS.sidebar.defaultSize,
        CONTAINER_CONSTRAINTS.rightBar.defaultSize,
      ) - 20;
    for (const id of ACTIVE_PANEL_IDS)
      assert.ok(
        PANEL_REGISTRY[id].minWidth <= room,
        `${id} needs ${PANEL_REGISTRY[id].minWidth}, has ${room}`,
      );
  });

  // Before 2026-12-27 nothing opened, and a message said to place the Panel first (owner's change).
  it('opens a Panel without a place at its side of the main area', () => {
    let layout = createDefaultLayoutState();
    for (const id of ['code-editor', 'preview', 'terminal', 'files'] as const) {
      layout = { ...removePanelFromLayout(layout, id), lastPlace: {} };
      assert.equal(findPanelLocation(layout, id), null);
      assert.equal(canRevealPanel(layout, id), true);
    }
    assert.equal(layout.mainTiles?.kind, 'tile', 'only the Chat is left');
    const order = (tiles: typeof layout.mainTiles) =>
      listAllTiles(tiles).flatMap((tile) => tile.section.items);
    const code = revealPanel(layout, 'code-editor');
    assert.deepEqual(order(code.mainTiles), ['code-editor', 'chat']);
    const both = revealPanel(code, 'preview');
    assert.deepEqual(order(both.mainTiles), ['code-editor', 'chat', 'preview']);
    const all = revealPanel(both, 'terminal');
    assert.deepEqual(order(all.mainTiles), ['code-editor', 'chat', 'preview', 'terminal']);
    assert.equal(all.mainTiles?.kind === 'split' && all.mainTiles.direction, 'column');
    assert.ok(listAllTiles(all.mainTiles).every((tile) => tile.visible));
    const files = revealPanel(all, 'files');
    assert.equal(findPanelLocation(files, 'files')?.host, 'floating');
    assert.deepEqual(files.mainTiles, all.mainTiles);
    // Opened once, it has a place: hidden and opened again, it's the same Tile.
    const tileId = findPanelLocation(all, 'preview');
    assert.ok(tileId?.host === 'tile');
    const again = revealPanel(toggleTileVisible(all, tileId.tileId, false), 'preview');
    assert.deepEqual(again.mainTiles, all.mainTiles);
  });

  it('gives the same Tile each time it runs, and no id twice', () => {
    const layout = {
      ...removePanelFromLayout(createDefaultLayoutState(), 'code-editor'),
      lastPlace: {},
    };
    assert.deepEqual(revealPanel(layout, 'code-editor'), revealPanel(layout, 'code-editor'));
    // The Tile that has the id already holds something else.
    let kept = dropPanelOnTile(createDefaultLayoutState(), 'steps', 'tile-code-editor', 'center');
    kept = { ...removePanelFromLayout(kept, 'code-editor'), lastPlace: {} };
    const opened = revealPanel(kept, 'code-editor');
    const ids = listAllTiles(opened.mainTiles).map((tile) => tile.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(ids.includes('tile-code-editor-2'));
  });

  it('opens in an empty main area', () => {
    const empty = { ...createDefaultLayoutState(), mainTiles: null, lastPlace: {} };
    const opened = revealPanel(empty, 'chat');
    assert.equal(opened.mainTiles?.kind, 'tile');
  });

  it('puts a Panel back in its last place', () => {
    let layout = createDefaultLayoutState();
    layout = dropPanelOnContainer(layout, 'approvals', 'sidebar', {
      kind: 'section-tab',
      sectionId: layout.containers.sidebar.sections[0].id,
    });
    layout = removePanelFromLayout(layout, 'approvals');
    assert.equal(findPanelLocation(layout, 'approvals'), null);
    assert.equal(canRevealPanel(layout, 'approvals'), true);
    const back = revealPanel(layout, 'approvals');
    const loc = findPanelLocation(back, 'approvals');
    assert.equal(loc?.host, 'container');
    assert.equal(loc?.sectionId, layout.containers.sidebar.sections[0].id);
    assert.equal(back.containers.sidebar.sections[0].activeItemId, 'approvals');
  });

  it('opens in the standard spot when the last place is gone', () => {
    let layout = createDefaultLayoutState();
    layout = showPanelInFloating(layout, 'steps', 'new', { width: 1200, height: 800 });
    layout = removePanelFromLayout(layout, 'steps');
    assert.deepEqual(
      layout.floatings,
      createDefaultLayoutState().floatings,
      'only the default Files Floating is left',
    );
    assert.equal(panelHasPlace(layout, 'steps'), false);
    assert.equal(canRevealPanel(layout, 'steps'), true);
    assert.equal(findPanelLocation(revealPanel(layout, 'steps'), 'steps')?.host, 'tile');
  });

  it('shows a hidden Container but never turns an Off one On', () => {
    const layout = createDefaultLayoutState();
    const hidden = updateContainerConfig(layout, 'sidebar', { visible: false });
    assert.equal(revealPanel(hidden, 'projects-sessions').containers.sidebar.visible, true);
    const off = updateContainerConfig(layout, 'sidebar', { enabled: false });
    assert.equal(canRevealPanel(off, 'projects-sessions'), false);
    assert.equal(revealPanel(off, 'projects-sessions'), off);
    assert.match(panelOffNote(off, 'projects-sessions'), /Sidebar, which is Off/);
  });

  it('the Top Bar is never hidden, only Off, also in a layout saved while it was', () => {
    const start = createDefaultLayoutState();
    const saved = structuredClone(start);
    Object.assign(saved.containers.topBar, { canHide: true, autoHide: true, visible: false });
    const { layout, wasCorrupt } = migrateLayoutState(JSON.parse(JSON.stringify(saved)));
    assert.equal(wasCorrupt, false);
    assert.deepEqual(layout.containers.topBar, start.containers.topBar);
    for (const patch of [{ visible: false }, { canHide: true }, { autoHide: true }]) {
      const { visible, canHide, autoHide } = updateContainerConfig(start, 'topBar', patch)
        .containers.topBar;
      assert.deepEqual([visible, canHide, autoHide], [true, false, false]);
    }
    const off = updateContainerConfig(start, 'topBar', { enabled: false });
    assert.equal(off.containers.topBar.visible, false);
    assert.equal(
      updateContainerConfig(off, 'topBar', { enabled: true }).containers.topBar.visible,
      true,
    );
  });

  it('Reset Layout keeps the settings', () => {
    let layout = createDefaultLayoutState();
    layout = updateContainerConfig(layout, 'rightBar', { enabled: true, autoHide: true });
    layout = updateContainerConfig(layout, 'sidebar', { canHide: false });
    layout = { ...layout, hideContainerToggleButtons: true, activeSessionId: 's1' };
    layout = showPanelInFloating(layout, 'steps', 'new', { width: 1200, height: 800 });
    const reset = resetLayoutState(layout);
    assert.deepEqual(
      reset.floatings,
      createDefaultLayoutState().floatings,
      'back to the default Floatings (Files, hidden)',
    );
    assert.equal(reset.containers.rightBar.enabled, true);
    assert.equal(reset.containers.rightBar.autoHide, true);
    assert.equal(reset.containers.sidebar.canHide, false);
    assert.equal(reset.hideContainerToggleButtons, true);
    assert.equal(reset.activeSessionId, 's1');
  });
});

describe('Group 5: a small window does not change the saved Floatings', () => {
  const withFloating = () =>
    updateFloatingBounds(
      showPanelInFloating(createDefaultLayoutState(), 'steps', 'new', {
        width: 1600,
        height: 1000,
      }),
      '',
      {},
    );

  it('fits a Floating for drawing only', () => {
    const f = { x: 1200, y: 700, width: 400, height: 500 };
    const drawn = clampFloatingRect(f, { width: 375, height: 667 });
    assert.ok(drawn.x + drawn.width <= 375 && drawn.y + drawn.height <= 667);
    assert.deepEqual(f, { x: 1200, y: 700, width: 400, height: 500 });
  });

  it('a move in a small window keeps the saved size', () => {
    const layout = withFloating();
    const before = layout.floatings[0];
    const moved = updateFloatingBounds(
      layout,
      before.id,
      { x: 20, y: 20 },
      { width: 300, height: 300 },
    );
    assert.equal(moved.floatings[0].width, before.width);
    assert.equal(moved.floatings[0].height, before.height);
  });
});

describe('Group 5: damaged layouts', () => {
  it('names what is missing instead of emptying the window', () => {
    const good = createDefaultLayoutState();
    assert.equal(findLayoutProblem(good), null);
    assert.equal(findLayoutProblem(JSON.parse(JSON.stringify(good))), null);
    for (const bad of [
      null,
      [],
      {},
      { ...good, version: 3 },
      { ...good, containers: {} },
      { ...good, containers: { ...good.containers, topBar: [] } },
      { ...good, floatings: {} },
      { ...good, floatings: [null] },
      { ...good, mainTiles: undefined },
      { ...good, mainTiles: { kind: 'other' } },
      { ...good, mainTiles: { kind: 'tile' } },
    ]) {
      assert.notEqual(findLayoutProblem(bad), null, JSON.stringify(bad));
    }
  });

  it('refuses Tiles nested without end', () => {
    let node: unknown = {
      kind: 'tile',
      id: 't',
      visible: true,
      section: { id: 's', items: ['chat'] },
    };
    for (let i = 0; i < 20000; i += 1) node = { kind: 'split', direction: 'row', children: [node] };
    const layout = { ...createDefaultLayoutState(), mainTiles: node as TileTreeNode };
    assert.match(findLayoutProblem(layout) ?? '', /nested too deep/);
    assert.doesNotThrow(() => normalizeLayoutState(layout as LayoutState));
  });

  it('gives two elements with one id different ids', () => {
    const tile = (panel: string) => ({
      kind: 'tile',
      id: 'same',
      visible: true,
      section: { id: 'sec', items: [panel], activeItemId: panel, weight: 1 },
    });
    const layout = normalizeLayoutState({
      ...createDefaultLayoutState(),
      mainTiles: {
        kind: 'split',
        id: 'x',
        direction: 'row',
        weights: [1, 1],
        children: [tile('chat'), tile('steps')],
      } as never,
    });
    const tiles = listAllTiles(layout.mainTiles);
    assert.equal(tiles.length, 2);
    assert.equal(new Set(tiles.map((t) => t.id)).size, 2);
    assert.equal(new Set(tiles.map((t) => t.section.id)).size, 2);
  });
});

describe('Live feedback: Spacer sizing and tab drops', () => {
  it('keeps a saved Spacer size through validation, reload, and a move', () => {
    const initial = createDefaultLayoutState();
    const spacer = initial.containers.topBar.sections.find(
      (section) => section.items[0] === 'spacer:top-default',
    )!;
    const resized = structuredClone(initial);
    resized.containers.topBar.sections.find((section) => section.id === spacer.id)!.spacerSize = 23;
    const shrunk = normalizeLayoutState(resized);
    assert.equal(shrunk.containers.topBar.sections[1].spacerSize, 23);
    assert.equal(filterLayoutForModules(shrunk).containers.topBar.sections[1].spacerSize, 23);
    const moved = dropPanelOnContainer(shrunk, spacer.items[0], 'sidebar', {
      kind: 'insert-section',
      index: 0,
    });
    assert.equal(moved.containers.sidebar.sections[0].spacerSize, 23);
    assert.equal(
      moved.containers.topBar.sections.some((section) => section.items.includes(spacer.items[0])),
      false,
    );
    assert.equal(findLayoutProblem(moved), null);
  });

  it('stores the reordered tabs by their IDs and keeps the selected tab', () => {
    const initial = createDefaultLayoutState();
    const section = initial.containers.sidebar.sections[0];
    const changed = reorderSectionTabsByItem(initial, section.id, 'projects-sessions', 'git');
    assert.deepEqual(changed.containers.sidebar.sections[0].items, [
      'file-explorer',
      'git',
      'projects-sessions',
    ]);
    assert.equal(changed.containers.sidebar.sections[0].activeItemId, 'projects-sessions');
  });
});
