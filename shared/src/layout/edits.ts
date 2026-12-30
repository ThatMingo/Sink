// The edits on a layout: drop, remove, hide and show, reveal, reorder, resize (shares only, no pixels).
import { isModuleEnabled, type ModuleId } from '../modules.js';
import {
  ACTIVE_PANEL_IDS,
  type ActivePanelId,
  CONTAINER_CONSTRAINTS,
  CONTAINER_IDS,
  CONTAINER_LABELS,
  type ContainerId,
  FLOATING_Z_BASE,
  FLOATING_Z_MAX,
  type FloatingWindow,
  isActivePanelId,
  isContainerId,
  isHorizontalContainer,
  isPanelId,
  isSpacerId,
  type LayoutContainerState,
  type LayoutSection,
  type LayoutState,
  type MainEdge,
  MIN_FLOATING_SIZE,
  nextId,
  type PanelId,
  type PlaceableItemId,
  type SectionDropTarget,
  type SplitNode,
  type TileDropTarget,
  type TileDropZone,
  type TileNode,
  type TileTreeNode,
  type ViewportSize,
} from './types.js';
import { PANEL_REGISTRY } from './panels.js';
import {
  clamp,
  cloneLayoutState,
  cloneTileTree,
  insertSection,
  normalizeLayoutState,
  normalizePositiveWeights,
  normalizeVisibleWeights,
} from './migrate.js';
import { findPanelLocation, findTileById, listAllTiles } from './queries.js';

// ----------------------------------------------------------------------------
// Internal Tree Mutation Helpers
// ----------------------------------------------------------------------------

/** An absent child's space goes to its preceding neighbor, or the next at the leading edge. */
export function reclaimSplitWeights(
  weights: readonly number[],
  indices: readonly number[],
): number[] {
  const result = indices.map((index) => weights[index] ?? 1);
  if (!indices.length) return result;
  let recipient = 0;
  let current = 0;
  for (let index = 0; index < weights.length; index += 1) {
    if (indices[current] === index) {
      recipient = current;
      current += 1;
    } else {
      result[recipient] += weights[index];
    }
  }
  return result;
}

export function getSplitDisplayWeights(split: SplitNode, indices: readonly number[]): number[] {
  const saved = split.visibleWeights;
  if (
    saved &&
    indices.length === Object.keys(saved).length &&
    indices.every((index) => Object.hasOwn(saved, split.children[index].id))
  ) {
    return indices.map((index) => saved[split.children[index].id]);
  }
  return reclaimSplitWeights(split.weights, indices);
}

/** Preserve placements across a replacement, and reassign a closed child's space. */
function withSplitChildren(node: SplitNode, children: TileTreeNode[], kept: number[]): SplitNode {
  const { visibleWeights, ...split } = node;
  const displayIndices = node.children.flatMap((child, idx) =>
    visibleWeights && Object.hasOwn(visibleWeights, child.id) ? [idx] : [],
  );
  const remaining = displayIndices.flatMap((idx, displayIndex) =>
    kept.includes(idx) ? [displayIndex] : [],
  );
  const weights = reclaimSplitWeights(node.weights, kept);
  if (visibleWeights && remaining.length >= 2) {
    const display = reclaimSplitWeights(
      displayIndices.map((idx) => visibleWeights[node.children[idx].id]),
      remaining,
    );
    const remapped = Object.fromEntries(
      remaining.map((displayIndex, idx) => [
        children[kept.indexOf(displayIndices[displayIndex])].id,
        display[idx],
      ]),
    );
    return { ...split, children, weights, visibleWeights: remapped };
  }
  return { ...split, children, weights };
}

function removeTileNode(node: TileTreeNode | null, tileId: string): TileTreeNode | null {
  if (!node) return null;
  if (node.kind === 'tile') {
    return node.id === tileId ? null : node;
  }

  const nextChildren: TileTreeNode[] = [];
  const kept: number[] = [];

  for (let i = 0; i < node.children.length; i++) {
    const updated = removeTileNode(node.children[i], tileId);
    if (updated) {
      nextChildren.push(updated);
      kept.push(i);
    }
  }

  if (nextChildren.length === 0) return null;
  if (nextChildren.length === 1) return nextChildren[0];

  return withSplitChildren(node, nextChildren, kept);
}

function mapTileTree(
  node: TileTreeNode | null,
  fn: (tile: TileNode) => TileTreeNode | null,
): TileTreeNode | null {
  if (!node) return null;
  if (node.kind === 'tile') {
    return fn(node);
  }

  const nextChildren: TileTreeNode[] = [];
  const kept: number[] = [];

  for (let i = 0; i < node.children.length; i++) {
    const mapped = mapTileTree(node.children[i], fn);
    if (mapped) {
      nextChildren.push(mapped);
      kept.push(i);
    }
  }

  if (nextChildren.length === 0) return null;
  if (nextChildren.length === 1) return nextChildren[0];

  return withSplitChildren(node, nextChildren, kept);
}

function defaultWeightForContainerItem(containerId: ContainerId, itemId: PlaceableItemId): number {
  if (isSpacerId(itemId)) return 1;
  const meta = PANEL_REGISTRY[itemId];
  if (isHorizontalContainer(containerId)) {
    return 0;
  }
  if (meta.chromePanel || meta.iconOnly) {
    return 0;
  }
  return 1;
}

