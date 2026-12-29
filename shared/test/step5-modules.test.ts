import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_MODULE_ENABLED,
  canRevealPanel,
  createDefaultLayoutState,
  filterLayoutForModules,
  findPanelLocation,
  listAllTiles,
  reorderSectionTabsByItem,
  resizeLayoutSections,
  revealPanel,
  updateSplitWeightsByIds,
  type LayoutState,
} from '@sink/shared';

function layoutWithModules(): LayoutState {
  const base = createDefaultLayoutState();
  return {
    ...base,
    containers: {
      ...base.containers,
      sidebar: {
        ...base.containers.sidebar,
        sections: [
          {
            id: 'sec-sidebar-projects',
            items: ['projects-sessions', 'file-explorer', 'git'],
            activeItemId: 'file-explorer',
            weight: 1,
          },
          {
            id: 'sec-sidebar-settings',
            items: ['settings'],
            activeItemId: 'settings',
            weight: 0,
          },
        ],
      },
    },
    mainTiles: {
      kind: 'split',
      id: 'split-main',
      direction: 'row',
      weights: [0.4, 0.6],
      children: [
        {
          kind: 'tile',
          id: 'tile-editor',
          visible: true,
          section: {
            id: 'sec-editor',
            items: ['code-editor'],
            activeItemId: 'code-editor',
            weight: 1,
          },
        },
        {
          kind: 'tile',
          id: 'tile-chat',
          visible: true,
          section: {
            id: 'sec-chat',
            items: ['chat'],
            activeItemId: 'chat',
            weight: 1,
          },
        },
      ],
    },
    floatings: [
      {
        id: 'float-term',
        createdAt: 1,
        x: 100,
        y: 100,
        width: 500,
        height: 320,
        zIndex: 100,
        visible: true,
        direction: 'column',
        sections: [
          {
            id: 'sec-float-term',
            items: ['terminal'],
            activeItemId: 'terminal',
            weight: 1,
          },
        ],
      },
    ],
  };
}

