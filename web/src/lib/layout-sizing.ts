import {
  CONTAINER_CONSTRAINTS,
  PANEL_REGISTRY,
  getSectionTree,
  isPanelId,
  isSpacerId,
  type ContainerId,
  type LayoutContainerState,
  type LayoutSection,
  type LayoutState,
  type SectionTree,
  type TileTreeNode,
  type ViewportSize,
} from '@sink/shared';

/** A Panel's icon button, the gap between icons in a section, and the margin around them (CSS pixels). */
export const ICON_SIZE = 37;
export const ICON_GAP = 4;
export const ICON_MARGIN = 4;
/** The room one icon takes with its margin: 45. */
export const ICON_FOOTPRINT = ICON_SIZE + 2 * ICON_MARGIN;
export const EDIT_SPACER_MINIMUM = 12;
// As space allows, the two Tile surfaces leave a painted inset along their shared edge.
const DIVIDER_ROOM = 6;
/**
 * The show/hide buttons while there is no top row (a browser tab with the Top Bar Off): in the window's top-left corner,
 * as far from the left as the Sidebar's content. What lies under them (Sidebar or main area) leaves room. In the top
 * row they stand as title-strip.ts says.
 */
const CONTROL_SIZE = 30;
const CONTROL_GAP = 4;
export const CONTAINER_CONTROLS = { left: 16, top: 15 };
export const CONTROL_STEP = {
  size: CONTROL_SIZE,
  gap: CONTROL_GAP,
  step: CONTROL_SIZE + CONTROL_GAP,
};
/** The room the Sidebar leaves above its first section: a little less than the buttons, as each section has a margin. */
export const SIDEBAR_CONTROLS_ROOM = 28;
/** The room above the main area while the Top Bar is Off and the Sidebar hidden. */
export const MAIN_CONTROLS_ROOM = 38;

/** Sink's top row (title-strip.ts): the Top Bar stands in it, across the window, and everything else starts under it. */
export interface TopRow {
  /** From the frame's top edge to the bottom of the row. */
  under: number;
  /** What the Top Bar leaves free at its ends: the window's buttons, the show/hide buttons, the browser's menu. */
  left: number;
  right: number;
}
/** Room for the controls a Panel shows in place in Edit Layout mode (Edit Layout's three buttons). */
export const EDIT_LAYOUT_CONTROLS_WIDTH = 232;
export const EDIT_LAYOUT_CONTROLS_HEIGHT = 44;
export const CHROME_REOPEN_ROOM = 4;
/**
 * In a Top Bar or Bottom Bar, the widest any Panel's own width gets before someone resizes it. A row of names or buttons
 * (Breadcrumb, View) may take half of the bar, so names aren't cut beside free space, and some of it always stays to
 * move the window by.
 */
const BAR_OWN_WIDTH_MAX = 384;
const takesHalf = (item: string) => isPanelId(item) && Boolean(PANEL_REGISTRY[item].chromePanel);
export const barWidthLimit = (item: string): string | number =>
  takesHalf(item) ? `max(${BAR_OWN_WIDTH_MAX}px, 50%)` : BAR_OWN_WIDTH_MAX;
export const barWidthLimitIn = (item: string, barWidth: number): number =>
  takesHalf(item) ? Math.max(BAR_OWN_WIDTH_MAX, barWidth / 2) : BAR_OWN_WIDTH_MAX;
/** A Panel shown as an icon opens again only once its place is this much bigger than its minimum (no flicker). */
export const PANEL_COLLAPSE_HYSTERESIS_PX = 24;

export function shouldCollapsePanel(
  size: ViewportSize | number,
  minimum: ViewportSize | number,
  collapsed: boolean,
  reopenRoom = PANEL_COLLAPSE_HYSTERESIS_PX,
): boolean {
  const extra = collapsed ? reopenRoom : 0;
  if (typeof size === 'number' && typeof minimum === 'number') return size < minimum + extra;
  if (typeof size === 'number' || typeof minimum === 'number') return false;
  return size.width < minimum.width + extra || size.height < minimum.height + extra;
}

/** A Panel that has one size (Settings, Edit Layout…): a single button, or one that shows its own controls in place
 *  in Edit Layout mode. */
export function hasOneSize(id: unknown): boolean {
  return (
    isPanelId(id) && Boolean(PANEL_REGISTRY[id].iconOnly || PANEL_REGISTRY[id].inlineEditControls)
  );
}

