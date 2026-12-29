import { useCallback, useMemo, type CSSProperties } from 'react';
import {
  PANEL_REGISTRY,
  getTileDisplayLabel,
  isSpacerId,
  listAllTiles,
  updateSplitWeightsByIds,
  type MainEdge,
  type TileDropZone,
  type SplitNode,
  type TileNode,
  type TileTreeNode,
} from '@sink/shared';
import { SinkIcon, SinkIconButton, SinkPill, type SinkIconName } from '../primitives';
import { ICON_FOOTPRINT } from '../../lib/layout-sizing';
import { DockGrid, type DockNode } from './dockview/DockGrid';
import { useEditLayout } from './EditLayoutContext';
import { SectionFrame } from './SectionFrame';

const zones: { zone: TileDropZone; x: number; y: number; icon?: SinkIconName }[] = [
  { zone: 'top', x: 2, y: 1, icon: 'chevU' },
  { zone: 'left', x: 1, y: 2, icon: 'chevL' },
  { zone: 'center', x: 2, y: 2 },
  { zone: 'right', x: 3, y: 2, icon: 'chevR' },
  { zone: 'bottom', x: 2, y: 3, icon: 'chevD' },
];

function hasVisibleTile(node: TileTreeNode): boolean {
  return node.kind === 'tile' ? node.visible : node.children.some(hasVisibleTile);
}

interface TileInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

function tileSurfaceInsets(insets: TileInsets): CSSProperties {
  const available = (axis: 'cqw' | 'cqh') =>
    `max(0px, calc((100${axis} - ${ICON_FOOTPRINT}px) / 2))`;
  return {
    top: `min(${insets.top}px, ${available('cqh')})`,
    bottom: `min(${insets.bottom}px, ${available('cqh')})`,
    left: `min(${insets.left}px, ${available('cqw')})`,
    right: `min(${insets.right}px, ${available('cqw')})`,
  };
}

function TileLeaf({ tile, insets }: { tile: TileNode; insets: TileInsets }) {
  const edit = useEditLayout();
  const display = getTileDisplayLabel(tile);
  const primary = display.primaryPanelId ? PANEL_REGISTRY[display.primaryPanelId] : null;
  const drag = edit.dragItem;
  const showZones =
    drag &&
    edit.dragPointer?.tileId === tile.id &&
    (drag.kind === 'tile'
      ? drag.tileId !== tile.id
      : !isSpacerId(drag.itemId) &&
        !(tile.section.items.length === 1 && tile.section.items[0] === drag.itemId));

  return (
    <section aria-label={display.label} data-tile-id={tile.id} className="sink-tile-slot">
      <div className="sink-tile-surface" style={tileSurfaceInsets(insets)}>
        {tile.visible ? (
          <SectionFrame section={tile.section} host={{ kind: 'tile', tileId: tile.id }} />
        ) : (
          <HiddenTileCard
            tile={tile}
            label={display.label}
            icon={(primary?.icon ?? 'view') as SinkIconName}
          />
        )}
        {tile.visible && edit.isEditMode && !drag ? (
          <span
            className="sink-tile-grip"
            title={`Drag ${display.label} tile`}
            onPointerDown={(event) => {
              event.stopPropagation();
              edit.startTileDrag(event, tile.id, display.label, primary?.icon ?? 'view');
            }}
          />
        ) : null}
        {showZones ? <TileDropSquares tileId={tile.id} center={drag.kind === 'panel'} /> : null}
      </div>
    </section>
  );
}

function TileDropSquares({ tileId, center }: { tileId: string; center: boolean }) {
  const { hoverTarget } = useEditLayout();
  return (
    <div className="sink-tile-drop-zones">
      {zones
        .filter(({ zone }) => center || zone !== 'center')
        .map(({ zone, x, y, icon }) => {
          const hot =
            hoverTarget?.kind === 'tile' &&
            hoverTarget.tileId === tileId &&
            hoverTarget.zone === zone;
          return (
            <div
              key={zone}
              data-layout-zone={zone}
              className="sink-tile-drop-square"
              data-drop-hot={hot || undefined}
              style={{
                gridColumn: x,
                gridRow: y,
              }}
            >
              {icon ? <SinkIcon icon={icon} size={18} color="currentColor" /> : 'Tab'}
            </div>
          );
        })}
    </div>
  );
}

