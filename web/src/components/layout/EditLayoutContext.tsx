import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import {
  PANEL_REGISTRY,
  canRevealPanel,
  cloneLayoutState,
  computeLayoutInvariants,
  dropPanelOnContainer,
  dropPanelOnFloating,
  dropPanelOnMainEdge,
  dropPanelOnTile,
  dropTileOnTarget,
  filterLayoutForModules,
  findPanelLocation,
  isPanelModuleEnabled,
  isSpacerId,
  isContainerId,
  normalizeLayoutState,
  revealPanel,
  reorderSectionTabsByItem,
  type ContainerId,
  type LayoutInvariants,
  type LayoutState,
  type MainEdge,
  type PanelId,
  type PlaceableItemId,
  type TileDropZone,
} from '@sink/shared';
import { applyLiveChange, type LayoutEdit, type Updater } from '../../state/layout-sync';
import { useSink } from '../../state/store';
import { ICON_MAP, SinkIcon, type SinkIconName } from '../primitives';

export type IconPopupHostSide = 'top' | 'bottom' | 'left' | 'right' | 'floating';

export interface OpenIconPopupState {
  panelId: PanelId;
  anchorRect: DOMRect;
  anchorElement?: HTMLElement;
  hostSide: IconPopupHostSide;
}

export interface PanelDragSource {
  itemId: PlaceableItemId;
  label: string;
  icon: SinkIconName | string;
  sourceSectionId?: string;
  sourceContainerId?: ContainerId;
  sourceTileId?: string;
  sourceFloatingId?: string;
}

export type DragItem =
  | ({
      kind: 'panel';
    } & PanelDragSource)
  | {
      kind: 'tile';
      tileId: string;
      label: string;
      icon: SinkIconName | string;
    };

export interface DragPointerPosition {
  tileId?: string;
  containerId?: string;
  floatingId?: string;
  inMain?: boolean;
}

export type DropHoverTarget =
  | { kind: 'tab-order'; sectionId: string; itemId: PlaceableItemId }
  | {
      kind: 'tile';
      tileId: string;
      zone: TileDropZone;
    }
  | {
      kind: 'main-edge';
      edge: MainEdge;
    }
  | {
      kind: 'container-section';
      containerId: ContainerId;
      sectionId: string;
    }
  | {
      kind: 'container-insert';
      containerId: ContainerId;
      sectionId?: string;
      side?: MainEdge;
    }
  | {
      kind: 'floating-section';
      floatingId: string;
      sectionId: string;
    }
  | {
      kind: 'floating-insert';
      floatingId: string;
      sectionId?: string;
      side?: MainEdge;
    }
  | null;

export interface OptionsMenuTarget {
  itemId: PlaceableItemId;
  tileId?: string;
  containerId?: ContainerId;
  floatingId?: string;
  sectionId?: string;
  anchorX: number;
  anchorY: number;
}

export interface StepsJumpTarget {
  turnId: string;
  stepId?: string;
  nonce: number;
}

export interface EditLayoutContextValue {
  isEditMode: boolean;
  savingEditMode: boolean;
  /** Display-projected layout (Off-Module Panels omitted while drawing). */
  layout: LayoutState;
  /** Full stored layout (including remembered places of Off-Module Panels). */
  storedLayout: LayoutState;
  committedLayout: LayoutState;
  invariants: LayoutInvariants;

  openIconPopup: OpenIconPopupState | null;
  setOpenIconPopup: (next: OpenIconPopupState | null) => void;
  toggleIconPopup: (panelId: PanelId, anchorEl: HTMLElement, hostSide: IconPopupHostSide) => void;

  reportAutoRevealed: (id: ContainerId, visible: boolean) => void;
  isContainerShown: (id: ContainerId) => boolean;
  reportCollapsedPanel: (panelId: PanelId, collapsed: boolean) => void;
  collapsedPanels: ReadonlySet<PanelId>;