function removeItemInternal(
  next: LayoutState,
  itemId: PlaceableItemId,
  recordLastPlace: boolean,
): boolean {
  const loc = findPanelLocation(next, itemId);
  if (!loc) return false;

  if (recordLastPlace && isPanelId(itemId)) {
    next.lastPlace[itemId] = {
      host: loc.host,
      hostId:
        loc.host === 'container'
          ? loc.containerId
          : loc.host === 'tile'
            ? loc.tileId
            : loc.floatingId,
      sectionId: loc.sectionId,
    };
  }

  if (loc.host === 'container') {
    const container = next.containers[loc.containerId];
    const sec = container.sections[loc.sectionIndex];
    const remaining = sec.items.filter((i) => i !== itemId);
    if (remaining.length === 0) {
      container.sections.splice(loc.sectionIndex, 1);
    } else {
      sec.items = remaining;
      if (sec.activeItemId === itemId) {
        sec.activeItemId = remaining[Math.min(loc.itemIndex, remaining.length - 1)];
      }
    }
    return true;
  }

  if (loc.host === 'tile') {
    next.mainTiles = mapTileTree(next.mainTiles, (tile) => {
      if (tile.id !== loc.tileId) return tile;
      const remaining = tile.section.items.filter((i) => i !== itemId);
      if (remaining.length === 0) return null;
      const activeItemId =
        tile.section.activeItemId === itemId
          ? remaining[Math.min(loc.itemIndex, remaining.length - 1)]
          : tile.section.activeItemId;
      return {
        ...tile,
        section: {
          ...tile.section,
          items: remaining,
          activeItemId,
        },
      };
    });
    return true;
  }

  // Floating
  const fIdx = next.floatings.findIndex((f) => f.id === loc.floatingId);
  if (fIdx !== -1) {
    const floating = next.floatings[fIdx];
    const sec = floating.sections[loc.sectionIndex];
    const remaining = sec.items.filter((i) => i !== itemId);
    if (remaining.length === 0) {
      floating.sections.splice(loc.sectionIndex, 1);
      if (floating.sections.length === 0) {
        next.floatings.splice(fIdx, 1);
      }
    } else {
      sec.items = remaining;
      if (sec.activeItemId === itemId) {
        sec.activeItemId = remaining[Math.min(loc.itemIndex, remaining.length - 1)];
      }
    }
    return true;
  }

  return false;
}

/**
 * Where a Floating is drawn in a window of this size. Only for drawing: a small
 * window never changes the saved size and place.
 */
export function clampFloatingRect(
  rect: { x: number; y: number; width: number; height: number },
  viewport?: ViewportSize,
): { x: number; y: number; width: number; height: number } {
  let width = Math.max(MIN_FLOATING_SIZE, Math.round(rect.width));
  let height = Math.max(MIN_FLOATING_SIZE, Math.round(rect.height));
  let x = Math.round(rect.x);
  let y = Math.round(rect.y);

  if (viewport && viewport.width > 0 && viewport.height > 0) {
    const pad = 8;
    const maxW = Math.max(MIN_FLOATING_SIZE, Math.round(viewport.width) - pad * 2);
    const maxH = Math.max(MIN_FLOATING_SIZE, Math.round(viewport.height) - pad * 2);
    width = clamp(width, MIN_FLOATING_SIZE, maxW);
    height = clamp(height, MIN_FLOATING_SIZE, maxH);
    const maxX = Math.max(pad, Math.round(viewport.width) - width - pad);
    const maxY = Math.max(pad, Math.round(viewport.height) - height - pad);
    x = clamp(x, pad, maxX);
    y = clamp(y, pad, maxY);
  }

  return { x, y, width, height };
}

function bumpFloatingZIndexInPlace(floatings: FloatingWindow[], floatingId: string): void {
  const target = floatings.find((f) => f.id === floatingId);
  if (!target) return;

  let maxZ = FLOATING_Z_BASE - 1;
  for (const f of floatings) {
    if (f.zIndex > maxZ) maxZ = f.zIndex;
  }

  if (maxZ >= FLOATING_Z_MAX) {
    // Re-pack z-indices cleanly inside [FLOATING_Z_BASE, FLOATING_Z_MAX]
    const ordered = [...floatings]
      .filter((f) => f.id !== floatingId)
      .sort((a, b) => a.zIndex - b.zIndex);
    ordered.forEach((f, idx) => {
      f.zIndex = FLOATING_Z_BASE + idx;
    });
    target.zIndex = FLOATING_Z_BASE + ordered.length;
  } else {
    target.zIndex = Math.max(FLOATING_Z_BASE, maxZ + 1);
  }
}

// ----------------------------------------------------------------------------
// Pure Immutable Layout Mutation Functions
// ----------------------------------------------------------------------------

export function removePanelFromLayout(layout: LayoutState, panelId: PlaceableItemId): LayoutState {
  const next = cloneLayoutState(layout);
  const removed = removeItemInternal(next, panelId, true);
  if (!removed) return layout;
  return normalizeLayoutState(next);
}

export function removeTileFromLayout(layout: LayoutState, tileId: string): LayoutState {
  const target = findTileById(layout.mainTiles, tileId);
  if (!target) return layout;

  const next = cloneLayoutState(layout);
  for (const item of target.section.items) {
    if (isPanelId(item)) {
      next.lastPlace[item] = {
        host: 'tile',
        hostId: tileId,
        sectionId: target.section.id,
      };
    }
  }
  next.mainTiles = removeTileNode(next.mainTiles, tileId);
  return normalizeLayoutState(next);
}