function MainEdgeBar({ edge }: { edge: MainEdge }) {
  const { hoverTarget } = useEditLayout();
  const horizontal = edge === 'top' || edge === 'bottom';
  const hot = hoverTarget?.kind === 'main-edge' && hoverTarget.edge === edge;
  return (
    <div
      aria-hidden="true"
      data-layout-main-edge={edge}
      style={{
        position: 'absolute',
        [edge]: 0,
        zIndex: 18,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        ...(horizontal
          ? { left: '12%', right: '12%', height: 18 }
          : { top: '12%', bottom: '12%', width: 18 }),
      }}
    >
      <span
        style={{
          pointerEvents: 'none',
          width: horizontal ? '100%' : 4,
          height: horizontal ? 4 : '100%',
          borderRadius: 2,
          background: hot ? 'var(--accent)' : 'var(--outline-dash)',
        }}
      />
    </div>
  );
}

function HiddenTileCard({
  tile,
  label,
  icon,
}: {
  tile: TileNode;
  label: string;
  icon: SinkIconName;
}) {
  const edit = useEditLayout();
  const openOptions = (x: number, y: number) =>
    edit.openOptionsMenu({
      itemId: tile.section.activeItemId,
      tileId: tile.id,
      sectionId: tile.section.id,
      anchorX: x,
      anchorY: y,
    });

  return (
    <div
      className="sink-hidden-tile-card"
      aria-label={`${label}, hidden`}
      onPointerDown={(event) => edit.startTileDrag(event, tile.id, label, icon)}
      onContextMenu={(event) => {
        event.preventDefault();
        openOptions(event.clientX, event.clientY);
      }}
    >
      <span className="sink-hidden-tile-status">
        <SinkPill kind="status" icon="eyeOff" label="Hidden" />
      </span>
      <span className="sink-hidden-tile-label">
        <SinkIcon icon={icon} size={20} color="currentColor" />
        <span>{label}</span>
      </span>
      <span className="sink-hidden-tile-options" onPointerDown={(event) => event.stopPropagation()}>
        <SinkIconButton
          icon="more"
          size="M"
          surface="composer"
          active
          label={`${label} options`}
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            openOptions(rect.right - 220, rect.bottom + 6);
          }}
        />
      </span>
    </div>
  );
}

/** The main area's Tiles, placed by Dockview. Sink's layout stays the saved record. */
function toDockNode(node: TileTreeNode, weight: number, showHidden: boolean): DockNode {
  if (node.kind === 'tile') {
    return {
      kind: 'leaf',
      id: node.id,
      visible: node.visible || showHidden,
      weight,
      minWidth: ICON_FOOTPRINT,
      minHeight: ICON_FOOTPRINT,
    };
  }
  return {
    kind: 'branch',
    id: node.id,
    direction: node.direction,
    weight,
    children: node.children.map((child, idx) =>
      toDockNode(child, shownWeights(node, showHidden)[idx], showHidden),
    ),
  };
}

/**
 * Each child's share of a row or column. Shown children use the sizes chosen while exactly they were shown, if
 * there are any. Otherwise a hidden child's space goes to the last shown child (decided 2026-12-04). Hidden
 * children keep their own share, for when they come back.
 */
function shownWeights(node: SplitNode, showHidden: boolean): number[] {
  const base = node.children.map((_, idx) => node.weights[idx] || 1);
  if (showHidden) return base;
  const shown = node.children.flatMap((child, idx) => (hasVisibleTile(child) ? [idx] : []));
  if (!shown.length) return base;
  const saved = node.visibleWeights;
  const savedIds = saved ? Object.keys(saved) : [];
  const total = base.reduce((sum, w) => sum + w, 0);
  // Exactly the children that were shown when the user resized: their sizes as left.
  if (
    saved &&
    savedIds.length === shown.length &&
    shown.every((idx) => Object.hasOwn(saved, node.children[idx].id))
  ) {
    const savedTotal = shown.reduce((sum, idx) => sum + saved[node.children[idx].id], 0) || 1;
    return base.map((w, idx) =>
      shown.includes(idx) ? (saved[node.children[idx].id] / savedTotal) * total : w,
    );
  }
  // More are shown now: the ones resized back then share their own room the way they were left.
  if (saved && savedIds.every((id) => shown.some((idx) => node.children[idx].id === id))) {
    const keys = node.children.flatMap((child, idx) =>
      Object.hasOwn(saved, child.id) ? [idx] : [],
    );
    const room = keys.reduce((sum, idx) => sum + base[idx], 0);
    const savedTotal = keys.reduce((sum, idx) => sum + saved[node.children[idx].id], 0) || 1;
    for (const idx of keys) base[idx] = (saved[node.children[idx].id] / savedTotal) * room;
  }
  if (shown.length === node.children.length) return base;
  // A hidden child's space goes to the last shown child.
  const last = shown[shown.length - 1];
  const hiddenTotal = base.reduce((sum, w, idx) => (shown.includes(idx) ? sum : sum + w), 0);
  return base.map((w, idx) => (idx === last ? w + hiddenTotal : w));
}