  dragItem: DragItem | null;
  dragPointer: DragPointerPosition | null;
  hoverTarget: DropHoverTarget;
  startPanelDrag: (e: ReactPointerEvent, item: PanelDragSource) => void;
  startTileDrag: (
    e: ReactPointerEvent,
    tileId: string,
    label: string,
    icon: SinkIconName | string,
  ) => void;

  optionsMenu: OptionsMenuTarget | null;
  openOptionsMenu: (target: OptionsMenuTarget) => void;
  closeOptionsMenu: () => void;

  addPanelOpen: boolean;
  addPanelAnchorEl: HTMLElement | null;
  toggleAddPanel: (anchorEl?: HTMLElement | null) => void;
  closeAddPanel: () => void;

  enterEditMode: () => void;
  saveEditMode: () => Promise<boolean>;
  exitEditMode: () => void;

  mutateDraft: (updater: (prev: LayoutState) => LayoutState) => void;
  commitLiveLayout: (updater: (prev: LayoutState) => LayoutState) => void;

  revealPanelById: (panelId: PanelId) => void;

  openSettings: (section?: string) => void;
  /** `restart`: Restart Workspace, which asks with the same list of what runs. */
  openStopWork: (restart?: 'restart') => void;
  openShortcuts: () => void;
  openNewProject: () => void;
  openExistingFolder: () => void;
  projectDialogAsk: ProjectDialogAsk;
  onJumpToSteps: (turnId: string, stepId?: string) => void;
  stepsJumpTarget: StepsJumpTarget | null;
  onCopyText: (text: string, label: string) => void;
}

/** Which window of the Projects Panel another place asked for, counted so the same one can be asked for again. */
export interface ProjectDialogAsk {
  kind: 'new' | 'folder';
  count: number;
}

export interface EditLayoutProviderProps {
  children: ReactNode;
  openSettings: (section?: string) => void;
  /** `restart`: Restart Workspace, which asks with the same list of what runs. */
  openStopWork: (restart?: 'restart') => void;
  openShortcuts: () => void;
  openNewProject: () => void;
  openExistingFolder: () => void;
  projectDialogAsk: ProjectDialogAsk;
  onCopyText: (text: string, label: string) => void;
}

const DRAG_THRESHOLD_PX = 5;

const EditLayoutContext = createContext<EditLayoutContextValue | null>(null);

function resolveIconName(icon: string): SinkIconName {
  if (icon === 'ring' || icon in ICON_MAP) {
    return icon as SinkIconName;
  }
  return 'layers';
}

function applyDropMutation(
  prev: LayoutState,
  item: DragItem,
  target: NonNullable<DropHoverTarget>,
): LayoutState {
  if (item.kind === 'tile') {
    if (target.kind === 'tile' && target.zone !== 'center') {
      return dropTileOnTarget(prev, item.tileId, {
        kind: 'tile',
        tileId: target.tileId,
        zone: target.zone,
      });
    }
    if (target.kind === 'main-edge') {
      return dropTileOnTarget(prev, item.tileId, {
        kind: 'main-edge',
        edge: target.edge,
      });
    }
    return prev;
  }

  switch (target.kind) {
    case 'tab-order':
      return reorderSectionTabsByItem(prev, target.sectionId, item.itemId, target.itemId);
    case 'tile':
      return dropPanelOnTile(prev, item.itemId, target.tileId, target.zone);
    case 'main-edge':
      return dropPanelOnMainEdge(prev, item.itemId, target.edge);
    case 'container-section':
      return dropPanelOnContainer(prev, item.itemId, target.containerId, {
        kind: 'section-tab',
        sectionId: target.sectionId,
      });
    case 'container-insert':
      return dropPanelOnContainer(
        prev,
        item.itemId,
        target.containerId,
        target.sectionId && target.side
          ? { kind: 'insert-section', sectionId: target.sectionId, side: target.side }
          : { kind: 'insert-section', index: 0 },
      );
    case 'floating-section':
      return dropPanelOnFloating(prev, item.itemId, target.floatingId, {
        kind: 'section-tab',
        sectionId: target.sectionId,
      });
    case 'floating-insert':
      return target.sectionId && target.side
        ? dropPanelOnFloating(prev, item.itemId, target.floatingId, {
            kind: 'insert-section',
            sectionId: target.sectionId,
            side: target.side,
          })
        : prev;
    default:
      return prev;
  }
}