export function dropPanelOnTile(
  layout: LayoutState,
  itemId: PlaceableItemId,
  targetTileId: string,
  zone: TileDropZone,
): LayoutState {
  // Spacers are Containers only; roadmap panels cannot be placed
  if (!isActivePanelId(itemId)) return layout;

  const targetBefore = findTileById(layout.mainTiles, targetTileId);
  if (!targetBefore) return layout;

  // No-op if dragging a solo panel onto its own tile
  if (targetBefore.section.items.length === 1 && targetBefore.section.items[0] === itemId) {
    return layout;
  }

  const next = cloneLayoutState(layout);
  removeItemInternal(next, itemId, false);

  if (zone === 'center') {
    next.mainTiles = mapTileTree(next.mainTiles, (tile) => {
      if (tile.id !== targetTileId) return tile;
      return {
        ...tile,
        section: {
          ...tile.section,
          items: [...tile.section.items, itemId],
          activeItemId: itemId,
        },
      };
    });
    return normalizeLayoutState(next);
  }

  const newTile: TileNode = {
    kind: 'tile',
    id: nextId('tile'),
    visible: true,
    section: {
      id: nextId('sec'),
      items: [itemId],
      activeItemId: itemId,
      weight: 1,
    },
  };

  const direction: 'row' | 'column' = zone === 'left' || zone === 'right' ? 'row' : 'column';
  const before = zone === 'left' || zone === 'top';

  next.mainTiles = mapTileTree(next.mainTiles, (tile) => {
    if (tile.id !== targetTileId) return tile;
    const split: SplitNode = {
      kind: 'split',
      id: nextId('split'),
      direction,
      children: before ? [newTile, tile] : [tile, newTile],
      weights: [0.5, 0.5],
    };
    return split;
  });

  return normalizeLayoutState(next);
}

export function dropPanelOnMainEdge(
  layout: LayoutState,
  itemId: PlaceableItemId,
  edge: MainEdge,
): LayoutState {
  if (!isActivePanelId(itemId)) return layout;

  const next = cloneLayoutState(layout);
  removeItemInternal(next, itemId, false);

  const newTile: TileNode = {
    kind: 'tile',
    id: nextId('tile'),
    visible: true,
    section: {
      id: nextId('sec'),
      items: [itemId],
      activeItemId: itemId,
      weight: 1,
    },
  };

  if (!next.mainTiles) {
    next.mainTiles = newTile;
    return normalizeLayoutState(next);
  }

  const direction: 'row' | 'column' = edge === 'left' || edge === 'right' ? 'row' : 'column';
  const before = edge === 'left' || edge === 'top';
  const isSingleTile = next.mainTiles.kind === 'tile';
  const newWeight = isSingleTile ? 0.5 : 0.35;
  const existingWeight = 1 - newWeight;

  next.mainTiles = {
    kind: 'split',
    id: nextId('split'),
    direction,
    children: before ? [newTile, next.mainTiles] : [next.mainTiles, newTile],
    weights: before ? [newWeight, existingWeight] : [existingWeight, newWeight],
  };

  return normalizeLayoutState(next);
}

export function dropPanelOnContainer(
  layout: LayoutState,
  itemId: PlaceableItemId,
  containerId: ContainerId,
  target: SectionDropTarget,
): LayoutState {
  if (!isActivePanelId(itemId) && !isSpacerId(itemId)) return layout;

  const containerBefore = layout.containers[containerId];
  if (!containerBefore) return layout;

  if (target.kind === 'section-tab') {
    // Spacers cannot take tabs or be dropped as tabs
    if (isSpacerId(itemId)) return layout;
    const secBefore = containerBefore.sections.find((s) => s.id === target.sectionId);
    if (!secBefore) return layout;
    if (secBefore.items.some(isSpacerId)) return layout;
    if (secBefore.items.length === 1 && secBefore.items[0] === itemId) {
      return layout;
    }

    const next = cloneLayoutState(layout);
    removeItemInternal(next, itemId, false);
    const sec = next.containers[containerId].sections.find((s) => s.id === target.sectionId);
    if (!sec) return layout;
    sec.items.push(itemId);
    sec.activeItemId = itemId;
    return normalizeLayoutState(next);
  }

  // target.kind === 'insert-section'
  const prevLoc = findPanelLocation(layout, itemId);
  let adjustedIndex = 'index' in target ? target.index : 0;
  if (prevLoc && prevLoc.host === 'container' && prevLoc.containerId === containerId) {
    const prevSec = containerBefore.sections[prevLoc.sectionIndex];
    if (prevSec && prevSec.items.length === 1 && prevLoc.sectionIndex < adjustedIndex) {
      adjustedIndex -= 1;
    }
  }

  const sourceSpacer =
    isSpacerId(itemId) && prevLoc?.host === 'container'
      ? layout.containers[prevLoc.containerId].sections[prevLoc.sectionIndex]
      : undefined;
  const next = cloneLayoutState(layout);
  removeItemInternal(next, itemId, false);

  const container = next.containers[containerId];
  const newSection: LayoutSection = {
    id: nextId('sec'),
    items: [itemId],
    activeItemId: itemId,
    weight: sourceSpacer?.weight ?? defaultWeightForContainerItem(containerId, itemId),
    ...(sourceSpacer?.spacerSize !== undefined ? { spacerSize: sourceSpacer.spacerSize } : {}),
  };
  if (!insertSection(container, newSection, target, adjustedIndex)) return layout;
  return normalizeLayoutState(next);
}

