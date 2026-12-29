// A new layout, and reading a saved one: check, repair, migrate from older versions, reset.
import {
  CONTAINER_CONSTRAINTS,
  CONTAINER_IDS,
  CONTAINER_LABELS,
  type ContainerId,
  FLOATING_Z_BASE,
  FLOATING_Z_MAX,
  type FloatingWindow,
  isActivePanelId,
  isPanelId,
  isPlaceableItemId,
  isSpacerId,
  type LastPanelPlace,
  type LayoutContainerState,
  type LayoutSection,
  type LayoutState,
  type MainEdge,
  type MigrateLayoutResult,
  MIN_FLOATING_SIZE,
  nextId,
  type PanelId,
  type PlaceableItemId,
  type SectionAlign,
  type SectionAlignEdge,
  type SectionDropTarget,
  type SectionTree,
  type SpacerId,
  type SplitNode,
  type TileNode,
  type TileTreeNode,
} from './types.js';
import { PANEL_REGISTRY } from './panels.js';

// ----------------------------------------------------------------------------
// Default Layout
// ----------------------------------------------------------------------------

export function createDefaultLayoutState(): LayoutState {
  return {
    version: 2,
    containers: {
      sidebar: {
        id: 'sidebar',
        enabled: true,
        canHide: true,
        autoHide: false,
        visible: true,
        size: CONTAINER_CONSTRAINTS.sidebar.defaultSize,
        direction: 'column',
        sections: [
          {
            id: 'sec-sidebar-projects',
            items: ['projects-sessions', 'file-explorer', 'git'],
            activeItemId: 'projects-sessions',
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
      topBar: {
        id: 'topBar',
        enabled: true,
        canHide: false,
        autoHide: false,
        visible: true,
        size: CONTAINER_CONSTRAINTS.topBar.defaultSize,
        direction: 'row',
        sections: [
          {
            id: 'sec-top-breadcrumb',
            items: ['breadcrumb'],
            activeItemId: 'breadcrumb',
            weight: 0,
          },
          {
            id: 'sec-top-spacer',
            items: ['spacer:top-default'],
            activeItemId: 'spacer:top-default',
            weight: 1,
          },
          {
            id: 'sec-top-transfers',
            items: ['transfers'],
            activeItemId: 'transfers',
            weight: 0,
          },
          {
            id: 'sec-top-view',
            items: ['view'],
            activeItemId: 'view',
            weight: 0,
          },
          {
            id: 'sec-top-edit-layout',
            items: ['edit-layout'],
            activeItemId: 'edit-layout',
            weight: 0,
          },
        ],
      },
      rightBar: {
        id: 'rightBar',
        enabled: false,
        canHide: true,
        autoHide: false,
        visible: false,
        size: CONTAINER_CONSTRAINTS.rightBar.defaultSize,
        direction: 'column',
        sections: [],
      },
      bottomBar: {
        id: 'bottomBar',
        enabled: false,
        canHide: true,
        autoHide: false,
        visible: false,
        size: CONTAINER_CONSTRAINTS.bottomBar.defaultSize,
        direction: 'row',
        sections: [],
      },
    },
    mainTiles: {
      kind: 'split',
      id: 'split-main-row',
      direction: 'row',
      weights: [1 / 3, 1 / 3, 1 / 3],
      children: [
        {
          kind: 'tile',
          id: 'tile-code-editor',
          visible: false,
          section: {
            id: 'sec-tile-code-editor',
            items: ['code-editor'],
            activeItemId: 'code-editor',
            weight: 1,
          },
        },
        {
          kind: 'split',
          id: 'split-main-col',
          direction: 'column',
          weights: [0.68, 0.32],
          children: [
            {
              kind: 'tile',
              id: 'tile-chat',
              visible: true,
              section: {
                id: 'sec-tile-chat',
                items: ['chat'],
                activeItemId: 'chat',
                weight: 1,
              },
            },
            {
              kind: 'tile',
              id: 'tile-terminal',
              visible: false,
              section: {
                id: 'sec-tile-terminal',
                items: ['terminal'],
                activeItemId: 'terminal',
                weight: 1,
              },
            },
          ],
        },
        {
          kind: 'tile',
          id: 'tile-preview',
          visible: false,
          section: {
            id: 'sec-tile-preview',
            items: ['preview'],
            activeItemId: 'preview',
            weight: 1,
          },
        },
      ],
    },
    // Files waits in its own Floating; its View entry shows and hides it (SINK-WEB.md "Files Panel").
    floatings: [
      {
        id: 'floating-files',
        createdAt: 0,
        x: 96,
        y: 72,
        width: PANEL_REGISTRY.files.defaultFloatingWidth,
        height: PANEL_REGISTRY.files.defaultFloatingHeight,
        zIndex: FLOATING_Z_BASE,
        visible: false,
        direction: 'column',
        sections: [
          { id: 'sec-floating-files', items: ['files'], activeItemId: 'files', weight: 1 },
        ],
      },
    ],
    popupSizes: {},
    lastPlace: {},
    hideContainerToggleButtons: false,
    activeProjectId: null,
    activeSessionId: null,
    expandedProjectIds: [],
    expandedHarnessGroups: [],
  };
}

// ----------------------------------------------------------------------------
// Internal Helpers (Cloning, Weights, Clamping, Normalization)
// ----------------------------------------------------------------------------

export function clamp(n: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(max, Math.max(min, n));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cloneSection(section: LayoutSection): LayoutSection {
  return {
    id: section.id,
    items: [...section.items],
    activeItemId: section.activeItemId,
    weight: section.weight,
    ...(section.spacerSize !== undefined ? { spacerSize: section.spacerSize } : {}),
    ...(section.fixedSize !== undefined ? { fixedSize: section.fixedSize } : {}),
    ...(section.compactView ? { compactView: true } : {}),
    ...(section.shareWeight !== undefined ? { shareWeight: section.shareWeight } : {}),
    ...(section.align ? { align: { ...section.align } } : {}),
  };
}

export function cloneTileTree(node: TileTreeNode | null): TileTreeNode | null {
  if (!node) return null;
  if (node.kind === 'tile') {
    return {
      kind: 'tile',
      id: node.id,
      visible: node.visible,
      section: cloneSection(node.section),
    };
  }
  return {
    kind: 'split',
    id: node.id,
    direction: node.direction,
    children: node.children.map((child) => cloneTileTree(child)!),
    weights: [...node.weights],
    ...(node.visibleWeights ? { visibleWeights: { ...node.visibleWeights } } : {}),
  };
}

function cloneFloating(floating: FloatingWindow): FloatingWindow {
  return {
    id: floating.id,
    createdAt: floating.createdAt,
    x: floating.x,
    y: floating.y,
    width: floating.width,
    height: floating.height,
    zIndex: floating.zIndex,
    visible: floating.visible,
    direction: floating.direction,
    sections: floating.sections.map(cloneSection),
    ...(floating.sectionTree ? { sectionTree: floating.sectionTree } : {}),
  };
}

export function cloneLayoutState(layout: LayoutState): LayoutState {
  const popupSizes: Partial<Record<PanelId, { width: number; height: number }>> = {};
  for (const [k, v] of Object.entries(layout.popupSizes ?? {})) {
    if (isPanelId(k) && v) {
      popupSizes[k] = { width: v.width, height: v.height };
    }
  }
  const lastPlace: Partial<Record<PanelId, LastPanelPlace>> = {};
  for (const [k, v] of Object.entries(layout.lastPlace ?? {})) {
    if (isPanelId(k) && v) {
      lastPlace[k] = { ...v };
    }
  }
  return {
    version: 2,
    containers: {
      sidebar: {
        ...layout.containers.sidebar,
        sections: layout.containers.sidebar.sections.map(cloneSection),
      },
      rightBar: {
        ...layout.containers.rightBar,
        sections: layout.containers.rightBar.sections.map(cloneSection),
      },
      topBar: {
        ...layout.containers.topBar,
        sections: layout.containers.topBar.sections.map(cloneSection),
      },
      bottomBar: {
        ...layout.containers.bottomBar,
        sections: layout.containers.bottomBar.sections.map(cloneSection),
      },
    },
    mainTiles: cloneTileTree(layout.mainTiles),
    floatings: layout.floatings.map(cloneFloating),
    popupSizes,
    lastPlace,
    hideContainerToggleButtons: Boolean(layout.hideContainerToggleButtons),
    activeProjectId: layout.activeProjectId ?? null,
    activeSessionId: layout.activeSessionId ?? null,
    expandedProjectIds: [...layout.expandedProjectIds],
    expandedHarnessGroups: [...layout.expandedHarnessGroups],
    ...(layout.updatedAt !== undefined ? { updatedAt: layout.updatedAt } : {}),
    ...(layout.revision !== undefined ? { revision: layout.revision } : {}),
    ...(layout.saveId !== undefined ? { saveId: layout.saveId } : {}),
  };
}

export function normalizePositiveWeights(raw: unknown, count: number): number[] {
  if (count <= 0) return [];
  const arr = Array.isArray(raw) ? raw : [];
  const clamped: number[] = [];
  for (let i = 0; i < count; i++) {
    const val = arr[i];
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      clamped.push(Math.max(0.0001, val));
    } else {
      clamped.push(1 / count);
    }
  }
  const sum = clamped.reduce((acc, v) => acc + v, 0);
  if (sum <= 0) {
    return Array.from({ length: count }, () => 1 / count);
  }
  return clamped.map((v) => v / sum);
}

function sanitizeStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && item && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

/** Splits nested deeper than this are not something the window can draw. */
const ALIGN_EDGES: readonly SectionAlignEdge[] = ['start', 'center', 'end'];
function sanitizeAlign(raw: unknown): SectionAlign | undefined {
  if (!isPlainObject(raw)) return undefined;
  const x = ALIGN_EDGES.includes(raw.x as SectionAlignEdge) ? (raw.x as SectionAlignEdge) : 'start';
  const y = ALIGN_EDGES.includes(raw.y as SectionAlignEdge) ? (raw.y as SectionAlignEdge) : 'start';
  return x === 'start' && y === 'start' ? undefined : { x, y };
}

export function normalizeVisibleWeights(
  children: TileTreeNode[],
  raw: unknown,
): SplitNode['visibleWeights'] {
  if (!isPlainObject(raw)) return undefined;
  const entries = children.flatMap(({ id }) => {
    const weight = Object.hasOwn(raw, id) ? raw[id] : undefined;
    return typeof weight === 'number' && Number.isFinite(weight) && weight > 0
      ? [[id, weight] as const]
      : [];
  });
  if (entries.length < 2) return undefined;
  const weights = normalizePositiveWeights(
    entries.map(([, weight]) => weight),
    entries.length,
  );
  return Object.fromEntries(entries.map(([id], index) => [id, weights[index]]));
}

export const MAX_TILE_DEPTH = 64;

/** Keeps a saved id unless it is missing or another element of that kind has it. */
function claimId(raw: unknown, prefix: string, seen: Set<string>): string {
  let id = typeof raw === 'string' && raw.trim() ? raw.trim() : nextId(prefix);
  while (seen.has(`#${prefix}:${id}`)) id = nextId(prefix);
  seen.add(`#${prefix}:${id}`);
  return id;
}

function sanitizeSection(
  raw: unknown,
  opts: {
    allowSpacers: boolean;
    allowZeroWeight: boolean;
    seenPanels: Set<PanelId>;
    seenSpacers: Set<string>;
  },
): LayoutSection | null {
  if (!isPlainObject(raw)) return null;
  const rawItems = Array.isArray(raw.items) ? raw.items : [];

  const validItems: PlaceableItemId[] = [];
  let spacerItem: SpacerId | null = null;

  for (const item of rawItems) {
    if (isSpacerId(item)) {
      if (opts.allowSpacers && !spacerItem && !opts.seenSpacers.has(item)) {
        spacerItem = item;
      }
      continue;
    }
    if (isActivePanelId(item) && !opts.seenPanels.has(item)) {
      opts.seenPanels.add(item);
      validItems.push(item);
    }
  }

  let items: PlaceableItemId[];
  if (validItems.length > 0) {
    // Panel section cannot mix tabs with a spacer
    items = validItems;
  } else if (spacerItem && opts.allowSpacers) {
    opts.seenSpacers.add(spacerItem);
    items = [spacerItem];
  } else {
    return null;
  }

  const id = claimId(raw.id, 'sec', opts.seenSpacers);
  const activeItemId =
    isPlaceableItemId(raw.activeItemId) && items.includes(raw.activeItemId)
      ? raw.activeItemId
      : items[0];

  let weight: number;
  if (typeof raw.weight === 'number' && Number.isFinite(raw.weight)) {
    weight = opts.allowZeroWeight ? Math.max(0, raw.weight) : Math.max(0.05, raw.weight);
  } else {
    weight = 1;
  }

  return {
    id,
    items,
    activeItemId,
    weight,
    ...(isSpacerId(items[0]) &&
    typeof raw.spacerSize === 'number' &&
    Number.isFinite(raw.spacerSize)
      ? { spacerSize: Math.max(0, Math.round(raw.spacerSize)) }
      : {}),
    ...(opts.allowZeroWeight && typeof raw.fixedSize === 'number' && Number.isFinite(raw.fixedSize)
      ? { fixedSize: clamp(Math.round(raw.fixedSize), 0, 10000) }
      : {}),
    ...(opts.allowZeroWeight &&
    items.length === 1 &&
    isPanelId(items[0]) &&
    PANEL_REGISTRY[items[0]].canBeCompact &&
    raw.compactView === true &&
    typeof raw.fixedSize === 'number' &&
    Number.isFinite(raw.fixedSize)
      ? { compactView: true }
      : {}),
    ...(typeof raw.shareWeight === 'number' &&
    Number.isFinite(raw.shareWeight) &&
    raw.shareWeight > 0
      ? { shareWeight: raw.shareWeight }
      : {}),
    ...(!isSpacerId(items[0]) && sanitizeAlign(raw.align)
      ? { align: sanitizeAlign(raw.align) }
      : {}),
  };
}

/** Sets where a section's icons sit. Top-left is the default and isn't stored. */
export function setSectionAlign(
  layout: LayoutState,
  sectionId: string,
  align: SectionAlign,
): LayoutState {
  const next = cloneLayoutState(layout);
  const clean = sanitizeAlign(align);
  const apply = (section: LayoutSection) => {
    if (section.id !== sectionId || isSpacerId(section.items[0])) return;
    if (clean) section.align = clean;
    else delete section.align;
  };
  for (const container of Object.values(next.containers)) container.sections.forEach(apply);
  for (const floating of next.floatings) floating.sections.forEach(apply);
  const walk = (node: TileTreeNode | null): void => {
    if (!node) return;
    if (node.kind === 'tile') apply(node.section);
    else node.children.forEach(walk);
  };
  walk(next.mainTiles);
  return next;
}

function sanitizeTileTree(
  raw: unknown,
  seenPanels: Set<PanelId>,
  seenSpacers: Set<string>,
  depth = 0,
): TileTreeNode | null {
  if (!isPlainObject(raw) || depth > MAX_TILE_DEPTH) return null;

  if (raw.kind === 'tile') {
    const section = sanitizeSection(raw.section, {
      allowSpacers: false,
      allowZeroWeight: false,
      seenPanels,
      seenSpacers,
    });
    if (!section) return null;
    const id = claimId(raw.id, 'tile', seenSpacers);
    return {
      kind: 'tile',
      id,
      section,
      visible: typeof raw.visible === 'boolean' ? raw.visible : true,
    };
  }

  if (raw.kind === 'split') {
    const rawChildren = Array.isArray(raw.children) ? raw.children : [];
    const rawWeights = Array.isArray(raw.weights) ? raw.weights : [];
    const children: TileTreeNode[] = [];
    const keptWeights: number[] = [];

    for (let i = 0; i < rawChildren.length; i++) {
      const child = sanitizeTileTree(rawChildren[i], seenPanels, seenSpacers, depth + 1);
      if (child) {
        children.push(child);
        const w = rawWeights[i];
        keptWeights.push(typeof w === 'number' && Number.isFinite(w) && w > 0 ? w : 1);
      }
    }

    if (children.length === 0) return null;
    if (children.length === 1) return children[0]; // Auto-collapse unary splits

    const direction = raw.direction === 'column' ? 'column' : 'row';
    const id = claimId(raw.id, 'split', seenSpacers);

    const visibleWeights = normalizeVisibleWeights(children, raw.visibleWeights);
    return {
      kind: 'split',
      id,
      direction,
      children,
      weights: normalizePositiveWeights(keptWeights, children.length),
      ...(visibleWeights ? { visibleWeights } : {}),
    };
  }

  return null;
}

function sectionSplit(
  direction: 'row' | 'column',
  children: SectionTree[],
): SectionTree | undefined {
  return children.length > 1 ? { direction, children } : children[0];
}

/** Keeps old flat layouts and filters missing or Off-Module sections without losing their saved places. */
export function getSectionTree(
  host: Pick<LayoutContainerState, 'sections' | 'direction' | 'sectionTree'>,
): SectionTree | undefined {
  const remaining = new Set(host.sections.map((section) => section.id));
  const read = (node: unknown, depth: number): SectionTree | undefined => {
    if (depth > MAX_TILE_DEPTH) return undefined;
    if (typeof node === 'string') return remaining.delete(node) ? node : undefined;
    if (
      !isPlainObject(node) ||
      (node.direction !== 'row' && node.direction !== 'column') ||
      !Array.isArray(node.children)
    )
      return undefined;
    const children = node.children.flatMap((child: unknown) => {
      const kept = read(child, depth + 1);
      return kept === undefined ? [] : [kept];
    });
    return sectionSplit(node.direction, children);
  };
  const existing = read(host.sectionTree, 0);
  if (!existing) return sectionSplit(host.direction, [...remaining]);
  if (remaining.size === 0) return existing;
  const old =
    typeof existing !== 'string' && existing.direction === host.direction
      ? existing.children
      : [existing];
  return sectionSplit(host.direction, [...old, ...remaining]);
}

function insertSectionBeside(
  tree: SectionTree,
  sectionId: string,
  newId: string,
  side: MainEdge,
): SectionTree {
  const direction = side === 'left' || side === 'right' ? 'row' : 'column';
  const after = side === 'right' || side === 'bottom';
  if (typeof tree === 'string') {
    return tree === sectionId
      ? { direction, children: after ? [sectionId, newId] : [newId, sectionId] }
      : tree;
  }
  const index = tree.children.indexOf(sectionId);
  if (index >= 0 && tree.direction === direction) {
    const children = [...tree.children];
    children.splice(index + Number(after), 0, newId);
    return { ...tree, children };
  }
  return {
    ...tree,
    children: tree.children.map((child) => insertSectionBeside(child, sectionId, newId, side)),
  };
}

export function insertSection(
  host: Pick<LayoutContainerState, 'sections' | 'direction' | 'sectionTree'>,
  newSection: LayoutSection,
  target: Exclude<SectionDropTarget, { kind: 'section-tab' }>,
  adjustedIndex = 0,
): boolean {
  const tree = getSectionTree(host);
  if ('sectionId' in target) {
    const index = host.sections.findIndex((section) => section.id === target.sectionId);
    if (!tree || index < 0) return false;
    const after = target.side === 'right' || target.side === 'bottom';
    host.sections.splice(index + Number(after), 0, newSection);
    host.sectionTree = insertSectionBeside(tree, target.sectionId, newSection.id, target.side);
  } else {
    const index = clamp(Math.round(adjustedIndex), 0, host.sections.length);
    const anchor = host.sections[index] ?? host.sections.at(-1);
    if (tree && anchor && host.sectionTree) {
      const end = index === host.sections.length;
      const side = host.direction === 'row' ? (end ? 'right' : 'left') : end ? 'bottom' : 'top';
      host.sectionTree = insertSectionBeside(tree, anchor.id, newSection.id, side);
    }
    host.sections.splice(index, 0, newSection);
  }
  return true;
}

function sanitizeContainer(
  containerId: ContainerId,
  raw: unknown,
  seenPanels: Set<PanelId>,
  seenSpacers: Set<string>,
): LayoutContainerState {
  const constraints = CONTAINER_CONSTRAINTS[containerId];
  const src = isPlainObject(raw) ? raw : {};

  const enabled = typeof src.enabled === 'boolean' ? src.enabled : constraints.defaultEnabled;
  const canHide = constraints.hideable && (typeof src.canHide === 'boolean' ? src.canHide : true);
  const autoHide = canHide && typeof src.autoHide === 'boolean' ? src.autoHide : false;
  let visible = typeof src.visible === 'boolean' ? src.visible : enabled;
  if (!enabled) {
    visible = false;
  } else if (!canHide) {
    visible = true;
  }

  const size =
    typeof src.size === 'number' && Number.isFinite(src.size)
      ? clamp(Math.round(src.size), constraints.minSize, constraints.maxSize)
      : constraints.defaultSize;

  const rawSections = Array.isArray(src.sections) ? src.sections : [];
  const sections: LayoutSection[] = [];
  for (const s of rawSections) {
    const clean = sanitizeSection(s, {
      allowSpacers: true,
      allowZeroWeight: true,
      seenPanels,
      seenSpacers,
    });
    if (clean) {
      // Old builds could give fixed chrome a flex weight when resizing a divider.
      if (
        clean.items.every(
          (item) =>
            isPanelId(item) && (PANEL_REGISTRY[item].chromePanel || PANEL_REGISTRY[item].iconOnly),
        )
      )
        clean.weight = 0;
      sections.push(clean);
    }
  }

  const sectionTree = src.sectionTree
    ? getSectionTree({
        sections,
        direction: constraints.direction,
        sectionTree: src.sectionTree as SectionTree,
      })
    : undefined;
  return {
    id: containerId,
    enabled,
    canHide,
    autoHide,
    visible,
    size,
    direction: constraints.direction,
    sections,
    ...(sectionTree ? { sectionTree } : {}),
  };
}

function sanitizeFloating(
  raw: unknown,
  fallbackIndex: number,
  seenPanels: Set<PanelId>,
  seenSpacers: Set<string>,
): FloatingWindow | null {
  if (!isPlainObject(raw)) return null;
  const rawSections = Array.isArray(raw.sections) ? raw.sections : [];
  const sections: LayoutSection[] = [];
  for (const s of rawSections) {
    const clean = sanitizeSection(s, {
      allowSpacers: false,
      allowZeroWeight: false,
      seenPanels,
      seenSpacers,
    });
    if (clean) sections.push(clean);
  }
  if (sections.length === 0) return null;

  const id = claimId(raw.id, 'float', seenSpacers);
  const createdAt =
    typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt)
      ? raw.createdAt
      : fallbackIndex + 1;
  const x =
    typeof raw.x === 'number' && Number.isFinite(raw.x)
      ? Math.round(raw.x)
      : 80 + fallbackIndex * 24;
  const y =
    typeof raw.y === 'number' && Number.isFinite(raw.y)
      ? Math.round(raw.y)
      : 80 + fallbackIndex * 24;
  const width =
    typeof raw.width === 'number' && Number.isFinite(raw.width)
      ? Math.max(MIN_FLOATING_SIZE, Math.round(raw.width))
      : 420;
  const height =
    typeof raw.height === 'number' && Number.isFinite(raw.height)
      ? Math.max(MIN_FLOATING_SIZE, Math.round(raw.height))
      : 480;
  const zIndex =
    typeof raw.zIndex === 'number' && Number.isFinite(raw.zIndex)
      ? clamp(Math.round(raw.zIndex), FLOATING_Z_BASE, FLOATING_Z_MAX)
      : FLOATING_Z_BASE + fallbackIndex;
  const visible = typeof raw.visible === 'boolean' ? raw.visible : true;
  const direction = raw.direction === 'row' ? 'row' : 'column';
  const sectionTree = raw.sectionTree
    ? getSectionTree({ sections, direction, sectionTree: raw.sectionTree as SectionTree })
    : undefined;

  return {
    id,
    createdAt,
    x,
    y,
    width,
    height,
    zIndex,
    visible,
    direction,
    sections,
    ...(sectionTree ? { sectionTree } : {}),
  };
}

function sanitizePopupSizes(
  raw: unknown,
): Partial<Record<PanelId, { width: number; height: number }>> {
  const out: Partial<Record<PanelId, { width: number; height: number }>> = {};
  if (!isPlainObject(raw)) return out;
  for (const [key, val] of Object.entries(raw)) {
    if (!isPanelId(key) || !isPlainObject(val)) continue;
    const w = val.width;
    const h = val.height;
    if (
      typeof w === 'number' &&
      Number.isFinite(w) &&
      typeof h === 'number' &&
      Number.isFinite(h)
    ) {
      const meta = PANEL_REGISTRY[key];
      out[key] = {
        width: Math.max(meta.minWidth, Math.round(w)),
        height: Math.max(meta.minHeight, Math.round(h)),
      };
    }
  }
  return out;
}

function sanitizeLastPlace(raw: unknown): Partial<Record<PanelId, LastPanelPlace>> {
  const out: Partial<Record<PanelId, LastPanelPlace>> = {};
  if (!isPlainObject(raw)) return out;
  for (const [key, val] of Object.entries(raw)) {
    if (!isPanelId(key) || !isPlainObject(val)) continue;
    if (
      (val.host === 'tile' || val.host === 'container' || val.host === 'floating') &&
      typeof val.hostId === 'string' &&
      val.hostId.trim()
    ) {
      out[key] = {
        host: val.host,
        hostId: val.hostId.trim(),
        ...(typeof val.sectionId === 'string' && val.sectionId.trim()
          ? { sectionId: val.sectionId.trim() }
          : {}),
      };
    }
  }
  return out;
}

/**
 * Normalizes a v2 LayoutState in place of any invalid/duplicate entries:
 * - Ensures all 4 containers exist with valid directions & clamped sizes.
 * - Deduplicates all non-spacer PanelIds globally across containers, mainTiles, and floatings.
 * - Strips spacers from tiles and floatings; strips unavailable roadmap panels.
 * - Collapses empty sections/tiles/floatings and unary splits.
 */
export function normalizeLayoutState(raw: LayoutState): LayoutState {
  const seenPanels = new Set<PanelId>();
  const seenSpacers = new Set<string>();
  const rawContainers = isPlainObject(raw.containers)
    ? (raw.containers as Record<string, unknown>)
    : {};

  const containers: Record<ContainerId, LayoutContainerState> = {
    sidebar: sanitizeContainer('sidebar', rawContainers.sidebar, seenPanels, seenSpacers),
    rightBar: sanitizeContainer('rightBar', rawContainers.rightBar, seenPanels, seenSpacers),
    topBar: sanitizeContainer('topBar', rawContainers.topBar, seenPanels, seenSpacers),
    bottomBar: sanitizeContainer('bottomBar', rawContainers.bottomBar, seenPanels, seenSpacers),
  };

  const mainTiles = sanitizeTileTree(raw.mainTiles, seenPanels, seenSpacers);

  const rawFloatings = Array.isArray(raw.floatings) ? raw.floatings : [];
  const floatings: FloatingWindow[] = [];
  for (let i = 0; i < rawFloatings.length; i++) {
    const f = sanitizeFloating(rawFloatings[i], i, seenPanels, seenSpacers);
    if (f) floatings.push(f);
  }

  return {
    version: 2,
    containers,
    mainTiles,
    floatings,
    popupSizes: sanitizePopupSizes(raw.popupSizes),
    lastPlace: sanitizeLastPlace(raw.lastPlace),
    hideContainerToggleButtons: Boolean(raw.hideContainerToggleButtons),
    activeProjectId:
      typeof raw.activeProjectId === 'string' && raw.activeProjectId ? raw.activeProjectId : null,
    activeSessionId:
      typeof raw.activeSessionId === 'string' && raw.activeSessionId ? raw.activeSessionId : null,
    expandedProjectIds: sanitizeStringArray(raw.expandedProjectIds),
    expandedHarnessGroups: sanitizeStringArray(raw.expandedHarnessGroups),
    ...(typeof raw.updatedAt === 'string' ? { updatedAt: raw.updatedAt } : {}),
    ...(typeof raw.revision === 'number' && Number.isSafeInteger(raw.revision) && raw.revision >= 0
      ? { revision: raw.revision }
      : {}),
    ...(typeof raw.saveId === 'string' && raw.saveId ? { saveId: raw.saveId } : {}),
  };
}

/**
 * Says what is wrong with a layout before it is saved or used, or null when it
 * is whole. A layout that fails this is never silently repaired: repairing one
 * with missing parts would empty the owner's window.
 */
export function findLayoutProblem(raw: unknown): string | null {
  if (!isPlainObject(raw)) return 'The layout is not an object.';
  if (raw.version !== 2) return 'The layout is not a version 2 layout.';
  if (!isPlainObject(raw.containers)) return 'The layout has no containers.';
  for (const id of CONTAINER_IDS) {
    const container = raw.containers[id];
    if (!isPlainObject(container) || !Array.isArray(container.sections)) {
      return `The layout has no ${CONTAINER_LABELS[id]}.`;
    }
    if (hasInvalidSectionTree(container))
      return `The ${CONTAINER_LABELS[id]} sections are damaged.`;
  }
  if (!Array.isArray(raw.floatings)) return 'The layout has no list of Floatings.';
  for (const f of raw.floatings) {
    if (!isPlainObject(f) || !Array.isArray(f.sections) || hasInvalidSectionTree(f))
      return 'A Floating is damaged.';
  }
  if (raw.mainTiles === undefined) return 'The layout has no main area.';
  return raw.mainTiles === null ? null : findTileTreeProblem(raw.mainTiles, 0);
}

function hasInvalidSectionTree(host: Record<string, unknown>): boolean {
  if (host.sectionTree === undefined || !Array.isArray(host.sections)) return false;
  const ids = new Set(
    host.sections.flatMap((section: unknown) =>
      isPlainObject(section) && typeof section.id === 'string' ? [section.id] : [],
    ),
  );
  const valid = (node: unknown, depth: number): boolean => {
    if (depth > MAX_TILE_DEPTH) return false;
    if (typeof node === 'string') return ids.delete(node);
    return (
      isPlainObject(node) &&
      (node.direction === 'row' || node.direction === 'column') &&
      Array.isArray(node.children) &&
      node.children.length > 1 &&
      node.children.every((child: unknown) => valid(child, depth + 1))
    );
  };
  return !valid(host.sectionTree, 0) || ids.size > 0;
}

function findTileTreeProblem(node: unknown, depth: number): string | null {
  if (depth > MAX_TILE_DEPTH) return 'The Tiles are nested too deep.';
  if (!isPlainObject(node)) return 'A Tile is damaged.';
  if (node.kind === 'tile') {
    return isPlainObject(node.section) && Array.isArray(node.section.items)
      ? null
      : 'A Tile is damaged.';
  }
  if (node.kind !== 'split' || !Array.isArray(node.children)) return 'A Tile is damaged.';
  for (const child of node.children) {
    const problem = findTileTreeProblem(child, depth + 1);
    if (problem) return problem;
  }
  return null;
}

/**
 * Reset Layout: the default layout. It doesn't change any settings, so each
 * Container keeps its On / Off, Show/hide and Auto show/hide, and the
 * show/hide buttons setting stays. What is open stays open too.
 */
export function resetLayoutState(current: LayoutState): LayoutState {
  const next = createDefaultLayoutState();
  for (const id of CONTAINER_IDS) {
    const from = current.containers[id];
    const to = next.containers[id];
    to.enabled = from.enabled;
    to.canHide = from.canHide;
    to.autoHide = from.autoHide;
    to.visible = from.enabled;
  }
  next.hideContainerToggleButtons = current.hideContainerToggleButtons;
  next.activeProjectId = current.activeProjectId;
  next.activeSessionId = current.activeSessionId;
  next.expandedProjectIds = [...current.expandedProjectIds];
  next.expandedHarnessGroups = [...current.expandedHarnessGroups];
  return normalizeLayoutState(next);
}

// ----------------------------------------------------------------------------
// Migration (v1 -> v2 & Corrupt Recovery)
// ----------------------------------------------------------------------------

const V1_LAYOUT_KEYS = [
  'sidebarVisible',
  'sidebarWidth',
  'topbarVisible',
  'showSteps',
  'showApprovals',
  'detachComposer',
  'stepsWidth',
  'approvalsWidth',
  'composerHeight',
  'activeProjectId',
  'activeSessionId',
  'expandedProjectIds',
  'expandedHarnessGroups',
] as const;

function isLegacyV1Layout(obj: Record<string, unknown>): boolean {
  if ('version' in obj && obj.version !== undefined && obj.version !== 1) {
    return false;
  }
  return V1_LAYOUT_KEYS.some((k) => k in obj);
}

/**
 * Validates and migrates raw persisted layout JSON (string or parsed object)
 * into a clean, normalized v2 `LayoutState`.
 * - v2 valid objects -> normalized `{ layout, wasCorrupt: false, migratedFromV1: false }`.
 * - Step 1 v1 objects -> migrated cleanly with `migratedFromV1: true`.
 * - Unreadable / malformed / invalid shapes -> default layout with `wasCorrupt: true`.
 */
export function migrateLayoutState(raw: unknown): MigrateLayoutResult {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return {
        layout: createDefaultLayoutState(),
        wasCorrupt: true,
        migratedFromV1: false,
      };
    }
  }

  if (!isPlainObject(parsed)) {
    return {
      layout: createDefaultLayoutState(),
      wasCorrupt: true,
      migratedFromV1: false,
    };
  }

  // Case 1: v2 LayoutState
  if (parsed.version === 2) {
    if (!isPlainObject(parsed.containers)) {
      return {
        layout: createDefaultLayoutState(),
        wasCorrupt: true,
        migratedFromV1: false,
      };
    }
    if (parsed.floatings !== undefined && !Array.isArray(parsed.floatings)) {
      return {
        layout: createDefaultLayoutState(),
        wasCorrupt: true,
        migratedFromV1: false,
      };
    }
    if (
      parsed.mainTiles !== undefined &&
      parsed.mainTiles !== null &&
      !isPlainObject(parsed.mainTiles)
    ) {
      return {
        layout: createDefaultLayoutState(),
        wasCorrupt: true,
        migratedFromV1: false,
      };
    }

    const layout = normalizeLayoutState(parsed as unknown as LayoutState);
    return {
      layout,
      wasCorrupt: false,
      migratedFromV1: false,
    };
  }

  // Case 2: Legacy Step 1 v1 LayoutState
  if (isLegacyV1Layout(parsed)) {
    const layout = createDefaultLayoutState();

    if (typeof parsed.activeProjectId === 'string' && parsed.activeProjectId) {
      layout.activeProjectId = parsed.activeProjectId;
    }
    if (typeof parsed.activeSessionId === 'string' && parsed.activeSessionId) {
      layout.activeSessionId = parsed.activeSessionId;
    }
    layout.expandedProjectIds = sanitizeStringArray(parsed.expandedProjectIds);
    layout.expandedHarnessGroups = sanitizeStringArray(parsed.expandedHarnessGroups);
    if (typeof parsed.updatedAt === 'string') {
      layout.updatedAt = parsed.updatedAt;
    }

    if (typeof parsed.sidebarVisible === 'boolean') {
      layout.containers.sidebar.visible = parsed.sidebarVisible;
    }
    if (typeof parsed.sidebarWidth === 'number' && Number.isFinite(parsed.sidebarWidth)) {
      layout.containers.sidebar.size = clamp(
        Math.round(parsed.sidebarWidth),
        CONTAINER_CONSTRAINTS.sidebar.minSize,
        CONTAINER_CONSTRAINTS.sidebar.maxSize,
      );
    }

    const chatTile: TileNode = {
      kind: 'tile',
      id: 'tile-chat',
      visible: true,
      section: {
        id: 'sec-tile-chat',
        items: ['chat'],
        activeItemId: 'chat',
        weight: 1,
      },
    };

    const rowChildren: TileTreeNode[] = [chatTile];
    const rowRawWeights: number[] = [720];

    if (parsed.showSteps === true) {
      rowChildren.push({
        kind: 'tile',
        id: 'tile-steps',
        visible: true,
        section: {
          id: 'sec-tile-steps',
          items: ['steps'],
          activeItemId: 'steps',
          weight: 1,
        },
      });
      const sw =
        typeof parsed.stepsWidth === 'number' && Number.isFinite(parsed.stepsWidth)
          ? clamp(parsed.stepsWidth, 260, 900)
          : 420;
      rowRawWeights.push(sw);
    }

    if (parsed.showApprovals === true) {
      rowChildren.push({
        kind: 'tile',
        id: 'tile-approvals',
        visible: true,
        section: {
          id: 'sec-tile-approvals',
          items: ['approvals'],
          activeItemId: 'approvals',
          weight: 1,
        },
      });
      const aw =
        typeof parsed.approvalsWidth === 'number' && Number.isFinite(parsed.approvalsWidth)
          ? clamp(parsed.approvalsWidth, 260, 900)
          : 400;
      rowRawWeights.push(aw);
    }

    let root: TileTreeNode =
      rowChildren.length === 1
        ? chatTile
        : {
            kind: 'split',
            id: 'split-main-row',
            direction: 'row',
            children: rowChildren,
            weights: normalizePositiveWeights(rowRawWeights, rowChildren.length),
          };

    if (parsed.detachComposer === true) {
      const composerHeight =
        typeof parsed.composerHeight === 'number' && Number.isFinite(parsed.composerHeight)
          ? clamp(parsed.composerHeight, 96, 600)
          : 160;
      const composerRatio = clamp(composerHeight / 760, 0.14, 0.45);
      const composerTile: TileNode = {
        kind: 'tile',
        id: 'tile-composer',
        visible: true,
        section: {
          id: 'sec-tile-composer',
          items: ['composer'],
          activeItemId: 'composer',
          weight: 1,
        },
      };
      root = {
        kind: 'split',
        id: 'split-main-composer',
        direction: 'column',
        children: [root, composerTile],
        weights: [1 - composerRatio, composerRatio],
      };
    }

    layout.mainTiles = root;
    return {
      layout: normalizeLayoutState(layout),
      wasCorrupt: false,
      migratedFromV1: true,
    };
  }

  // Case 3: Unrecognized / corrupt payload
  return {
    layout: createDefaultLayoutState(),
    wasCorrupt: true,
    migratedFromV1: false,
  };
}
