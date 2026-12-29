import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createDefaultLayoutState,
  findTileById,
  listAllTiles,
  toggleTileVisible,
} from '@sink/shared';
import { shouldCollapsePanel, tileMinimum } from '../src/lib/layout-sizing.js';

test('a panel collapses below its own minimum width and recovers after 24 pixels', () => {
  assert.equal(shouldCollapsePanel(340, 340, false), false);
  assert.equal(shouldCollapsePanel(339, 340, false), true);
  assert.equal(shouldCollapsePanel(363, 340, true), true);
  assert.equal(shouldCollapsePanel(364, 340, true), false);
});

test('hidden tiles hand back their minimum footprint to the visible neighbors', () => {
  const layout = createDefaultLayoutState();
  const editor = listAllTiles(layout.mainTiles).find((tile) =>
    tile.section.items.includes('code-editor'),
  )!;
  const shown = toggleTileVisible(layout, editor.id);
  assert.equal(findTileById(shown.mainTiles, editor.id)?.visible, true);
  assert.equal(tileMinimum(layout.mainTiles!, 'row', false), 45);
  assert.equal(tileMinimum(shown.mainTiles!, 'row', false), 96);
});