export function dropPanelOnFloating(
  layout: LayoutState,
  itemId: PlaceableItemId,
  floatingId: string,
  target: SectionDropTarget,
): LayoutState {
  // Spacers are Containers only
  if (!isActivePanelId(itemId)) return layout;

  const floatingBefore = layout.floatings.find((f) => f.id === floatingId);
  if (!floatingBefore) return layout;

  if (target.kind === 'section-tab') {
    const secBefore = floatingBefore.sections.find((s) => s.id === target.sectionId);
    if (!secBefore) return layout;
    if (secBefore.items.length === 1 && secBefore.items[0] === itemId) {
      return layout;
    }

    const next = cloneLayoutState(layout);
    removeItemInternal(next, itemId, false);
    const floating = next.floatings.find((f) => f.id === floatingId);
    const sec = floating?.sections.find((s) => s.id === target.sectionId);
    if (!sec) return layout;
    sec.items.push(itemId);
    sec.activeItemId = itemId;
    return normalizeLayoutState(next);
  }

  // target.kind === 'insert-section'
  const prevLoc = findPanelLocation(layout, itemId);
  let adjustedIndex = 'index' in target ? target.index : 0;
  if (prevLoc && prevLoc.host === 'floating' && prevLoc.floatingId === floatingId) {
    const prevSec = floatingBefore.sections[prevLoc.sectionIndex];
    if (floatingBefore.sections.length === 1 && prevSec && prevSec.items.length === 1) {
      // Only item in this floating — dropping onto its own floating is a no-op
      return layout;
    }
    if (prevSec && prevSec.items.length === 1 && prevLoc.sectionIndex < adjustedIndex) {
      adjustedIndex -= 1;
    }
  }

  const next = cloneLayoutState(layout);
  removeItemInternal(next, itemId, false);

  const floating = next.floatings.find((f) => f.id === floatingId);
  if (!floating) return layout;

  const section: LayoutSection = {
    id: nextId('sec'),
    items: [itemId],
    activeItemId: itemId,
    weight: 1,
  };
  if (!insertSection(floating, section, target, adjustedIndex)) return layout;

  return normalizeLayoutState(next);
}

export function dropTileOnTarget(
  layout: LayoutState,
  sourceTileId: string,
  target: TileDropTarget,
): LayoutState {
  const sourceTile = findTileById(layout.mainTiles, sourceTileId);
  if (!sourceTile) return layout;

  if (target.kind === 'tile') {
    if (target.tileId === sourceTileId) return layout;
    if (!findTileById(layout.mainTiles, target.tileId)) return layout;

    const next = cloneLayoutState(layout);
    const detachedTile = cloneTileTree(sourceTile) as TileNode;
    next.mainTiles = removeTileNode(next.mainTiles, sourceTileId);

    const direction: 'row' | 'column' =
      target.zone === 'left' || target.zone === 'right' ? 'row' : 'column';
    const before = target.zone === 'left' || target.zone === 'top';

    next.mainTiles = mapTileTree(next.mainTiles, (tile) => {
      if (tile.id !== target.tileId) return tile;
      const split: SplitNode = {
        kind: 'split',
        id: nextId('split'),
        direction,
        children: before ? [detachedTile, tile] : [tile, detachedTile],
        weights: [0.5, 0.5],
      };
      return split;
    });

    return normalizeLayoutState(next);
  }

  // target.kind === 'main-edge'
  const next = cloneLayoutState(layout);
  const detachedTile = cloneTileTree(sourceTile) as TileNode;
  const remaining = removeTileNode(next.mainTiles, sourceTileId);

  if (!remaining) {
    // Source was the only tile
    return layout;
  }

  const direction: 'row' | 'column' =
    target.edge === 'left' || target.edge === 'right' ? 'row' : 'column';
  const before = target.edge === 'left' || target.edge === 'top';
  const isSingleTile = remaining.kind === 'tile';
  const newWeight = isSingleTile ? 0.5 : 0.35;
  const existingWeight = 1 - newWeight;

  next.mainTiles = {
    kind: 'split',
    id: nextId('split'),
    direction,
    children: before ? [detachedTile, remaining] : [remaining, detachedTile],
    weights: before ? [newWeight, existingWeight] : [existingWeight, newWeight],
  };

  return normalizeLayoutState(next);
}

function mutateSectionById(
  layout: LayoutState,
  sectionId: string,
  mutator: (section: LayoutSection) => boolean,
): LayoutState {
  const next = cloneLayoutState(layout);
  let changed: boolean;

  for (const containerId of CONTAINER_IDS) {
    for (const sec of next.containers[containerId].sections) {
      if (sec.id === sectionId) {
        changed = mutator(sec);
        return changed ? normalizeLayoutState(next) : layout;
      }
    }
  }

  for (const tile of listAllTiles(next.mainTiles)) {
    if (tile.section.id === sectionId) {
      changed = mutator(tile.section);
      return changed ? normalizeLayoutState(next) : layout;
    }
  }

  for (const floating of next.floatings) {
    for (const sec of floating.sections) {
      if (sec.id === sectionId) {
        changed = mutator(sec);
        return changed ? normalizeLayoutState(next) : layout;
      }
    }
  }

  return layout;
}

export function setActiveSectionTab(
  layout: LayoutState,
  sectionId: string,
  itemId: PlaceableItemId,
): LayoutState {
  return mutateSectionById(layout, sectionId, (sec) => {
    if (!sec.items.includes(itemId) || sec.activeItemId === itemId) {
      return false;
    }
    sec.activeItemId = itemId;
    return true;
  });
}