function sameOrder(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

interface PendingDragState {
  candidate: DragItem;
  startX: number;
  startY: number;
  offsetX: number;
  offsetY: number;
}

export function EditLayoutProvider({
  children,
  openSettings,
  openStopWork,
  openShortcuts,
  openNewProject,
  openExistingFolder,
  projectDialogAsk,
  onCopyText,
}: EditLayoutProviderProps) {
  const sink = useSink();
  const committedLayout = sink.layout;

  const [isEditMode, setIsEditMode] = useState(false);
  const [savingEditMode, setSavingEditMode] = useState(false);
  // The ref is always the newest; the state only draws it.
  const editRef = useRef<LayoutEdit | null>(null);
  const [draftLayout, setDraftLayout] = useState<LayoutState | null>(null);
  const setEdit = useCallback((next: LayoutEdit | null) => {
    editRef.current = next;
    setDraftLayout(next?.draft ?? null);
  }, []);
  /** What this window changed at once while a Save is under way: it isn't in the layout being saved. */
  const duringSaveRef = useRef<Updater[] | null>(null);

  const [openIconPopup, setOpenIconPopup] = useState<OpenIconPopupState | null>(null);
  const [collapsedPanels, setCollapsedPanels] = useState<Set<PanelId>>(() => new Set());

  const [dragItem, setDragItem] = useState<DragItem | null>(null);
  const [dragPointer, setDragPointer] = useState<DragPointerPosition | null>(null);
  const [hoverTarget, setHoverTargetState] = useState<DropHoverTarget>(null);

  const [optionsMenu, setOptionsMenu] = useState<OptionsMenuTarget | null>(null);
  const [addPanelOpen, setAddPanelOpen] = useState(false);
  const [addPanelAnchorEl, setAddPanelAnchorEl] = useState<HTMLElement | null>(null);

  const [stepsJumpTarget, setStepsJumpTarget] = useState<StepsJumpTarget | null>(null);

  const isEditModeRef = useRef(isEditMode);
  const committedLayoutRef = useRef(committedLayout);
  const dragItemRef = useRef<DragItem | null>(dragItem);
  const hoverTargetRef = useRef<DropHoverTarget>(hoverTarget);
  const pendingDragRef = useRef<PendingDragState | null>(null);
  const dragGhostRef = useRef<HTMLDivElement>(null);
  const ghostPosition = useRef({ x: 0, y: 0, offsetX: 0, offsetY: 0 });

  isEditModeRef.current = isEditMode;
  committedLayoutRef.current = committedLayout;
  dragItemRef.current = dragItem;

  const setHoverTarget = useCallback((target: DropHoverTarget) => {
    const previous = hoverTargetRef.current;
    if (
      previous === target ||
      (previous &&
        target &&
        previous.kind === target.kind &&
        Object.entries(target).every(
          ([key, value]) =>
            Object.hasOwn(previous, key) && (previous as Record<string, unknown>)[key] === value,
        ))
    )
      return;
    hoverTargetRef.current = target;
    setHoverTargetState(target);
  }, []);

  // Keep navigation state (active project/session/expanded trees) in sync with draftLayout
  // so saving Edit Layout never reverts project/session selection made while editing.
  useEffect(() => {
    const edit = editRef.current;
    if (!isEditMode || !edit) return;
    const { draft } = edit;
    if (
      draft.activeProjectId === committedLayout.activeProjectId &&
      draft.activeSessionId === committedLayout.activeSessionId &&
      sameOrder(draft.expandedProjectIds, committedLayout.expandedProjectIds) &&
      sameOrder(draft.expandedHarnessGroups, committedLayout.expandedHarnessGroups)
    ) {
      return;
    }
    setEdit({
      ...edit,
      draft: {
        ...draft,
        activeProjectId: committedLayout.activeProjectId,
        activeSessionId: committedLayout.activeSessionId,
        expandedProjectIds: committedLayout.expandedProjectIds,
        expandedHarnessGroups: committedLayout.expandedHarnessGroups,
      },
    });
  }, [
    setEdit,
    isEditMode,
    committedLayout.activeProjectId,
    committedLayout.activeSessionId,
    committedLayout.expandedProjectIds,
    committedLayout.expandedHarnessGroups,
  ]);

  const storedLayout = isEditMode && draftLayout ? draftLayout : committedLayout;
  const enabledModules = sink.settings.modules.enabled;
  const enabledModulesRef = useRef(enabledModules);
  enabledModulesRef.current = enabledModules;

  const layout = useMemo(
    () => filterLayoutForModules(storedLayout, enabledModules),
    [storedLayout, enabledModules],
  );

  const [autoRevealed, setAutoRevealed] = useState<Partial<Record<ContainerId, boolean>>>({});
  const reportAutoRevealed = useCallback((id: ContainerId, visible: boolean) => {
    setAutoRevealed((previous) =>
      previous[id] === visible ? previous : { ...previous, [id]: visible },
    );
  }, []);
  const isContainerShown = useCallback(
    (id: ContainerId) => {
      const current = layout.containers[id];
      return current.enabled && (current.autoHide ? Boolean(autoRevealed[id]) : current.visible);
    },
    [autoRevealed, layout.containers],
  );

  const invariants = useMemo(() => {
    const containers = { ...layout.containers };
    for (const id of Object.keys(containers) as ContainerId[]) {
      const current = containers[id];
      if (current.enabled && current.autoHide) {
        containers[id] = { ...current, visible: Boolean(autoRevealed[id]) };
      }
    }
    return computeLayoutInvariants(
      { ...layout, containers },
      openIconPopup?.panelId ?? null,
      collapsedPanels,
    );
  }, [layout, autoRevealed, openIconPopup?.panelId, collapsedPanels]);

  // If the panel whose icon popup is open leaves the layout or its Module turns Off, dismiss the popup
  useEffect(() => {
    if (!openIconPopup) return;
    if (
      !isPanelModuleEnabled(openIconPopup.panelId, enabledModules) ||
      !invariants.isPanelInShownPlace(openIconPopup.panelId)
    ) {
      setOpenIconPopup(null);
    }
  }, [invariants, openIconPopup, enabledModules]);

  const reportCollapsedPanel = useCallback((panelId: PanelId, collapsed: boolean) => {
    setCollapsedPanels((prev) => {
      const has = prev.has(panelId);
      if (has === collapsed) return prev;
      const next = new Set(prev);
      if (collapsed) {
        next.add(panelId);
      } else {
        next.delete(panelId);
      }
      return next;
    });
  }, []);

  // Settings opens as its own window: any icon popup or options menu closes first, so only one thing is open.
  const openSettingsClosingPopups = useCallback(
    (section?: string) => {
      setOpenIconPopup(null);
      setOptionsMenu(null);
      openSettings(section);
    },
    [openSettings],
  );

  const toggleIconPopup = useCallback(
    (panelId: PanelId, anchorEl: HTMLElement, hostSide: IconPopupHostSide) => {
      setOpenIconPopup((prev) => {
        if (prev && prev.panelId === panelId) {
          return null;
        }
        return {
          panelId,
          anchorRect: anchorEl.getBoundingClientRect(),
          anchorElement: anchorEl,
          hostSide,
        };
      });
    },
    [],
  );

  const mutateDraft = useCallback(
    (updater: Updater) => {
      const edit = editRef.current;
      if (!edit) return;
      const next = updater(edit.draft);
      if (next !== edit.draft) setEdit({ ...edit, draft: normalizeLayoutState(next) });
    },
    [setEdit],
  );

  // Every change this window makes at once also goes into the open edit, whoever makes it.
  const { followLayoutChanges, updateLayout: commitLiveLayout } = sink;
  useEffect(
    () =>
      followLayoutChanges((updater) => {
        if (!editRef.current) return;
        duringSaveRef.current?.push(updater);
        setEdit(applyLiveChange(editRef.current, updater));
      }),
    [followLayoutChanges, setEdit],
  );

  const clearDragState = useCallback(() => {
    pendingDragRef.current = null;
    dragItemRef.current = null;
    hoverTargetRef.current = null;
    setDragItem(null);
    setDragPointer(null);
    setHoverTargetState(null);
    if (typeof document !== 'undefined') {
      document.body.removeAttribute('data-sink-dragging');
    }
  }, []);

  const enterEditMode = useCallback(() => {
    if (isEditModeRef.current) return;
    setOpenIconPopup(null);
    setOptionsMenu(null);
    setAddPanelOpen(false);
    setEdit({
      base: committedLayoutRef.current,
      draft: cloneLayoutState(committedLayoutRef.current),
    });
    setIsEditMode(true);
  }, [setEdit]);

  const exitEditMode = useCallback(() => {
    clearDragState();
    setOptionsMenu(null);
    setAddPanelOpen(false);
    setAddPanelAnchorEl(null);
    setEdit(null);
    setIsEditMode(false);
    setOpenIconPopup(null);
  }, [clearDragState, setEdit]);

  const saveEditMode = useCallback(async (): Promise<boolean> => {
    if (!editRef.current) return true;
    setSavingEditMode(true);
    try {
      // A change made while a save is under way is saved too.
      while (editRef.current) {
        const saving: LayoutEdit = editRef.current;
        const live: Updater[] = [];
        duringSaveRef.current = live;
        await sink.replaceLayout(saving.draft, saving.base);
        const latest: LayoutEdit | null = editRef.current;
        if (!latest || latest.draft === saving.draft) break;
        // What was just saved is the new start, with what changed at once meanwhile.
        const start = live.reduce(applyLiveChange, { base: saving.draft, draft: saving.draft });
        setEdit({ base: start.base, draft: latest.draft });
      }
      clearDragState();
      setOptionsMenu(null);
      setAddPanelOpen(false);
      setAddPanelAnchorEl(null);
      setEdit(null);
      setIsEditMode(false);
      setOpenIconPopup(null);
      return true;
    } catch (err) {
      sink.pushToast({
        tone: 'error',
        title: 'Could not save layout',
        body: err instanceof Error ? err.message : 'Your Edit Layout changes are still preserved.',
      });
      return false;
    } finally {
      duringSaveRef.current = null;
      setSavingEditMode(false);
    }
  }, [clearDragState, setEdit, sink]);

  const openOptionsMenu = useCallback((target: OptionsMenuTarget) => {
    setAddPanelOpen(false);
    setOptionsMenu(target);
  }, []);

  const closeOptionsMenu = useCallback(() => {
    setOptionsMenu(null);
  }, []);

  const toggleAddPanel = useCallback((anchorEl?: HTMLElement | null) => {
    setOptionsMenu(null);
    if (anchorEl !== undefined) {
      setAddPanelAnchorEl(anchorEl);
    }
    setAddPanelOpen((prev) => !prev);
  }, []);

  const closeAddPanel = useCallback(() => {
    setAddPanelOpen(false);
  }, []);

  const beginPointerDragCandidate = useCallback((e: ReactPointerEvent, candidate: DragItem) => {
    if (e.button !== 0) return;
    if (!isEditModeRef.current) return;
    e.preventDefault();
    e.stopPropagation();

    const targetRect =
      e.currentTarget instanceof HTMLElement ? e.currentTarget.getBoundingClientRect() : null;
    const offsetX = targetRect ? Math.max(12, Math.min(96, e.clientX - targetRect.left)) : 24;
    const offsetY = targetRect ? Math.max(10, Math.min(30, e.clientY - targetRect.top)) : 20;

    pendingDragRef.current = {
      candidate,
      startX: e.clientX,
      startY: e.clientY,
      offsetX,
      offsetY,
    };
  }, []);

  const startPanelDrag = useCallback(
    (e: ReactPointerEvent, item: PanelDragSource) => {
      beginPointerDragCandidate(e, { kind: 'panel', ...item });
    },
    [beginPointerDragCandidate],
  );

  const startTileDrag = useCallback(
    (e: ReactPointerEvent, tileId: string, label: string, icon: SinkIconName | string) => {
      beginPointerDragCandidate(e, { kind: 'tile', tileId, label, icon });
    },
    [beginPointerDragCandidate],
  );

  // Global pointer drag engine listeners
  useEffect(() => {
    if (!isEditMode) return;

    const hitTest = (ev: PointerEvent, active: DragItem) => {
      const hit = document.elementFromPoint(ev.clientX, ev.clientY);
      const floatingId = hit?.closest<HTMLElement>('[data-floating-id]')?.dataset.floatingId;
      const rawContainer = hit?.closest<HTMLElement>('[data-container-id]')?.dataset.containerId;
      const containerId = isContainerId(rawContainer) ? rawContainer : undefined;
      const tileId = hit?.closest<HTMLElement>('[data-tile-id]')?.dataset.tileId;
      const inMain = Boolean(hit?.closest('[data-sink-main-area]'));
      const zone = hit?.closest<HTMLElement>('[data-layout-zone]')?.dataset.layoutZone as
        TileDropZone | undefined;
      const mainEdge = hit?.closest<HTMLElement>('[data-layout-main-edge]')?.dataset
        .layoutMainEdge as MainEdge | undefined;
      const tab = hit?.closest<HTMLElement>('[data-layout-tab]');
      const tabItem = tab?.dataset.layoutTab as PanelId | undefined;
      const tabSection = tab?.closest<HTMLElement>('[data-section-id]')?.dataset.sectionId;
      const insert = hit?.closest<HTMLElement>('[data-layout-insert]');
      const side = insert?.dataset.layoutInsert as MainEdge | undefined;
      const insertSection = insert?.dataset.layoutInsertSection;
      const targetSection = hit?.closest<HTMLElement>('[data-layout-tab-target]')?.dataset
        .layoutTabTarget;
      const panel = active.kind === 'panel' ? active : null;
      const spacer = panel && isSpacerId(panel.itemId);

      let target: DropHoverTarget = null;
      if (panel && tabSection && tabSection === panel.sourceSectionId && tabItem) {
        if (tabItem !== panel.itemId)
          target = { kind: 'tab-order', itemId: tabItem, sectionId: tabSection };
      } else if (
        tileId &&
        zone &&
        !spacer &&
        (active.kind === 'panel' || (active.tileId !== tileId && zone !== 'center'))
      ) {
        target = { kind: 'tile', tileId, zone };
      } else if (mainEdge && !spacer) {
        target = { kind: 'main-edge', edge: mainEdge };
      } else if (
        panel &&
        containerId &&
        (insert || hit?.closest('[data-layout-empty-container]'))
      ) {
        target = { kind: 'container-insert', containerId, sectionId: insertSection, side };
      } else if (panel && insert && floatingId && !spacer) {
        target = { kind: 'floating-insert', floatingId, sectionId: insertSection, side };
      } else if (panel && !spacer && targetSection && containerId) {
        target = { kind: 'container-section', containerId, sectionId: targetSection };
      } else if (panel && !spacer && targetSection && floatingId) {
        target = { kind: 'floating-section', floatingId, sectionId: targetSection };
      }
      setHoverTarget(target);
      return { tileId, containerId, floatingId, inMain };
    };

    const onPointerMove = (ev: PointerEvent) => {
      const active = dragItemRef.current;
      if (active) {
        const place = hitTest(ev, active);
        const position = ghostPosition.current;
        position.x = ev.clientX - position.offsetX;
        position.y = ev.clientY - position.offsetY;
        if (dragGhostRef.current)
          dragGhostRef.current.style.transform = `translate(${position.x}px, ${position.y}px)`;
        setDragPointer((previous) =>
          previous &&
          previous.tileId === place.tileId &&
          previous.containerId === place.containerId &&
          previous.floatingId === place.floatingId &&
          previous.inMain === place.inMain
            ? previous
            : place,
        );
        return;
      }

      const pending = pendingDragRef.current;
      if (!pending) return;

      const dist = Math.hypot(ev.clientX - pending.startX, ev.clientY - pending.startY);
      if (dist >= DRAG_THRESHOLD_PX) {
        dragItemRef.current = pending.candidate;
        pendingDragRef.current = null;
        ghostPosition.current = {
          x: ev.clientX - pending.offsetX,
          y: ev.clientY - pending.offsetY,
          offsetX: pending.offsetX,
          offsetY: pending.offsetY,
        };
        setDragItem(pending.candidate);
        setDragPointer(hitTest(ev, pending.candidate));
        setAddPanelOpen(false);
        setOptionsMenu(null);
        document.body.setAttribute('data-sink-dragging', 'true');
      }
    };

    const onPointerUp = (ev: PointerEvent) => {
      const active = dragItemRef.current;
      if (active) {
        hitTest(ev, active);
        const target = hoverTargetRef.current;
        if (target) mutateDraft((prev) => applyDropMutation(prev, active, target));
      }
      if (active || pendingDragRef.current) clearDragState();
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && (dragItemRef.current || pendingDragRef.current)) {
        ev.preventDefault();
        ev.stopPropagation();
        clearDragState();
      }
    };

    const onBlur = () => {
      if (dragItemRef.current || pendingDragRef.current) {
        clearDragState();
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onBlur);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', onBlur);

    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onBlur);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [clearDragState, isEditMode, mutateDraft, setHoverTarget]);

  const revealPanelById = useCallback(
    (panelId: PanelId) => {
      const current = editRef.current?.draft ?? committedLayoutRef.current;
      const enabled = enabledModulesRef.current;
      // Sink never changes the layout by itself to make room for a Panel.
      if (!canRevealPanel(current, panelId, enabled)) return;
      const loc = findPanelLocation(revealPanel(current, panelId, enabled), panelId);

      if (!loc) return;
      commitLiveLayout((prev) => revealPanel(prev, panelId, enabled));
      if (loc.host === 'container' && current.containers[loc.containerId].autoHide) {
        reportAutoRevealed(loc.containerId, true);
      }

      if (typeof document === 'undefined') return;
      const hostSide: IconPopupHostSide =
        loc.host !== 'container'
          ? 'floating'
          : loc.containerId === 'topBar'
            ? 'top'
            : loc.containerId === 'bottomBar'
              ? 'bottom'
              : loc.containerId === 'sidebar'
                ? 'left'
                : 'right';
      requestAnimationFrame(() => {
        const anchor = document.querySelector<HTMLElement>(`[data-sink-panel-icon="${panelId}"]`);
        // A Panel whose icon does something else (opens Settings, starts Edit Layout mode) has no popup.
        if (anchor && !PANEL_REGISTRY[panelId].iconClick) {
          setOpenIconPopup({
            panelId,
            anchorRect: anchor.getBoundingClientRect(),
            anchorElement: anchor,
            hostSide,
          });
        }
      });
    },
    [commitLiveLayout, reportAutoRevealed],
  );

  const onJumpToSteps = useCallback(
    (turnId: string, stepId?: string) => {
      revealPanelById('steps');
      setStepsJumpTarget((prev) => ({
        turnId,
        stepId,
        nonce: (prev?.nonce ?? 0) + 1,
      }));
    },
    [revealPanelById],
  );

  const value = useMemo<EditLayoutContextValue>(
    () => ({
      isEditMode,
      savingEditMode,
      layout,
      storedLayout,
      committedLayout,
      invariants,
      openIconPopup,
      setOpenIconPopup,
      toggleIconPopup,
      reportAutoRevealed,
      isContainerShown,
      reportCollapsedPanel,
      collapsedPanels,
      dragItem,
      dragPointer,
      hoverTarget,
      startPanelDrag,
      startTileDrag,
      optionsMenu,
      openOptionsMenu,
      closeOptionsMenu,
      addPanelOpen,
      addPanelAnchorEl,
      toggleAddPanel,
      closeAddPanel,
      enterEditMode,
      saveEditMode,
      exitEditMode,
      mutateDraft,
      commitLiveLayout,
      revealPanelById,
      openSettings: openSettingsClosingPopups,
      openStopWork,
      openShortcuts,
      openNewProject,
      openExistingFolder,
      projectDialogAsk,
      onJumpToSteps,
      stepsJumpTarget,
      onCopyText,
    }),
    [
      isEditMode,
      savingEditMode,
      layout,
      storedLayout,
      committedLayout,
      invariants,
      openIconPopup,
      toggleIconPopup,
      reportAutoRevealed,
      isContainerShown,
      reportCollapsedPanel,
      collapsedPanels,
      dragItem,
      dragPointer,
      hoverTarget,
      startPanelDrag,
      startTileDrag,
      optionsMenu,
      openOptionsMenu,
      closeOptionsMenu,
      addPanelOpen,
      addPanelAnchorEl,
      toggleAddPanel,
      closeAddPanel,
      enterEditMode,
      saveEditMode,
      exitEditMode,
      mutateDraft,
      commitLiveLayout,
      revealPanelById,
      openSettingsClosingPopups,
      openStopWork,
      openShortcuts,
      openNewProject,
      openExistingFolder,
      projectDialogAsk,
      onJumpToSteps,
      stepsJumpTarget,
      onCopyText,
    ],
  );

  return (
    <EditLayoutContext.Provider value={value}>
      {children}
      {dragItem && dragPointer ? (
        <div
          ref={dragGhostRef}
          aria-hidden="true"
          className="sink-drag-ghost"
          style={{
            position: 'fixed',
            left: 0,
            top: 0,
            transform: `translate(${ghostPosition.current.x}px, ${ghostPosition.current.y}px)`,
            zIndex: 1000,
            pointerEvents: 'none',
            minWidth: 136,
            maxWidth: 220,
            height: 40,
            padding: '0 12px',
            borderRadius: 'var(--radius-16)',
            background: 'var(--surface-4)',
            color: 'var(--text-1)',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            fontFamily: 'var(--font-sans)',
            fontSize: 14,
            fontWeight: 600,
            lineHeight: 1.4,
            boxSizing: 'border-box',
            userSelect: 'none',
          }}
        >
          <span
            style={{
              width: 18,
              flexShrink: 0,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <SinkIcon icon={resolveIconName(dragItem.icon)} size={18} color="currentColor" />
          </span>
          <span
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {dragItem.label}
          </span>
        </div>
      ) : null}
    </EditLayoutContext.Provider>
  );
}

export function useEditLayout(): EditLayoutContextValue {
  const ctx = useContext(EditLayoutContext);
  if (!ctx) {
    throw new Error('useEditLayout must be used within EditLayoutProvider');
  }
  return ctx;
}

export function useEditLayoutOptional(): EditLayoutContextValue | null {
  return useContext(EditLayoutContext);
}