describe('Step 5: Modules On/Off and the layout', () => {
  it('matches MODULES.md default On/Off states', () => {
    assert.deepEqual(DEFAULT_MODULE_ENABLED, {
      'code-editor': true,
      'file-explorer': true,
      git: true,
      terminal: true,
      preview: true,
      run: false,
      test: false,
      'running-processes': false,
      'server-stats': false,
      diagrams: true,
    });
  });

  it('hides Off-Module Panels when drawing while keeping their stored places', () => {
    const stored = layoutWithModules();
    const offDisplay = filterLayoutForModules(stored, {
      ...DEFAULT_MODULE_ENABLED,
      'file-explorer': false,
      'code-editor': false,
      terminal: false,
    });

    // Stored layout is completely untouched
    assert.deepEqual(stored.containers.sidebar.sections[0].items, [
      'projects-sessions',
      'file-explorer',
      'git',
    ]);
    assert.equal(listAllTiles(stored.mainTiles).length, 2);
    assert.equal(stored.floatings.length, 1);

    // Display layout omits Off-Module panels and switches active tab cleanly
    assert.deepEqual(offDisplay.containers.sidebar.sections[0].items, ['projects-sessions', 'git']);
    assert.equal(offDisplay.containers.sidebar.sections[0].activeItemId, 'projects-sessions');

    // Tile with only Off-Module Panel leaves display and hands back space
    assert.equal(offDisplay.mainTiles?.kind, 'tile');
    assert.equal(listAllTiles(offDisplay.mainTiles).length, 1);
    assert.equal(listAllTiles(offDisplay.mainTiles)[0].id, 'tile-chat');

    // Floating with only Off-Module Panel leaves display & View Panel
    assert.equal(offDisplay.floatings.length, 0);

    // Turning Modules back On restores every Panel to its exact place
    const backDisplay = filterLayoutForModules(stored, DEFAULT_MODULE_ENABLED);
    assert.deepEqual(backDisplay.containers.sidebar.sections[0].items, [
      'projects-sessions',
      'file-explorer',
      'git',
    ]);
    assert.equal(listAllTiles(backDisplay.mainTiles).length, 2);
    assert.equal(backDisplay.floatings.length, 1);
  });

  it('never reveals a Panel whose Module is Off', () => {
    const stored = layoutWithModules();
    assert.equal(
      canRevealPanel(stored, 'file-explorer', {
        ...DEFAULT_MODULE_ENABLED,
        'file-explorer': false,
      }),
      false,
    );
    assert.equal(
      revealPanel(stored, 'file-explorer', { ...DEFAULT_MODULE_ENABLED, 'file-explorer': false }),
      stored,
    );
    // Core panels stay revealable even when every Module is Off
    const allOff = Object.fromEntries(
      Object.keys(DEFAULT_MODULE_ENABLED).map((k) => [k, false]),
    ) as typeof DEFAULT_MODULE_ENABLED;
    assert.equal(canRevealPanel(stored, 'chat', allOff), true);
    assert.ok(findPanelLocation(filterLayoutForModules(stored, allOff), 'chat'));
  });

  it('preserves hidden Off-Module siblings when reordering tabs or resizing splits/sections', () => {
    const base = createDefaultLayoutState();
    const withTabs: LayoutState = {
      ...base,
      containers: {
        ...base.containers,
        sidebar: {
          ...base.containers.sidebar,
          sections: [
            {
              id: 'sec-1',
              items: ['projects-sessions', 'steps', 'approvals'],
              activeItemId: 'projects-sessions',
              weight: 1,
            },
            {
              id: 'sec-2',
              items: ['plan'],
              activeItemId: 'plan',
              weight: 1,
            },
            {
              id: 'sec-3',
              items: ['settings'],
              activeItemId: 'settings',
              weight: 0,
            },
          ],
        },
      },
      mainTiles: {
        kind: 'split',
        id: 'split-root',
        direction: 'row',
        weights: [0.3, 0.3, 0.4],
        children: [
          {
            kind: 'tile',
            id: 't1',
            visible: true,
            section: { id: 's1', items: ['chat'], activeItemId: 'chat', weight: 1 },
          },
          {
            kind: 'tile',
            id: 't2',
            visible: true,
            section: {
              id: 's2',
              items: ['changed-files'],
              activeItemId: 'changed-files',
              weight: 1,
            },
          },
          {
            kind: 'tile',
            id: 't3',
            visible: true,
            section: {
              id: 's3',
              items: ['agent-activity'],
              activeItemId: 'agent-activity',
              weight: 1,
            },
          },
        ],
      },
    };

    const reordered = reorderSectionTabsByItem(withTabs, 'sec-1', 'approvals', 'projects-sessions');
    assert.deepEqual(reordered.containers.sidebar.sections[0].items, [
      'approvals',
      'projects-sessions',
      'steps',
    ]);

    const resizedSec = resizeLayoutSections(
      withTabs,
      { kind: 'container', containerId: 'sidebar' },
      new Map([
        ['sec-1', { weight: 2 }],
        ['sec-2', { weight: 0.5 }],
      ]),
    );
    assert.deepEqual(
      resizedSec.containers.sidebar.sections.map((section) => section.id),
      ['sec-1', 'sec-2', 'sec-3'],
    );
    assert.equal(resizedSec.containers.sidebar.sections[0].weight, 2);
    assert.equal(resizedSec.containers.sidebar.sections[1].weight, 0.5);
    assert.equal(resizedSec.containers.sidebar.sections[2].weight, 0);

    const resizedSplit = updateSplitWeightsByIds(withTabs, 'split-root', { t1: 0.5, t3: 0.2 });
    assert.equal(resizedSplit.mainTiles?.kind, 'split');
    if (resizedSplit.mainTiles?.kind === 'split') {
      assert.ok(resizedSplit.mainTiles.weights[0] > resizedSplit.mainTiles.weights[2]);
      assert.ok(resizedSplit.mainTiles.weights[1] > 0);
    }
  });
});