export function showPanelInFloating(
  layout: LayoutState,
  panelId: PanelId,
  targetFloatingId: string | 'new',
  viewport?: ViewportSize,
): LayoutState {
  if (!isActivePanelId(panelId)) return layout;

  const next = cloneLayoutState(layout);

  if (targetFloatingId !== 'new') {
    const existingBefore = next.floatings.find((f) => f.id === targetFloatingId);
    if (existingBefore) {
      const totalItems = existingBefore.sections.reduce((sum, s) => sum + s.items.length, 0);
      const alreadySolo = totalItems === 1 && existingBefore.sections[0]?.items[0] === panelId;

      if (alreadySolo) {
        existingBefore.visible = true;
        bumpFloatingZIndexInPlace(next.floatings, existingBefore.id);
        return normalizeLayoutState(next);
      }

      removeItemInternal(next, panelId, false);
      const target = next.floatings.find((f) => f.id === targetFloatingId);
      if (target && target.sections.length > 0) {
        target.sections[0].items.push(panelId);
        target.sections[0].activeItemId = panelId;
        target.visible = true;
        bumpFloatingZIndexInPlace(next.floatings, target.id);
        return normalizeLayoutState(next);
      }
    }
  }

  // Create a new FloatingWindow
  removeItemInternal(next, panelId, false);

  const meta = PANEL_REGISTRY[panelId];
  const vp: ViewportSize = viewport ?? { width: 1280, height: 800 };
  const cascade = (next.floatings.length % 6) * 24;
  const rawRect = {
    x: Math.round((vp.width - meta.defaultFloatingWidth) / 2) + cascade,
    y: Math.round((vp.height - meta.defaultFloatingHeight) / 2) + cascade,
    width: meta.defaultFloatingWidth,
    height: meta.defaultFloatingHeight,
  };
  const rect = clampFloatingRect(rawRect, vp);

  const newFloating: FloatingWindow = {
    id: nextId('float'),
    createdAt: Date.now(),
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
    zIndex: FLOATING_Z_BASE,
    visible: true,
    direction: 'column',
    sections: [
      {
        id: nextId('sec'),
        items: [panelId],
        activeItemId: panelId,
        weight: 1,
      },
    ],
  };

  next.floatings.push(newFloating);
  bumpFloatingZIndexInPlace(next.floatings, newFloating.id);
  return normalizeLayoutState(next);
}

export function toggleTileVisible(
  layout: LayoutState,
  tileId: string,
  visible?: boolean,
): LayoutState {
  if (!findTileById(layout.mainTiles, tileId)) return layout;
  const next = cloneLayoutState(layout);
  next.mainTiles = mapTileTree(next.mainTiles, (tile) => {
    if (tile.id !== tileId) return tile;
    const nextVisible = visible !== undefined ? visible : !tile.visible;
    return { ...tile, visible: nextVisible };
  });
  return normalizeLayoutState(next);
}

export function toggleFloatingVisible(
  layout: LayoutState,
  floatingId: string,
  visible?: boolean,
): LayoutState {
  const idx = layout.floatings.findIndex((f) => f.id === floatingId);
  if (idx === -1) return layout;

  const next = cloneLayoutState(layout);
  const floating = next.floatings[idx];
  const nextVisible = visible !== undefined ? visible : !floating.visible;
  floating.visible = nextVisible;
  if (nextVisible) {
    bumpFloatingZIndexInPlace(next.floatings, floating.id);
  }
  return normalizeLayoutState(next);
}

export function closeFloating(layout: LayoutState, floatingId: string): LayoutState {
  const idx = layout.floatings.findIndex((f) => f.id === floatingId);
  if (idx === -1) return layout;

  const next = cloneLayoutState(layout);
  const [removed] = next.floatings.splice(idx, 1);
  for (const sec of removed.sections) {
    for (const item of sec.items) {
      if (isPanelId(item)) {
        next.lastPlace[item] = {
          host: 'floating',
          hostId: removed.id,
          sectionId: sec.id,
        };
      }
    }
  }
  return normalizeLayoutState(next);
}

export function updateFloatingBounds(
  layout: LayoutState,
  floatingId: string,
  bounds: Partial<{ x: number; y: number; width: number; height: number }>,
  viewport?: ViewportSize,
): LayoutState {
  const idx = layout.floatings.findIndex((f) => f.id === floatingId);
  if (idx === -1) return layout;

  const next = cloneLayoutState(layout);
  const f = next.floatings[idx];
  const clamped = clampFloatingRect(
    {
      x: bounds.x !== undefined && Number.isFinite(bounds.x) ? bounds.x : f.x,
      y: bounds.y !== undefined && Number.isFinite(bounds.y) ? bounds.y : f.y,
      width: bounds.width !== undefined && Number.isFinite(bounds.width) ? bounds.width : f.width,
      height:
        bounds.height !== undefined && Number.isFinite(bounds.height) ? bounds.height : f.height,
    },
    viewport,
  );

  // A move saves only the place: the window may be too small for the full size.
  f.x = clamped.x;
  f.y = clamped.y;
  if (bounds.width !== undefined) f.width = clamped.width;
  if (bounds.height !== undefined) f.height = clamped.height;

  return normalizeLayoutState(next);
}

export function bringFloatingToFront(layout: LayoutState, floatingId: string): LayoutState {
  if (!layout.floatings.some((f) => f.id === floatingId)) return layout;
  const next = cloneLayoutState(layout);
  bumpFloatingZIndexInPlace(next.floatings, floatingId);
  return normalizeLayoutState(next);
}