/** Smallest extent that still leaves a usable place for each visible Tile's icons. */
export function tileMinimum(
  node: TileTreeNode,
  axis: 'row' | 'column',
  showHidden: boolean,
): number {
  if (node.kind === 'tile') return node.visible || showHidden ? ICON_FOOTPRINT : 0;
  const sizes = node.children.map((child) => tileMinimum(child, axis, showHidden)).filter(Boolean);
  if (!sizes.length) return 0;
  if (node.direction !== axis) return Math.max(...sizes);
  return sizes.reduce((total, size) => total + size) + DIVIDER_ROOM * (sizes.length - 1);
}

export function sectionMinimum(
  tree: SectionTree | undefined,
  sections: ReadonlyMap<string, LayoutSection>,
  axis: 'row' | 'column',
  roomForEditControls = false,
  spacerMinimum = 0,
): number {
  if (!tree) return 0;
  if (typeof tree === 'string') {
    const section = sections.get(tree);
    if (!section) return 0;
    if (isSpacerId(section.items[0])) return spacerMinimum;
    if (
      roomForEditControls &&
      axis === 'row' &&
      section.items.length === 1 &&
      isPanelId(section.items[0]) &&
      PANEL_REGISTRY[section.items[0]].inlineEditControls
    ) {
      return EDIT_LAYOUT_CONTROLS_WIDTH;
    }
    return ICON_FOOTPRINT;
  }
  const sizes = tree.children.map((child) =>
    sectionMinimum(child, sections, axis, roomForEditControls, spacerMinimum),
  );
  return tree.direction === axis
    ? sizes.reduce((total, size) => total + size, 0)
    : Math.max(0, ...sizes);
}

/** What a Container's sections need with every Panel shown as an icon. */
export function iconsMinimum(
  container: LayoutContainerState,
  axis: 'row' | 'column',
  editing = false,
): number {
  return sectionMinimum(
    getSectionTree(container),
    new Map(container.sections.map((section) => [section.id, section])),
    axis,
    editing && container.direction === 'row',
    editing ? EDIT_SPACER_MINIMUM : 0,
  );
}

/**
 * Whether a Sidebar or Right Bar of this inner width may be all icons because of its own width: not even one of its
 * Panels fits across it. The room a Panel needs to open again counts too, so the icons stay put until it does.
 */
export function narrowForPanels(container: LayoutContainerState, width: number): boolean {
  const widths = container.sections
    .flatMap((section) => section.items)
    .flatMap((id) => (isPanelId(id) && !hasOneSize(id) ? [PANEL_REGISTRY[id].minWidth] : []));
  return widths.length > 0 && width < Math.min(...widths) + PANEL_COLLAPSE_HYSTERESIS_PX;
}

export function containerMinimum(
  container: LayoutContainerState,
  axis: 'row' | 'column',
  editing = false,
): number {
  return Math.max(
    container.direction === axis ? 0 : CONTAINER_CONSTRAINTS[container.id].minSize,
    iconsMinimum(container, axis, editing),
  );
}

