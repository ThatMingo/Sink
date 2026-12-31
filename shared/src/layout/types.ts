// The saved layout's ids, Containers and their limits, and the shapes of the layout record.

export type ActivePanelId =
  | 'projects-sessions'
  | 'chat'
  | 'composer'
  | 'approvals'
  | 'steps'
  | 'changed-files'
  | 'agent-activity'
  | 'plan'
  | 'usage'
  | 'transfers'
  | 'file-explorer'
  | 'files'
  | 'code-editor'
  | 'git'
  | 'terminal'
  | 'preview'
  | 'run'
  | 'test'
  | 'running-processes'
  | 'breadcrumb'
  | 'view'
  | 'edit-layout'
  | 'settings'
  | 'server-stats';

/** Panels named in the docs but not built yet (none at the moment). */
export type RoadmapPanelId = never;

export type PanelId = ActivePanelId | RoadmapPanelId;

export type SpacerId = `spacer:${string}`;
export type PlaceableItemId = PanelId | SpacerId;

export type ContainerId = 'sidebar' | 'rightBar' | 'topBar' | 'bottomBar';

export const CONTAINER_IDS: readonly ContainerId[] = [
  'sidebar',
  'rightBar',
  'topBar',
  'bottomBar',
] as const;

export const CONTAINER_LABELS: Record<ContainerId, string> = {
  sidebar: 'Sidebar',
  rightBar: 'Right Bar',
  topBar: 'Top Bar',
  bottomBar: 'Bottom Bar',
};

export interface ContainerConstraints {
  direction: 'row' | 'column';
  defaultSize: number;
  minSize: number;
  maxSize: number;
  defaultEnabled: boolean;
  /** Can be hidden and shown. The top row stays in the window anyway, so hiding the Top Bar would only empty it. */
  hideable: boolean;
}

export const CONTAINER_CONSTRAINTS: Record<ContainerId, ContainerConstraints> = {
  sidebar: {
    direction: 'column',
    defaultSize: 276,
    minSize: 57,
    maxSize: 720,
    defaultEnabled: true,
    hideable: true,
  },
  rightBar: {
    direction: 'column',
    defaultSize: 260,
    minSize: 57,
    maxSize: 720,
    defaultEnabled: false,
    hideable: true,
  },
  topBar: {
    direction: 'row',
    defaultSize: 48,
    minSize: 48,
    maxSize: 320,
    defaultEnabled: true,
    hideable: false,
  },
  bottomBar: {
    direction: 'row',
    defaultSize: 48,
    minSize: 48,
    maxSize: 320,
    defaultEnabled: false,
    hideable: true,
  },
};

export const MIN_FLOATING_SIZE = 56;
export const FLOATING_Z_BASE = 100;
export const FLOATING_Z_MAX = 299;

export const ACTIVE_PANEL_IDS: readonly ActivePanelId[] = [
  'projects-sessions',
  'chat',
  'composer',
  'approvals',
  'steps',
  'changed-files',
  'agent-activity',
  'plan',
  'usage',
  'transfers',
  'file-explorer',
  'files',
  'code-editor',
  'git',
  'terminal',
  'preview',
  'run',
  'test',
  'running-processes',
  'breadcrumb',
  'view',
  'edit-layout',
  'settings',
  'server-stats',
] as const;

export const ROADMAP_PANEL_IDS: readonly RoadmapPanelId[] = [] as const;

export const PANEL_IDS: readonly PanelId[] = [...ACTIVE_PANEL_IDS, ...ROADMAP_PANEL_IDS] as const;

const PANEL_ID_SET = new Set<string>(PANEL_IDS);
const ACTIVE_PANEL_ID_SET = new Set<string>(ACTIVE_PANEL_IDS);
const CONTAINER_ID_SET = new Set<string>(CONTAINER_IDS);

export function isPanelId(value: unknown): value is PanelId {
  return typeof value === 'string' && PANEL_ID_SET.has(value);
}

export function isActivePanelId(value: unknown): value is ActivePanelId {
  return typeof value === 'string' && ACTIVE_PANEL_ID_SET.has(value);
}

export function isSpacerId(value: unknown): value is SpacerId {
  return (
    typeof value === 'string' && value.startsWith('spacer:') && value.length > 'spacer:'.length
  );
}

export function isPlaceableItemId(value: unknown): value is PlaceableItemId {
  return isPanelId(value) || isSpacerId(value);
}

export function isContainerId(value: unknown): value is ContainerId {
  return typeof value === 'string' && CONTAINER_ID_SET.has(value);
}

export function isHorizontalContainer(containerId: ContainerId): boolean {
  return containerId === 'topBar' || containerId === 'bottomBar';
}

let idCounter = 0;