export function resizeLayoutSections(
  layout: LayoutState,
  host: { kind: 'container'; containerId: ContainerId } | { kind: 'floating'; floatingId: string },
  sizes: ReadonlyMap<
    string,
    {
      weight?: number;
      shareWeight?: number;
      fixedSize?: number;
      compactView?: boolean;
      clearFixedSize?: boolean;
    }
  >,
): LayoutState {
  const next = cloneLayoutState(layout);
  const target =
    host.kind === 'container'
      ? next.containers[host.containerId]
      : next.floatings.find((floating) => floating.id === host.floatingId);
  if (!target) return layout;

  for (const section of target.sections) {
    const size = sizes.get(section.id);
    if (!size) continue;
    if (
      size.shareWeight !== undefined &&
      Number.isFinite(size.shareWeight) &&
      size.shareWeight > 0
    ) {
      section.shareWeight = size.shareWeight;
    }
    if (size.weight === undefined || !Number.isFinite(size.weight)) continue;
    if (isSpacerId(section.items[0])) {
      // A Spacer always fills the room left over. Its weight is its share when several Spacers share it.
      if (size.weight > 0) section.weight = size.weight;
      delete section.spacerSize;
      continue;
    }
    section.weight = size.weight;
    if (size.fixedSize !== undefined) section.fixedSize = size.fixedSize;
    if (size.clearFixedSize) delete section.fixedSize;
    if (size.compactView === true) section.compactView = true;
    if (size.compactView === false) delete section.compactView;
  }
  return normalizeLayoutState(next);
}

export function updateContainerConfig(
  layout: LayoutState,
  containerId: ContainerId,
  patch: Partial<
    Pick<LayoutContainerState, 'enabled' | 'canHide' | 'autoHide' | 'visible' | 'size'>
  >,
): LayoutState {
  const current = layout.containers[containerId];
  if (!current) return layout;

  const constraints = CONTAINER_CONSTRAINTS[containerId];
  const next = cloneLayoutState(layout);
  const c = next.containers[containerId];

  const prevEnabled = c.enabled;
  if (typeof patch.enabled === 'boolean') {
    c.enabled = patch.enabled;
  }
  if (typeof patch.canHide === 'boolean') {
    c.canHide = patch.canHide;
  }
  if (typeof patch.autoHide === 'boolean') {
    c.autoHide = patch.autoHide;
  }
  if (typeof patch.visible === 'boolean') {
    c.visible = patch.visible;
  } else if (!prevEnabled && c.enabled) {
    // Turning an off container back on makes it visible
    c.visible = true;
  }
  if (typeof patch.size === 'number' && Number.isFinite(patch.size)) {
    c.size = clamp(Math.round(patch.size), constraints.minSize, constraints.maxSize);
  }

  // Enforce consistency invariants
  if (!constraints.hideable) c.canHide = false;
  if (!c.canHide) {
    c.autoHide = false;
    if (c.enabled) c.visible = true;
  }
  if (!c.enabled) {
    c.visible = false;
  }

  return normalizeLayoutState(next);
}

export function updatePopupSize(
  layout: LayoutState,
  panelId: PanelId,
  size: { width: number; height: number },
): LayoutState {
  if (!isPanelId(panelId)) return layout;
  const meta = PANEL_REGISTRY[panelId];
  const next = cloneLayoutState(layout);
  next.popupSizes[panelId] = {
    width: Math.max(meta.minWidth, Math.round(size.width)),
    height: Math.max(meta.minHeight, Math.round(size.height)),
  };
  return normalizeLayoutState(next);
}

export function setHideContainerToggleButtons(layout: LayoutState, hide: boolean): LayoutState {
  if (layout.hideContainerToggleButtons === hide) return layout;
  const next = cloneLayoutState(layout);
  next.hideContainerToggleButtons = hide;
  return normalizeLayoutState(next);
}

export function getPanelModuleId(panelId: PanelId): ModuleId | null {
  return PANEL_REGISTRY[panelId]?.moduleId ?? null;
}

export function isPanelModuleEnabled(
  panelId: PanelId,
  enabledModules?: Partial<Record<ModuleId, boolean>>,
): boolean {
  const modId = getPanelModuleId(panelId);
  if (!modId) return true;
  return isModuleEnabled(modId, enabledModules);
}

function filterSectionForModules(
  section: LayoutSection,
  enabledModules?: Partial<Record<ModuleId, boolean>>,
): LayoutSection | null {
  const items = section.items.filter(
    (item) => isSpacerId(item) || isPanelModuleEnabled(item, enabledModules),
  );
  if (items.length === 0) return null;
  const activeItemId = items.includes(section.activeItemId) ? section.activeItemId : items[0];
  return {
    ...section,
    items,
    activeItemId,
  };
}

function filterTileTreeForModules(
  node: TileTreeNode | null,
  enabledModules?: Partial<Record<ModuleId, boolean>>,
): TileTreeNode | null {
  if (!node) return null;
  if (node.kind === 'tile') {
    const section = filterSectionForModules(node.section, enabledModules);
    if (!section) return null;
    return {
      kind: 'tile',
      id: node.id,
      visible: node.visible,
      section,
    };
  }

  const children: TileTreeNode[] = [];
  const kept: number[] = [];
  for (let i = 0; i < node.children.length; i += 1) {
    const filtered = filterTileTreeForModules(node.children[i], enabledModules);
    if (filtered) {
      children.push(filtered);
      kept.push(i);
    }
  }
  if (children.length === 0) return null;
  if (children.length === 1) return children[0];
  return withSplitChildren(node, children, kept);
}

/**
 * Display-only projection of a stored LayoutState for the currently enabled Modules.
 * Never persisted: turning a Module Off leaves its Panels out when drawing (and omits
 * any Tile or Floating left with only Off-Module Panels, handing back space and hiding
 * it from the View Panel), while the stored layout remembers every Panel's place.
 */