export function fitWorkspace(
  layout: LayoutState,
  viewport: ViewportSize,
  shown: (id: ContainerId) => boolean,
  /** The top row, or, without one, what the show/hide buttons lie over. */
  controls: { host: 'sidebar' | 'main' | null; row?: TopRow | null },
  popupFloor: ViewportSize = { width: 0, height: 0 },
  editing = false,
  frame: { left: number; right: number; sidePadding: number } = {
    left: 0,
    right: 0,
    sidePadding: 0,
  },
) {
  const bars = layout.containers;
  const floor = (id: ContainerId, axis: 'row' | 'column') =>
    shown(id) ? containerMinimum(bars[id], axis, editing) : 0;
  const areaFloor = (axis: 'row' | 'column') =>
    layout.mainTiles ? tileMinimum(layout.mainTiles, axis, editing) : 0;
  const { host, row = null } = controls;
  const sidebarControls = host === 'sidebar' ? SIDEBAR_CONTROLS_ROOM : 0;
  const mainControls = host === 'main' ? MAIN_CONTROLS_ROOM : 0;
  const centerWidth = Math.max(
    areaFloor('row'),
    floor('bottomBar', 'row') + (shown('bottomBar') ? frame.left + frame.right : 0),
    ICON_FOOTPRINT,
    popupFloor.width,
  );
  const centerHeight = Math.max(areaFloor('column'), ICON_FOOTPRINT, popupFloor.height);
  const sidebarFloor = floor('sidebar', 'row');
  const rightFloor = floor('rightBar', 'row');
  const topFloor = floor('topBar', 'column');
  const bottomFloor = floor('bottomBar', 'column');
  const sides = sidebarFloor + centerWidth + rightFloor;
  const minWidth = shown('topBar')
    ? Math.max(sides, floor('topBar', 'row') + (row ? row.left + row.right : 0))
    : sides;
  const sideHeight = Math.max(
    floor('sidebar', 'column') +
      (shown('sidebar') ? sidebarControls : 0) +
      (shown('sidebar') ? frame.sidePadding : 0),
    floor('rightBar', 'column') + (shown('rightBar') ? frame.sidePadding : 0),
  );
  const minHeight =
    (shown('topBar') ? topFloor : (row?.under ?? 0)) +
    Math.max(sideHeight, centerHeight + bottomFloor + mainControls);
  const width = Math.max(viewport.width, minWidth);
  const height = Math.max(viewport.height, minHeight);
  const fitPair = (a: ContainerId, b: ContainerId, lowA: number, lowB: number, room: number) => {
    const sizeA = shown(a) ? Math.max(lowA, bars[a].size) : 0;
    const sizeB = shown(b) ? Math.max(lowB, bars[b].size) : 0;
    const excess = Math.max(0, sizeA + sizeB - room);
    const shrinkable = sizeA - lowA + sizeB - lowB;
    const scale = shrinkable > 0 ? Math.max(0, 1 - excess / shrinkable) : 1;
    return [lowA + (sizeA - lowA) * scale, lowB + (sizeB - lowB) * scale];
  };
  const [sidebar, rightBar] = fitPair(
    'sidebar',
    'rightBar',
    sidebarFloor,
    rightFloor,
    width - centerWidth,
  );
  const [fairTopBar, bottomBar] = fitPair(
    'topBar',
    'bottomBar',
    topFloor,
    bottomFloor,
    height - mainControls - centerHeight,
  );
  const topBarLimit = height - Math.max(sideHeight, mainControls + centerHeight + bottomBar);
  const topBar = Math.min(fairTopBar, topBarLimit);
  const limits = {
    sidebar: width - centerWidth - rightBar,
    rightBar: width - centerWidth - sidebar,
    topBar: topBarLimit,
    bottomBar: height - mainControls - centerHeight - topBar,
  };
  return {
    width,
    height,
    fits: width === viewport.width && height === viewport.height,
    sizes: { sidebar, rightBar, topBar, bottomBar },
    limits,
  };
}

export function sectionFlex(section: LayoutSection, axis: 'row' | 'column', isEditMode: boolean) {
  const first = section.items[0];
  if (isSpacerId(first)) {
    // A Spacer always fills the room left over, sharing it with other Spacers by weight.
    return `${section.weight || 1} 1 ${isEditMode ? EDIT_SPACER_MINIMUM : 0}px`;
  }
  if (section.weight > 0) return `${section.weight} 1 0px`;
  if (section.fixedSize !== undefined) return `0 1 ${section.fixedSize}px`;
  // A lone button Panel in a Sidebar or Right Bar keeps room for its options in Edit Layout mode.
  if (
    axis === 'column' &&
    isEditMode &&
    section.items.length === 1 &&
    isPanelId(first) &&
    PANEL_REGISTRY[first].iconOnly
  ) {
    return '0 1 57px';
  }
  if (
    axis === 'row' &&
    isPanelId(first) &&
    (PANEL_REGISTRY[first].chromePanel || PANEL_REGISTRY[first].iconOnly)
  ) {
    return '0 1 auto';
  }
  return `0 1 ${ICON_FOOTPRINT}px`;
}

// ---- Section trees: how big a part of a Container or Floating is ----------------------------------------------

type Axis = 'row' | 'column';

export function leafIds(node: SectionTree): string[] {
  return typeof node === 'string' ? [node] : node.children.flatMap(leafIds);
}

export function sectionWeight(
  tree: SectionTree,
  axis: Axis,
  sections: ReadonlyMap<string, LayoutSection>,
): number {
  if (typeof tree === 'string') {
    const section = sections.get(tree);
    if (!section) return 0;
    return isSpacerId(section.items[0]) ? section.weight || 1 : section.weight;
  }
  const weights = tree.children.map((child) => sectionWeight(child, axis, sections));
  return tree.direction === axis
    ? weights.reduce((sum, weight) => sum + weight, 0)
    : Math.max(0, ...weights);
}

export function leafAxes(
  tree: SectionTree,
  axis: Axis,
  out = new Map<string, Axis>(),
): Map<string, Axis> {
  if (typeof tree === 'string') out.set(tree, axis);
  else for (const child of tree.children) leafAxes(child, tree.direction, out);
  return out;
}

