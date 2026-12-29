// Finding things in a layout: Tiles, where a Panel is, labels.
import {
  CONTAINER_IDS,
  type FloatingWindow,
  isPanelId,
  type LayoutState,
  type PanelId,
  type PanelLocation,
  type PlaceableItemId,
  type TileNode,
  type TileTreeNode,
} from './types.js';
import { PANEL_REGISTRY } from './panels.js';

// ----------------------------------------------------------------------------
// Tree & Lookup Helpers
// ----------------------------------------------------------------------------

export function listAllTiles(mainTiles: TileTreeNode | null): TileNode[] {
  const out: TileNode[] = [];
  function walk(node: TileTreeNode | null): void {
    if (!node) return;
    if (node.kind === 'tile') {
      out.push(node);
      return;
    }
    for (const child of node.children) {
      walk(child);
    }
  }
  walk(mainTiles);
  return out;
}

export function findTileById(mainTiles: TileTreeNode | null, tileId: string): TileNode | null {
  if (!mainTiles) return null;
  if (mainTiles.kind === 'tile') {
    return mainTiles.id === tileId ? mainTiles : null;
  }
  for (const child of mainTiles.children) {
    const found = findTileById(child, tileId);
    if (found) return found;
  }
  return null;
}

export function findPanelLocation(
  layout: LayoutState,
  panelId: PlaceableItemId,
): PanelLocation | null {
  for (const containerId of CONTAINER_IDS) {
    const container = layout.containers[containerId];
    for (let si = 0; si < container.sections.length; si++) {
      const section = container.sections[si];
      const itemIndex = section.items.indexOf(panelId);
      if (itemIndex !== -1) {
        return {
          host: 'container',
          containerId,
          sectionId: section.id,
          sectionIndex: si,
          itemIndex,
        };
      }
    }
  }

  for (const tile of listAllTiles(layout.mainTiles)) {
    const itemIndex = tile.section.items.indexOf(panelId);
    if (itemIndex !== -1) {
      return {
        host: 'tile',
        tileId: tile.id,
        sectionId: tile.section.id,
        itemIndex,
      };
    }
  }

  for (const floating of layout.floatings) {
    for (let si = 0; si < floating.sections.length; si++) {
      const section = floating.sections[si];
      const itemIndex = section.items.indexOf(panelId);
      if (itemIndex !== -1) {
        return {
          host: 'floating',
          floatingId: floating.id,
          sectionId: section.id,
          sectionIndex: si,
          itemIndex,
        };
      }
    }
  }

  return null;
}

export function isPanelPlaced(layout: LayoutState, panelId: PanelId): boolean {
  return findPanelLocation(layout, panelId) !== null;
}

export function getTileDisplayLabel(tile: TileNode): {
  primaryPanelId: PanelId | null;
  label: string;
  panelIds: PanelId[];
} {
  const panelIds = tile.section.items.filter((id): id is PanelId => isPanelId(id));
  const primaryPanelId = panelIds[0] ?? null;
  if (!primaryPanelId) {
    return { primaryPanelId: null, label: 'Tile', panelIds: [] };
  }
  const base = PANEL_REGISTRY[primaryPanelId].label;
  const extra = panelIds.length - 1;
  return {
    primaryPanelId,
    label: extra > 0 ? `${base} +${extra}` : base,
    panelIds,
  };
}

export function getFloatingDisplayLabel(floating: FloatingWindow): {
  primaryPanelId: PanelId | null;
  label: string;
  panelIds: PanelId[];
} {
  const panelIds: PanelId[] = [];
  for (const sec of floating.sections) {
    for (const item of sec.items) {
      if (isPanelId(item)) panelIds.push(item);
    }
  }
  const primaryPanelId = panelIds[0] ?? null;
  if (!primaryPanelId) {
    return { primaryPanelId: null, label: 'Floating', panelIds: [] };
  }
  const base = PANEL_REGISTRY[primaryPanelId].label;
  const extra = panelIds.length - 1;
  return {
    primaryPanelId,
    label: extra > 0 ? `${base} +${extra}` : base,
    panelIds,
  };
}