export function filterLayoutForModules(
  layout: LayoutState,
  enabledModules?: Partial<Record<ModuleId, boolean>>,
): LayoutState {
  const containers = {} as Record<ContainerId, LayoutContainerState>;
  for (const cid of CONTAINER_IDS) {
    const c = layout.containers[cid];
    const sections: LayoutSection[] = [];
    for (const sec of c.sections) {
      const kept = filterSectionForModules(sec, enabledModules);
      if (kept) sections.push(kept);
    }
    containers[cid] = { ...c, sections };
  }

  const mainTiles = filterTileTreeForModules(layout.mainTiles, enabledModules);

  const floatings: FloatingWindow[] = [];
  for (const fl of layout.floatings) {
    const sections: LayoutSection[] = [];
    for (const sec of fl.sections) {
      const kept = filterSectionForModules(sec, enabledModules);
      if (kept) sections.push(kept);
    }
    if (sections.length > 0) {
      floatings.push({ ...fl, sections });
    }
  }

  return {
    ...layout,
    containers,
    mainTiles,
    floatings,
  };
}

export function reorderSectionTabsByItem(
  layout: LayoutState,
  sectionId: string,
  itemId: PlaceableItemId,
  targetItemId: PlaceableItemId,
): LayoutState {
  return mutateSectionById(layout, sectionId, (sec) => {
    const fromIndex = sec.items.indexOf(itemId);
    const toIndex = sec.items.indexOf(targetItemId);
    if (fromIndex === -1 || toIndex === -1 || fromIndex === toIndex) {
      return false;
    }
    const [moved] = sec.items.splice(fromIndex, 1);
    sec.items.splice(toIndex, 0, moved);
    return true;
  });
}

export function updateSplitWeightsByIds(
  layout: LayoutState,
  splitId: string,
  childWeights: Record<string, number>,
  shownChildren?: readonly string[],
): LayoutState {
  const findAndApply = (
    node: TileTreeNode | null,
  ): { node: TileTreeNode | null; changed: boolean } => {
    if (!node || node.kind === 'tile') return { node, changed: false };
    if (node.id === splitId) {
      if (shownChildren && shownChildren.length < node.children.length) {
        const shown = new Set(shownChildren);
        const visibleWeights = normalizeVisibleWeights(
          node.children.filter((child) => shown.has(child.id)),
          childWeights,
        );
        return visibleWeights
          ? { node: { ...node, visibleWeights }, changed: true }
          : { node, changed: false };
      }
      let changed = false;
      const nextWeights = node.children.map((child, idx) => {
        const override = childWeights[child.id];
        if (typeof override === 'number' && Number.isFinite(override) && override > 0) {
          changed = true;
          return override;
        }
        return node.weights[idx] ?? 1;
      });
      if (!changed) return { node, changed: false };
      return {
        node: {
          ...node,
          visibleWeights: undefined,
          weights: normalizePositiveWeights(nextWeights, node.children.length),
        },
        changed: true,
      };
    }
    let changed = false;
    const nextChildren = node.children.map((child) => {
      const res = findAndApply(child);
      if (res.changed) changed = true;
      return res.node!;
    });
    return changed
      ? { node: { ...node, children: nextChildren }, changed: true }
      : { node, changed: false };
  };
  const res = findAndApply(layout.mainTiles);
  if (!res.changed) return layout;
  const next = cloneLayoutState(layout);
  next.mainTiles = res.node;
  return normalizeLayoutState(next);
}

/** Whether a Panel is in the layout, or was and its last place still exists. */
export function panelHasPlace(layout: LayoutState, panelId: PanelId): boolean {
  if (findPanelLocation(layout, panelId)) return true;
  const last = layout.lastPlace[panelId];
  if (!last) return false;
  if (last.host === 'container') {
    return isContainerId(last.hostId) && layout.containers[last.hostId].enabled;
  }
  if (last.host === 'tile') return findTileById(layout.mainTiles, last.hostId) !== null;
  return layout.floatings.some((f) => f.id === last.hostId);
}

/** The Container that keeps a Panel out of the window because it is Off. */
function offContainerOf(layout: LayoutState, panelId: PanelId): ContainerId | null {
  const loc = findPanelLocation(layout, panelId);
  if (loc?.host !== 'container' || layout.containers[loc.containerId].enabled) return null;
  return loc.containerId;
}

/**
 * Whether opening something can show its Panel. Not while the Panel's Module is Off, or while the Panel sits in a
 * Container that is Off. A Panel without a place in the layout opens in its standard spot (`openInStandardSpot`).
 */
export function canRevealPanel(
  layout: LayoutState,
  panelId: PanelId,
  enabledModules?: Partial<Record<ModuleId, boolean>>,
): boolean {
  if (!isActivePanelId(panelId)) return false;
  if (!isPanelModuleEnabled(panelId, enabledModules)) return false;
  return offContainerOf(layout, panelId) === null;
}

/** What a grayed-out action says when its Panel can't be shown because its Container is Off. */
export function panelOffNote(layout: LayoutState, panelId: PanelId): string {
  const { label } = PANEL_REGISTRY[panelId];
  const off = offContainerOf(layout, panelId);
  const place = off ? CONTAINER_LABELS[off] : 'bar';
  return `${label} is in the ${place}, which is Off. Turn it On in Settings → Layout`;
}

/**
 * The ids of a standard spot. They follow from the Panel, never from chance: the same opening runs more than once
 * (on the saved layout, on Edit Layout's draft, again after another device saved), and must give the same Tile.
 */
const standardTileId = (panelId: PanelId) => `tile-${panelId}`;
const standardFloatingId = (panelId: PanelId) => `floating-${panelId}`;

