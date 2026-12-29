// A Sidebar or Right Bar's sections as a Dockview grid. The size rules come from the screen's layout code.
import { isSpacerId, type LayoutSection, type SectionTree } from '@sink/shared';
import { ICON_FOOTPRINT, extentAlong, fillsAlong } from '../../../lib/layout-sizing';
import type { DockNode } from './DockGrid';

type Axis = 'row' | 'column';

/**
 * A Sidebar or Right Bar section tree as a Dockview grid, the same in and out of Edit Layout mode.
 * Along the Container (top to bottom) a section has its own size or fills the room; sections side by side across
 * the Container share the room evenly unless resized by hand. When nothing fills, the room left over stays empty at
 * the far end.
 */
export function toDockNode(
  tree: SectionTree,
  parent: Axis,
  containerAxis: Axis,
  sections: ReadonlyMap<string, LayoutSection>,
  editing: boolean,
  widths: ReadonlyMap<string, number> | undefined,
  path = 'r',
): DockNode {
  const own = extentAlong(tree, parent, containerAxis, sections, editing, widths);
  if (typeof tree !== 'string') {
    const children = tree.children.map((child, idx) =>
      toDockNode(child, tree.direction, containerAxis, sections, editing, widths, `${path}.${idx}`),
    );
    const weight = children.reduce(
      (sum, child) => sum + (child.fixed === undefined ? child.weight : 0),
      0,
    );
    return {
      kind: 'branch',
      id: `split:${path}`,
      direction: tree.direction,
      weight: weight || 1,
      fixed: own,
      children,
    };
  }
  const section = sections.get(tree);
  const row = parent === 'row';
  const base = {
    kind: 'leaf' as const,
    id: tree,
    visible: true,
    minWidth: ICON_FOOTPRINT,
    minHeight: ICON_FOOTPRINT,
  };
  const along = (min: number, max?: number) =>
    row ? { minWidth: min, maxWidth: max } : { minHeight: min, maxHeight: max };
  if (!section) return { ...base, weight: 1 };
  if (isSpacerId(section.items[0])) {
    // A Spacer always fills the room left over.
    // The same in and out of Edit Layout mode, so nothing moves when the mode changes.
    // Beside other sections across the Container it shares the room like they do, so a hand resize (shareWeight) holds.
    const weight = parent !== containerAxis ? (section.shareWeight ?? 1) : section.weight || 1;
    return { ...base, weight, ...(row ? { minHeight: 0 } : { minWidth: 0 }), ...along(0) };
  }
  // Across the Container: an even share unless resized by hand.
  if (parent !== containerAxis) return { ...base, weight: section.shareWeight ?? 1 };
  if (section.weight > 0) return { ...base, weight: section.weight };
  const extent = own ?? ICON_FOOTPRINT;
  return { ...base, weight: 0, fixed: extent, ...(editing ? {} : along(extent, extent)) };
}

/** With nothing that fills along the Container, an empty end piece takes the room left over. */
export function withEnd(
  node: DockNode,
  containerAxis: Axis,
  tree: SectionTree,
  sections: ReadonlyMap<string, LayoutSection>,
): DockNode {
  if (fillsAlong(tree, containerAxis, sections)) return node;
  const end: DockNode = {
    kind: 'leaf',
    id: END_PIECE,
    visible: true,
    weight: 1,
    minWidth: 0,
    minHeight: 0,
  };
  if (node.kind === 'branch' && node.direction === containerAxis)
    return { ...node, children: [...node.children, end] };
  return {
    kind: 'branch',
    id: 'split:end',
    direction: containerAxis,
    weight: 1,
    children: [node, end],
  };
}
const END_PIECE = '__end';