export function nextId(prefix: string): string {
  idCounter = (idCounter + 1) % 1_000_000;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}-${rand}`;
}

export function createSpacerId(suffix?: string): SpacerId {
  const clean = suffix?.trim();
  if (clean) return `spacer:${clean}`;
  return `spacer:${nextId('sp')}`;
}

// ----------------------------------------------------------------------------
// Core Layout v2 Interfaces
// ----------------------------------------------------------------------------

export type SectionAlignEdge = 'start' | 'center' | 'end';
/**
 * Horizontal (left, center, right) and vertical (top, middle, bottom) placement of a section's icons. A direction nobody
 * chose is missing: the top, and the left, or the center in a Sidebar or Right Bar too narrow for its Panels.
 */
export interface SectionAlign {
  x?: SectionAlignEdge;
  y?: SectionAlignEdge;
}
export interface LayoutSection {
  id: string;
  /** Panels in tab order, OR single `spacer:<id>` (Containers only). */
  items: PlaceableItemId[];
  activeItemId: PlaceableItemId;
  /** Flex weight along parent container/floating main axis (default 1; 0 for fixed chrome; spacers resizable). */
  weight: number;
  /** Explicit Spacer extent in CSS pixels. Older Spacers keep their flex weight until resized. */
  spacerSize?: number;
  /** A manually sized fixed section retains its extent without acquiring a flex weight. */
  fixedSize?: number;
  /** The user dragged View down to its icon. */
  compactView?: boolean;
  /** Share of the room among sections side by side across a Sidebar or Right Bar (or stacked across a bar). Missing means an even share. */
  shareWeight?: number;
  /** Where the section's icons sit, chosen with Align in the section's options. Missing means nobody chose. */
  align?: SectionAlign;
}

/** Section IDs are leaves. A split can stack sections or put them side by side. */
export type SectionTree = string | { direction: 'row' | 'column'; children: SectionTree[] };

export interface LayoutContainerState {
  id: ContainerId;
  enabled: boolean;
  canHide: boolean;
  autoHide: boolean;
  visible: boolean;
  size: number;
  direction: 'row' | 'column';
  sections: LayoutSection[];
  sectionTree?: SectionTree;
}

export interface TileNode {
  kind: 'tile';
  id: string;
  section: LayoutSection;
  visible: boolean;
}

export interface SplitNode {
  kind: 'split';
  id: string;
  direction: 'row' | 'column';
  children: TileTreeNode[];
  weights: number[];
  /** Divider sizes chosen while some children had no visible Tile. */
  visibleWeights?: Record<string, number>;
}

export type TileTreeNode = TileNode | SplitNode;

export interface FloatingWindow {
  id: string;
  createdAt: number;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  visible: boolean;
  direction: 'column' | 'row';
  sections: LayoutSection[];
  sectionTree?: SectionTree;
}

export interface LastPanelPlace {
  host: 'tile' | 'container' | 'floating';
  hostId: string;
  sectionId?: string;
}

export interface LayoutState {
  version: 2;
  containers: Record<ContainerId, LayoutContainerState>;
  mainTiles: TileTreeNode | null;
  floatings: FloatingWindow[];
  popupSizes: Partial<Record<PanelId, { width: number; height: number }>>;
  lastPlace: Partial<Record<PanelId, LastPanelPlace>>;
  hideContainerToggleButtons: boolean;
  activeProjectId: string | null;
  activeSessionId: string | null;
  expandedProjectIds: string[];
  /**
   * The open rows below a project: `${projectId}:${harnessId}` when Group by harness is On, and `helpers:${sessionId}`
   * for the helper chats under a chat.
   */
  expandedHarnessGroups: string[];
  updatedAt?: string;
  /** Goes up by one with every save on the server. */
  revision?: number;
  /** Which save wrote this revision, so a device recognizes its own. */
  saveId?: string;
}

export type TileDropZone = 'center' | 'left' | 'right' | 'top' | 'bottom';
export type MainEdge = 'left' | 'right' | 'top' | 'bottom';

export type SectionDropTarget =
  | { kind: 'section-tab'; sectionId: string }
  | { kind: 'insert-section'; index: number }
  | { kind: 'insert-section'; sectionId: string; side: MainEdge };

export type TileDropTarget =
  | { kind: 'tile'; tileId: string; zone: 'left' | 'right' | 'top' | 'bottom' }
  | { kind: 'main-edge'; edge: MainEdge };

export type PanelLocation =
  | {
      host: 'container';
      containerId: ContainerId;
      sectionId: string;
      sectionIndex: number;
      itemIndex: number;
    }
  | {
      host: 'tile';
      tileId: string;
      sectionId: string;
      itemIndex: number;
    }
  | {
      host: 'floating';
      floatingId: string;
      sectionId: string;
      sectionIndex: number;
      itemIndex: number;
    };

export interface LayoutInvariants {
  hideInlineComposerInChat: boolean;
  collapseStepsInChat: boolean;
  hideInlineApprovalsInChat: boolean;
  hideFilesChangedInChat: boolean;
  isPanelInShownPlace: (panelId: PanelId) => boolean;
  isPanelShownInFull: (panelId: PanelId) => boolean;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export interface MigrateLayoutResult {
  layout: LayoutState;
  wasCorrupt: boolean;
  migratedFromV1: boolean;
}