function takenIds(layout: LayoutState): Set<string> {
  const ids = new Set<string>();
  const walk = (node: TileTreeNode | null): void => {
    if (!node) return;
    ids.add(node.id);
    if (node.kind === 'tile') ids.add(node.section.id);
    else node.children.forEach(walk);
  };
  walk(layout.mainTiles);
  for (const floating of layout.floatings) {
    ids.add(floating.id);
    for (const section of floating.sections) ids.add(section.id);
  }
  for (const container of Object.values(layout.containers)) {
    for (const section of container.sections) ids.add(section.id);
  }
  return ids;
}

/** Gives a Panel that has no place one: a new Tile at its side of the main area, or a Floating of its own. */
function openInStandardSpot(layout: LayoutState, panelId: ActivePanelId): LayoutState {
  const taken = takenIds(layout);
  const free = (id: string): string => {
    let candidate = id;
    for (let n = 2; taken.has(candidate); n++) candidate = `${id}-${n}`;
    return candidate;
  };
  const at = PANEL_REGISTRY[panelId].opensAt ?? 'right';
  if (at === 'floating') {
    const placed = showPanelInFloating(layout, panelId, 'new');
    const floating = placed.floatings[placed.floatings.length - 1];
    floating.id = free(standardFloatingId(panelId));
    floating.sections[0].id = free(`sec-${floating.id}`);
    return placed;
  }
  const placed = dropPanelOnMainEdge(layout, panelId, at);
  const root = placed.mainTiles;
  const loc = findPanelLocation(placed, panelId);
  const tile = loc?.host === 'tile' ? findTileById(root, loc.tileId) : null;
  if (!root || !tile) return layout;
  tile.id = free(standardTileId(panelId));
  tile.section.id = free(`sec-${tile.id}`);
  if (root.kind === 'split') root.id = free(`split-${tile.id}`);
  return placed;
}

/**
 * Panels that got a place in `after` only because something opened in them. Saving Edit Layout mode puts them back
 * into the edited layout, so a file opened meanwhile, here or on another device, is no clash with the edits.
 */
export function panelsOpenedSince(before: LayoutState, after: LayoutState): PanelId[] {
  return ACTIVE_PANEL_IDS.filter((panelId) => {
    if (findPanelLocation(before, panelId)) return false;
    const loc = findPanelLocation(after, panelId);
    if (loc?.host === 'tile') return loc.tileId.startsWith(standardTileId(panelId));
    return loc?.host === 'floating' && loc.floatingId.startsWith(standardFloatingId(panelId));
  });
}

function returnToLastPlace(layout: LayoutState, panelId: ActivePanelId): LayoutState {
  const last = layout.lastPlace[panelId];
  if (!last) return layout;
  const next = cloneLayoutState(layout);
  if (last.host === 'tile') {
    const tile = findTileById(next.mainTiles, last.hostId);
    if (!tile) return layout;
    tile.section.items.push(panelId);
    return normalizeLayoutState(next);
  }
  const sections =
    last.host === 'container'
      ? isContainerId(last.hostId)
        ? next.containers[last.hostId].sections
        : null
      : (next.floatings.find((f) => f.id === last.hostId)?.sections ?? null);
  if (!sections) return layout;
  const same = sections.find((sec) => sec.id === last.sectionId);
  if (same && !same.items.some(isSpacerId)) {
    same.items.push(panelId);
  } else {
    // The same opening runs on more than one copy of the layout and must give the same section (see `standardTileId`).
    const taken = takenIds(next);
    let id = `sec-${panelId}`;
    for (let n = 2; taken.has(id); n++) id = `sec-${panelId}-${n}`;
    sections.push({
      id,
      items: [panelId],
      activeItemId: panelId,
      weight:
        last.host === 'container' && isContainerId(last.hostId)
          ? defaultWeightForContainerItem(last.hostId, panelId)
          : 1,
    });
  }
  return normalizeLayoutState(next);
}

/**
 * Shows a Panel because something opened in it. A hidden place is shown, a Panel that isn't in the layout goes back
 * to its last place, and one without a place opens in its standard spot. The layout is never changed otherwise.
 */
export function revealPanel(
  layoutIn: LayoutState,
  panelId: PanelId,
  enabledModules?: Partial<Record<ModuleId, boolean>>,
): LayoutState {
  if (!canRevealPanel(layoutIn, panelId, enabledModules) || !isActivePanelId(panelId))
    return layoutIn;
  const layout = findPanelLocation(layoutIn, panelId)
    ? layoutIn
    : panelHasPlace(layoutIn, panelId)
      ? returnToLastPlace(layoutIn, panelId)
      : openInStandardSpot(layoutIn, panelId);
  const loc = findPanelLocation(layout, panelId);
  if (!loc) return layoutIn;

  const next = cloneLayoutState(layout);

  if (loc.host === 'container') {
    const c = next.containers[loc.containerId];
    c.visible = true;
    const sec = c.sections[loc.sectionIndex];
    if (sec) sec.activeItemId = panelId;
    return normalizeLayoutState(next);
  }

  if (loc.host === 'tile') {
    next.mainTiles = mapTileTree(next.mainTiles, (tile) => {
      if (tile.id !== loc.tileId) return tile;
      return {
        ...tile,
        visible: true,
        section: {
          ...tile.section,
          activeItemId: panelId,
        },
      };
    });
    return normalizeLayoutState(next);
  }

  // Floating
  const f = next.floatings.find((fl) => fl.id === loc.floatingId);
  if (f) {
    f.visible = true;
    const sec = f.sections[loc.sectionIndex];
    if (sec) sec.activeItemId = panelId;
    bumpFloatingZIndexInPlace(next.floatings, f.id);
  }
  return normalizeLayoutState(next);
}