/**
 * How tall a section of one-size Panels (Settings, Edit Layout…) has to be in a Sidebar or Right Bar so its
 * shown Panel fits in full: the tallest Panel, the frame around it, and the tab row when it has tabs.
 */
function ownColumnExtent(section: LayoutSection, editing: boolean, width?: number): number {
  const oneSize = section.items.every(hasOneSize);
  // Other Panels show as icons at this size, the same in and out of Edit Layout mode: icons, their margin, and the
  // gap to the next section.
  // One-size Panels show all at once, at one size in and out of Edit Layout mode, as many to a row as the section's width
  // holds. A narrow section wraps them into more rows and is as tall as they need, so none is cut off.
  const perRow =
    width === undefined
      ? section.items.length
      : Math.max(1, Math.floor((width - 2 * ICON_MARGIN + ICON_GAP) / (ICON_SIZE + ICON_GAP)));
  const rows = Math.ceil(section.items.length / perRow);
  // On one row, Edit Layout's height is the height of its three buttons, so they fit when Edit Layout mode starts
  // and nothing moves.
  const first =
    rows === 1 && oneSize
      ? Math.max(
          ...section.items.map((id) =>
            isPanelId(id) && PANEL_REGISTRY[id].inlineEditControls
              ? EDIT_LAYOUT_CONTROLS_HEIGHT
              : ICON_SIZE,
          ),
        )
      : ICON_SIZE;
  // The margin above and below the icons (4 each). Wrapped rows keep 4 more, for the row the measured width may
  // not hold. One row needs no more: its icons sit 4 from the section's bottom like from every other edge (owner,
  // 2026-12-05: the Settings icon sat one step too far from the Sidebar's bottom).
  return first + (rows - 1) * (ICON_SIZE + ICON_GAP) + (rows > 1 ? 12 : 8);
}

/** How wide each section is in a Sidebar or Right Bar of the given inner width: side by side they share it. */
export function leafWidths(
  tree: SectionTree,
  width: number,
  sections: ReadonlyMap<string, LayoutSection>,
  out = new Map<string, number>(),
): Map<string, number> {
  if (typeof tree === 'string') {
    out.set(tree, width);
    return out;
  }
  if (tree.direction === 'column') {
    for (const child of tree.children) leafWidths(child, width, sections, out);
    return out;
  }
  const share = (node: SectionTree): number =>
    typeof node === 'string' ? (sections.get(node)?.shareWeight ?? 1) : 1;
  const total = tree.children.reduce((sum, child) => sum + share(child), 0) || 1;
  for (const child of tree.children)
    leafWidths(child, (width * share(child)) / total, sections, out);
  return out;
}

/** How long a part of the tree is along `dir`, when its size is set (not filling or sharing room). */
export function extentAlong(
  tree: SectionTree,
  dir: Axis,
  containerAxis: Axis,
  sections: ReadonlyMap<string, LayoutSection>,
  editing: boolean,
  widths?: ReadonlyMap<string, number>,
): number | undefined {
  if (typeof tree === 'string') {
    const section = sections.get(tree);
    if (!section || isSpacerId(section.items[0]) || section.weight > 0 || dir !== containerAxis)
      return undefined;
    return (
      section.fixedSize ??
      (containerAxis === 'column'
        ? ownColumnExtent(section, editing, widths?.get(tree))
        : ICON_FOOTPRINT)
    );
  }
  const parts = tree.children.map((child) =>
    extentAlong(child, dir, containerAxis, sections, editing, widths),
  );
  if (tree.direction === dir)
    return parts.every((part) => part !== undefined)
      ? parts.reduce<number>((sum, part) => sum + (part ?? 0), 0)
      : undefined;
  // Across: as long as the longest part; a part that fills makes the whole fill.
  if (tree.children.some((child) => fillsAlong(child, dir, sections, tree.direction)))
    return undefined;
  const known = parts.filter((part): part is number => part !== undefined);
  return known.length ? Math.max(...known) : undefined;
}

/**
 * Whether a part of the tree takes the room left over along `dir`. A Panel section with a weight fills along the
 * Container; a Spacer fills only along the line it sits in, so a Spacer beside a section never makes it taller.
 */
export function fillsAlong(
  tree: SectionTree,
  dir: Axis,
  sections: ReadonlyMap<string, LayoutSection>,
  parent: Axis = dir,
): boolean {
  if (typeof tree === 'string') {
    const section = sections.get(tree);
    if (!section) return false;
    if (isSpacerId(section.items[0])) return parent === dir;
    return section.weight > 0;
  }
  return tree.children.some((child) => fillsAlong(child, dir, sections, tree.direction));
}