function splitWeights(
  node: TileTreeNode | null,
  sizes: Map<string, number>,
  showHidden: boolean,
  out: { splitId: string; weights: Record<string, number>; shown?: string[] }[] = [],
) {
  if (!node || node.kind === 'tile') return out;
  const weights: Record<string, number> = {};
  for (const child of node.children) {
    const size = sizes.get(child.id);
    if (size && size > 0) weights[child.id] = size;
  }
  // With some children hidden, only the shown ones were resized; the hidden ones keep their size.
  const shown = showHidden
    ? undefined
    : node.children.filter(hasVisibleTile).map((child) => child.id);
  if (Object.keys(weights).length === node.children.length)
    out.push({ splitId: node.id, weights, shown });
  for (const child of node.children) splitWeights(child, sizes, showHidden, out);
  return out;
}

/** Each shown Tile's painted inset: the outer insets at the main area's edges, 3 px on each side of a shared edge. */
function tileInsets(
  node: TileTreeNode,
  insets: TileInsets,
  showHidden: boolean,
  out = new Map<string, TileInsets>(),
) {
  if (node.kind === 'tile') {
    out.set(node.id, insets);
    return out;
  }
  const shown = node.children.filter((child) => showHidden || hasVisibleTile(child));
  const row = node.direction === 'row';
  shown.forEach((child, index) => {
    const before = index > 0;
    const after = index < shown.length - 1;
    tileInsets(
      child,
      row
        ? { ...insets, left: before ? 3 : insets.left, right: after ? 3 : insets.right }
        : { ...insets, top: before ? 3 : insets.top, bottom: after ? 3 : insets.bottom },
      showHidden,
      out,
    );
  });
  return out;
}

export function TileTree({ insets }: { insets: TileInsets }) {
  const edit = useEditLayout();
  const tree = edit.layout.mainTiles;
  const visible = tree && (edit.isEditMode || hasVisibleTile(tree));
  const canDrop =
    edit.dragItem && !(edit.dragItem.kind === 'panel' && isSpacerId(edit.dragItem.itemId));
  const { isEditMode } = edit;
  const root = useMemo(() => (tree ? toDockNode(tree, 1, isEditMode) : null), [tree, isEditMode]);
  const tiles = useMemo(
    () => new Map(tree ? listAllTiles(tree).map((tile) => [tile.id, tile]) : []),
    [tree],
  );
  const { top, right, bottom, left } = insets;
  const insetsById = useMemo(
    () =>
      tree
        ? tileInsets(tree, { top, right, bottom, left }, isEditMode)
        : new Map<string, TileInsets>(),
    [tree, isEditMode, top, right, bottom, left],
  );
  const renderLeaf = useCallback(
    (tileId: string) => {
      const tile = tiles.get(tileId);
      // A hidden Tile draws nothing unless Edit Layout mode shows it in its place.
      return tile && (tile.visible || isEditMode) ? (
        <TileLeaf tile={tile} insets={insetsById.get(tileId) ?? insets} />
      ) : null;
    },
    [tiles, isEditMode, insetsById, insets],
  );
  const { commitLiveLayout } = edit;
  const onResizeEnd = useCallback(
    (sizes: Map<string, number>) => {
      commitLiveLayout((layout) =>
        splitWeights(layout.mainTiles, sizes, isEditMode).reduce(
          (next, { splitId, weights, shown }) =>
            updateSplitWeightsByIds(next, splitId, weights, shown),
          layout,
        ),
      );
    },
    [commitLiveLayout, isEditMode],
  );

  return (
    <div
      data-sink-main-area="true"
      style={{
        position: 'relative',
        flex: 1,
        display: 'flex',
        minWidth: 0,
        minHeight: 0,
        overflow: 'hidden',
        background: 'var(--surface-0)',
      }}
    >
      <div style={{ flex: 1, display: visible ? 'flex' : 'none', minWidth: 0, minHeight: 0 }}>
        <DockGrid
          root={root}
          renderLeaf={renderLeaf}
          onResizeEnd={onResizeEnd}
          label="Main area"
          rebuildKey={isEditMode ? 'edit' : 'use'}
          sashLabel="Resize tiles"
        />
      </div>
      {canDrop && edit.dragPointer?.inMain
        ? (['top', 'bottom', 'left', 'right'] as const).map((edge) => (
            <MainEdgeBar key={edge} edge={edge} />
          ))
        : null}
    </div>
  );
}
