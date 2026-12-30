import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  type SectionAlign,
  PANEL_REGISTRY,
  isHorizontalContainer,
  isPanelId,
  setActiveSectionTab,
  toggleTileVisible,
  type ContainerId,
  type LayoutSection,
  type PanelId,
} from '@sink/shared';
import { SinkIcon, SinkIconButton, SinkSign, type SinkIconName } from '../primitives';
import {
  useEditLayout,
  type IconPopupHostSide,
  type OptionsMenuTarget,
  type PanelDragSource,
} from './EditLayoutContext';
import {
  CHROME_REOPEN_ROOM,
  EDIT_LAYOUT_CONTROLS_HEIGHT,
  EDIT_LAYOUT_CONTROLS_WIDTH,
  ICON_GAP,
  ICON_MARGIN,
  ICON_SIZE,
  hasOneSize,
  shouldCollapsePanel,
} from '../../lib/layout-sizing';
import { PanelContent, usePanelSignBadge } from './PanelRegistry';

export type SectionHost =
  | { kind: 'tile'; tileId: string }
  | { kind: 'container'; containerId: ContainerId }
  | { kind: 'floating'; floatingId: string };

export interface SectionFrameProps {
  section: LayoutSection;
  host: SectionHost;
  isDropHot?: boolean;
  style?: CSSProperties;
  /** Optional pointerdown on tab bar empty space (used by Floating normal-mode drag) */
  onHeaderPointerDown?: (e: ReactPointerEvent<HTMLDivElement>) => void;
}

function getHostSide(host: SectionHost): IconPopupHostSide {
  if (host.kind === 'container') {
    if (host.containerId === 'topBar') return 'top';
    if (host.containerId === 'bottomBar') return 'bottom';
    if (host.containerId === 'sidebar') return 'left';
    return 'right';
  }
  return 'floating';
}

function getPlaceBg(host: SectionHost): string {
  if (host.kind === 'container' && isHorizontalContainer(host.containerId)) {
    return 'var(--surface-0)';
  }
  return 'var(--surface-2)';
}

function buildDragSource(panelId: PanelId, sectionId: string, host: SectionHost): PanelDragSource {
  const meta = PANEL_REGISTRY[panelId];
  return {
    itemId: panelId,
    label: meta.label,
    icon: meta.icon,
    sourceSectionId: sectionId,
    ...(host.kind === 'container' ? { sourceContainerId: host.containerId } : {}),
    ...(host.kind === 'tile' ? { sourceTileId: host.tileId } : {}),
    ...(host.kind === 'floating' ? { sourceFloatingId: host.floatingId } : {}),
  };
}

const FLEX_EDGE = { start: 'flex-start', center: 'center', end: 'flex-end' } as const;
/**
 * Icons sit where the section's Align says, in a row or a column. When nobody chose: at the top left, or in the middle
 * across when the whole Sidebar or Right Bar is too narrow for its Panels (--sink-icons-x, set in narrow-bar.css).
 */
function iconPlacement(column: boolean, align: SectionAlign | undefined): CSSProperties {
  const x = align?.x ? FLEX_EDGE[align.x] : 'var(--sink-icons-x, flex-start)';
  const y = FLEX_EDGE[align?.y ?? 'start'];
  return column
    ? { flexDirection: 'column', justifyContent: y, alignItems: x, alignContent: x }
    : { flexDirection: 'row', justifyContent: x, alignItems: y, alignContent: y };
}

function buildOptionsTarget(
  panelId: PanelId,
  sectionId: string,
  host: SectionHost,
  anchorX: number,
  anchorY: number,
): OptionsMenuTarget {
  return {
    itemId: panelId,
    sectionId,
    anchorX,
    anchorY,
    ...(host.kind === 'container' ? { containerId: host.containerId } : {}),
    ...(host.kind === 'tile' ? { tileId: host.tileId } : {}),
    ...(host.kind === 'floating' ? { floatingId: host.floatingId } : {}),
  };
}

const PanelBody = memo(function PanelBody({
  panelId,
  inContainer,
  dragging,
  cornerRoom,
  editing,
}: {
  panelId: PanelId;
  inContainer?: ContainerId;
  dragging: boolean;
  /** The Tile's x or the options button sits over the Panel's top row, which leaves room for it (panelPadding.ts). */
  cornerRoom: boolean;
  /** In Edit Layout mode, what has no room beside the options button is cut off there, never under it. */
  editing: boolean;
}) {
  return (
    <div
      style={{
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        pointerEvents: dragging ? 'none' : undefined,
        userSelect: dragging ? 'none' : undefined,
        // A Sidebar or Right Bar already pads its sections: Panels there add no padding of their own.
        ...(inContainer === 'sidebar' || inContainer === 'rightBar'
          ? ({ '--sink-panel-pad': '0px' } as CSSProperties)
          : {}),
        ...(cornerRoom
          ? ({
              '--sink-close-room': `${CORNER_BUTTON_ROOM}px`,
              ...(editing ? { '--sink-corner-clip': 'clip' } : {}),
            } as CSSProperties)
          : {}),
      }}
    >
      <PanelContent panelId={panelId} inContainer={inContainer} />
    </div>
  );
});

/**
 * Single Panel-as-icon button with PanelIcons-Dark.dc.html signs, popup toggle,
 * Edit Mode drag & right-click Options support.
 */
function PanelIconButtonEntry({
  panelId,
  sectionId,
  host,
  placeBg,
}: {
  panelId: PanelId;
  sectionId: string;
  host: SectionHost;
  placeBg: string;
}) {
  const edit = useEditLayout();
  const sign = usePanelSignBadge(panelId);
  const meta = PANEL_REGISTRY[panelId];
  const hostSide = getHostSide(host);
  const isOpen = edit.openIconPopup?.panelId === panelId;
  const isDragged = edit.dragItem?.kind === 'panel' && edit.dragItem.itemId === panelId;

  return (
    <span
      data-sink-panel-icon={panelId}
      data-sink-panel-icon-trigger="true"
      onPointerDown={(e) => {
        if (!edit.isEditMode) return;
        // Every icon moves the same way in Edit Layout mode; a press that doesn't move still clicks.
        edit.startPanelDrag(e, buildDragSource(panelId, sectionId, host));
      }}
      onContextMenu={(e: ReactMouseEvent) => {
        if (!edit.isEditMode) return;
        e.preventDefault();
        e.stopPropagation();
        edit.openOptionsMenu(buildOptionsTarget(panelId, sectionId, host, e.clientX, e.clientY));
      }}
      style={{
        position: 'relative',
        display: 'inline-flex',
        flexShrink: 0,
        opacity: isDragged ? 0.35 : 1,
        cursor: edit.isEditMode ? 'grab' : undefined,
      }}
    >
      <SinkIconButton
        icon={meta.icon as SinkIconName}
        size="L"
        iconSize={meta.iconSize}
        active={isOpen}
        label={meta.label}
        badge={sign.renderIconBadge(placeBg)}
        onClick={(e) => {
          if (edit.dragItem) return;
          // Opening Settings or Edit Layout from an icon closes any other icon popup (openSettings does it itself).
          if (meta.iconClick === 'open-settings') {
            edit.openSettings();
          } else if (meta.iconClick === 'enter-edit-layout' && !edit.isEditMode) {
            edit.setOpenIconPopup(null);
            edit.enterEditMode();
          } else {
            edit.toggleIconPopup(panelId, e.currentTarget, hostSide);
          }
        }}
      />
    </span>
  );
}

/** What the x of a Tile, or the options button, takes from the Panel's top row: the button and the gap beside it. */
const CORNER_BUTTON_ROOM = 34;

/**
 * Single tab inside a multi-panel SectionFrame tab strip (`SinkTabs kind='sidebar'` style),
 * with signs, live selection, Edit Mode tab reordering & drag-out.
 */
function SectionTabButton({
  panelId,
  sectionId,
  host,
  selected,
  onSelect,
}: {
  panelId: PanelId;
  sectionId: string;
  host: SectionHost;
  selected: boolean;
  onSelect: () => void;
}) {
  const edit = useEditLayout();
  const sign = usePanelSignBadge(panelId, !selected);
  const meta = PANEL_REGISTRY[panelId];

  const isDraggingThisTab = edit.dragItem?.kind === 'panel' && edit.dragItem.itemId === panelId;
  const target = edit.hoverTarget;
  const isReorderTarget =
    target?.kind === 'tab-order' && target.sectionId === sectionId && target.itemId === panelId;

  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      aria-label={meta.label}
      title={meta.label}
      className="sink-tab"
      data-layout-tab={panelId}
      onPointerDown={(e) => {
        if (!edit.isEditMode) {
          e.stopPropagation();
          return;
        }
        edit.startPanelDrag(e, buildDragSource(panelId, sectionId, host));
      }}
      onContextMenu={(e: ReactMouseEvent) => {
        if (!edit.isEditMode) return;
        e.preventDefault();
        e.stopPropagation();
        edit.openOptionsMenu(buildOptionsTarget(panelId, sectionId, host, e.clientX, e.clientY));
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (edit.dragItem) return;
        onSelect();
      }}
      style={{
        // Tabs are 50px wide, and give up room down to their icon before the strip has to scroll.
        width: sign.count || sign.tabSigns.length > 0 ? undefined : 50,
        minWidth: 34,
        flex: '0 1 auto',
        overflow: 'hidden',
        height: 24,
        padding: sign.count || sign.tabSigns.length > 0 ? '0 8px' : '0 10px',
        gap: 4,
        outline: isReorderTarget ? '2px solid var(--accent)' : undefined,
        ...(isDraggingThisTab
          ? {
              border: '2px dashed var(--outline-dash)',
              background: 'transparent',
            }
          : {}),
      }}
    >
      {!isDraggingThisTab ? (
        <>
          <SinkIcon icon={meta.icon as SinkIconName} size={17} color="currentColor" />
          {sign.count !== undefined && sign.count > 0 ? (
            <span style={{ fontSize: 11, fontWeight: 700 }}>{sign.count}</span>
          ) : null}
          {sign.tabSigns.map((sg, idx) => (
            <SinkSign key={`${sg}-${idx}`} kind={sg} />
          ))}
        </>
      ) : null}
    </button>
  );
}

export function SectionFrame({
  section,
  host,
  isDropHot = false,
  style,
  onHeaderPointerDown,
}: SectionFrameProps) {
  const edit = useEditLayout();
  const rootRef = useRef<HTMLDivElement>(null);

  const panelIds = useMemo(
    () => section.items.filter((item): item is PanelId => isPanelId(item)),
    [section.items],
  );

  // A section holding only Panels that have one size (Settings, Edit Layout) shows them all at once, like icons.
  const allOneSize = panelIds.length > 0 && panelIds.every(hasOneSize);

  const activePanelId: PanelId | null = useMemo(() => {
    if (isPanelId(section.activeItemId) && panelIds.includes(section.activeItemId)) {
      return section.activeItemId;
    }
    return panelIds[0] ?? null;
  }, [section.activeItemId, panelIds]);

  const inHorizontalBar = host.kind === 'container' && isHorizontalContainer(host.containerId);
  const inContainer = host.kind === 'container' ? host.containerId : undefined;
  const placeBg = getPlaceBg(host);
  // A Sidebar or Right Bar already has a margin around its sections; a Tile or Floating has none.
  const tabsTop = host.kind === 'container' ? 4 : 8;
  // The content of a Panel in a Top Bar or Bottom Bar section. Every Panel there is measured the same way:
  // its smallest width (below it, the Panel turns into an icon) and its own width (what it takes before anyone
  // resizes it). Both are kept while the Panel is an icon, so it keeps its place and comes back the same.
  const contentRef = useRef<HTMLDivElement>(null);
  const contentSizes = useRef(new Map<PanelId, { min: number; natural: number }>());
  const measureContent = () => {
    const content = contentRef.current;
    const root = rootRef.current;
    if (!inHorizontalBar || !content || !root || !activePanelId) return;
    const extra = root.getBoundingClientRect().width - content.getBoundingClientRect().width;
    const saved = content.style.cssText;
    content.style.position = 'absolute';
    content.style.visibility = 'hidden';
    content.style.flex = 'none';
    content.style.overflow = 'hidden';
    content.style.width = '0px';
    const min = content.scrollWidth;
    content.style.width = 'max-content';
    const natural = content.getBoundingClientRect().width;
    content.style.cssText = saved;
    const sizes = { min: Math.ceil(min + extra), natural: Math.ceil(natural + extra) };
    contentSizes.current.set(activePanelId, sizes);
    root.dataset.contentMin = String(sizes.min);
    root.dataset.contentNatural = String(sizes.natural);
  };

  const activeMeta = activePanelId ? PANEL_REGISTRY[activePanelId] : null;

  const sidePadding = edit.isEditMode && host.kind === 'container' && !inHorizontalBar;
  const [collapseAxes, setCollapseAxes] = useState<ReadonlyMap<PanelId, number>>(() => new Map());
  const [isTall, setIsTall] = useState(false);
  const collapseMode = useRef(edit.isEditMode);
  // Entering or leaving Edit Layout mode decides afresh whether a Panel fits, whatever it was before. It holds until
  // the places have their new sizes: right after the switch a section still has the size of the other mode.
  const decideAfresh = useRef(false);

  useLayoutEffect(() => {
    const element = rootRef.current;
    if (!element) return;
    if (collapseMode.current !== edit.isEditMode) decideAfresh.current = true;
    collapseMode.current = edit.isEditMode;
    const evaluate = () => {
      // The room inside the padding a full Panel gets is what it has. Counted the same way whether it shows in full
      // or as an icon, so the choice can't flip back and forth.
      const box = element.getBoundingClientRect();
      const width = box.width - (sidePadding ? 16 : 0);
      const height = box.height;
      if (box.width <= 0 || box.height <= 0) return;
      setIsTall(height > width);
      measureContent();
      const usePreviousSize = !decideAfresh.current;
      setCollapseAxes((previous) => {
        const next = new Map<PanelId, number>();
        for (const id of panelIds) {
          const meta = PANEL_REGISTRY[id];
          if (meta.iconOnly) continue;
          const state = usePreviousSize ? (previous.get(id) ?? 0) : 0;
          const editingPanel = Boolean(meta.inlineEditControls) && edit.isEditMode;
          // A solo Edit Layout section in a horizontal bar already has the controls' minimum width.
          const needsControlsWidth = editingPanel && (!inHorizontalBar || panelIds.length > 1);
          const need = inHorizontalBar ? (contentSizes.current.get(id)?.min ?? 0) : 0;
          // Beside other buttons in one section, Edit Layout's three buttons need room next to them too.
          const besideOthers =
            allOneSize && !inHorizontalBar ? (panelIds.length - 1) * (ICON_SIZE + ICON_GAP) : 0;
          const minWidth = Math.max(
            needsControlsWidth ? EDIT_LAYOUT_CONTROLS_WIDTH + besideOthers : meta.minWidth,
            need,
          );
          const minHeight = editingPanel ? EDIT_LAYOUT_CONTROLS_HEIGHT : meta.minHeight;
          const reopenRoom = meta.chromePanel ? CHROME_REOPEN_ROOM : undefined;
          const narrow = shouldCollapsePanel(width, minWidth, Boolean(state & 1), reopenRoom);
          if (allOneSize && inHorizontalBar && panelIds.length > 1) continue;
          const topRow = panelIds.length > 1 && !allOneSize ? 40 : 0;
          const short = shouldCollapsePanel(
            height,
            minHeight + topRow,
            Boolean(state & 2),
            reopenRoom,
          );
          if (narrow || short) next.set(id, Number(narrow) + Number(short) * 2);
        }
        return next.size === previous.size &&
          [...next].every(([id, state]) => previous.get(id) === state)
          ? previous
          : next;
      });
    };
    evaluate();
    const evaluateSettled = () => {
      evaluate();
      const box = element.getBoundingClientRect();
      if (box.width > 0 && box.height > 0) decideAfresh.current = false;
    };
    const observer = new ResizeObserver(evaluateSettled);
    observer.observe(element, { box: 'border-box' });
    const content = contentRef.current;
    const contentObserver = new ResizeObserver(evaluateSettled);
    if (content) {
      contentObserver.observe(content);
      for (const child of Array.from(content.children)) contentObserver.observe(child);
    }
    return () => {
      observer.disconnect();
      contentObserver.disconnect();
    };
    // measureContent is a new function on every render but reads only refs and values listed here; listing it would
    // measure again on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    edit.isEditMode,
    inHorizontalBar,
    sidePadding,
    allOneSize,
    panelIds,
    activePanelId,
    collapseAxes,
  ]);

  const { reportCollapsedPanel } = edit;
  useEffect(
    () => () => {
      for (const id of panelIds) reportCollapsedPanel(id, false);
    },
    [panelIds, reportCollapsedPanel],
  );
  useEffect(() => {
    for (const id of panelIds) reportCollapsedPanel(id, collapseAxes.has(id));
  }, [panelIds, collapseAxes, reportCollapsedPanel]);

  const isCollapsed = activePanelId !== null && collapseAxes.has(activePanelId);
  if (!activePanelId || !activeMeta) return null;

  // A lone Panel that shows its own controls in place in Edit Layout mode (Edit Layout), and a lone button (Settings).
  const isInlineControlsSolo = panelIds.length === 1 && Boolean(activeMeta.inlineEditControls);
  const isButtonSolo = panelIds.length === 1 && Boolean(activeMeta.iconOnly);
  const isChromeSolo =
    panelIds.length === 1 && Boolean(activeMeta.chromePanel || activeMeta.iconOnly);

  // Dashed Edit Mode outline styling per host (EditLayout-Dark.dc.html & Floatings-Dark.dc.html)
  const showDashedOutline =
    edit.isEditMode && host.kind !== 'tile' && !(isInlineControlsSolo && inHorizontalBar);
  const outlineRadius = inHorizontalBar
    ? 'var(--radius-pill)'
    : host.kind === 'container'
      ? 'var(--radius-10)'
      : 'var(--radius-20)';
  const outlineBorder = isDropHot ? '2px solid var(--accent)' : '2px dashed var(--outline-dash)';

  // A Panel that has one size (Settings, Edit Layout…) is just buttons: alone in its section it has no room for an
  // options button, so its options open with a right-click, wherever it is.
  // In Edit Layout mode the dashed outline draws over the section's edge, so nothing inside moves.
  const outlineOverlay = showDashedOutline ? (
    <span
      aria-hidden="true"
      style={{
        position: 'absolute',
        inset: 0,
        border: outlineBorder,
        borderRadius: outlineRadius,
        pointerEvents: 'none',
        zIndex: 4,
      }}
    />
  ) : null;

  const showOptionsButton = edit.isEditMode && !isCollapsed && !allOneSize;

  const handleSectionPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!edit.isEditMode) return;
    // Every Panel moves the same way: press anywhere on it and drag. A press that doesn't move still clicks,
    // so the Edit Layout Panel's own buttons keep working.
    edit.startPanelDrag(e, buildDragSource(activePanelId, section.id, host));
  };

  const handleSectionContextMenu = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!edit.isEditMode) return;
    e.preventDefault();
    e.stopPropagation();
    edit.openOptionsMenu(buildOptionsTarget(activePanelId, section.id, host, e.clientX, e.clientY));
  };

  // In line with the tabs, or with the Panel's title when it is alone.
  const cornerTop = panelIds.length > 1 ? tabsTop : host.kind === 'container' ? 2 : 10;
  const optionsButton = showOptionsButton ? (
    <span
      className={inHorizontalBar ? 'sink-bar-section-options' : undefined}
      style={
        inHorizontalBar
          ? undefined
          : {
              position: 'absolute',
              top: cornerTop,
              right: 10,
              zIndex: 5,
              display: 'flex',
            }
      }
      onPointerDown={(e) => e.stopPropagation()}
    >
      <SinkIconButton
        icon="more"
        size="M"
        active
        surface="composer"
        label={`${activeMeta.label} options`}
        onClick={(e) => {
          e.stopPropagation();
          const rect = e.currentTarget.getBoundingClientRect();
          edit.openOptionsMenu(
            buildOptionsTarget(activePanelId, section.id, host, rect.right - 220, rect.bottom + 6),
          );
        }}
      />
    </span>
  ) : null;

  // ---- Collapsed to Panel-as-icon mode ----
  // ---- Only icons: every Panel shown at once, laid out the way the section is shaped ----
  // A row when the section is wider than tall, a column when it's taller, wrapping when full. In a Top or Bottom
  // Bar always a row. Settings and Edit Layout count as icons here: their full form is a button.
  if (allOneSize && (!inHorizontalBar || panelIds.length > 1)) {
    const column = !inHorizontalBar && isTall;
    return (
      <div
        ref={rootRef}
        data-section-id={section.id}
        data-icon-group={column ? 'column' : 'row'}
        data-collapsed={isCollapsed || undefined}
        onContextMenu={handleSectionContextMenu}
        style={{
          position: 'relative',
          boxSizing: 'border-box',
          display: 'flex',
          ...(inHorizontalBar
            ? { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start' }
            : iconPlacement(column, section.align)),
          flexWrap: inHorizontalBar ? 'nowrap' : 'wrap',
          gap: 4,
          flex: 1,
          width: inHorizontalBar ? undefined : '100%',
          height: '100%',
          minWidth: 0,
          minHeight: 0,
          overflow: 'hidden',
          padding: inHorizontalBar ? '0 4px' : ICON_MARGIN,
          borderRadius: outlineRadius,
          ...style,
        }}
      >
        {outlineOverlay}
        {panelIds.map((pid) =>
          PANEL_REGISTRY[pid].inlineEditControls && edit.isEditMode && !collapseAxes.has(pid) ? (
            <span
              key={pid}
              data-sink-panel-inline={pid}
              style={{
                display: 'inline-flex',
                flexShrink: 0,
                cursor: edit.isEditMode ? 'grab' : undefined,
              }}
              onPointerDown={(e) => {
                if (!edit.isEditMode) return;
                e.stopPropagation();
                edit.startPanelDrag(e, buildDragSource(pid, section.id, host));
              }}
              onContextMenu={(e) => {
                if (!edit.isEditMode) return;
                e.preventDefault();
                e.stopPropagation();
                edit.openOptionsMenu(
                  buildOptionsTarget(pid, section.id, host, e.clientX, e.clientY),
                );
              }}
            >
              <PanelContent panelId={pid} />
            </span>
          ) : (
            <PanelIconButtonEntry
              key={pid}
              panelId={pid}
              sectionId={section.id}
              host={host}
              placeBg={placeBg}
            />
          ),
        )}
      </div>
    );
  }

  if (isCollapsed) {
    // Icons follow the section's shape, the same as above.
    const stackVertical = !inHorizontalBar && isTall;

    return (
      <div
        ref={rootRef}
        data-section-id={section.id}
        data-icon-group={stackVertical ? 'column' : 'row'}
        data-collapsed="true"
        data-too-narrow={panelIds.some((id) => (collapseAxes.get(id) ?? 0) & 1) || undefined}
        data-content-min={
          inHorizontalBar ? contentSizes.current.get(activePanelId)?.min : undefined
        }
        data-content-natural={
          inHorizontalBar ? contentSizes.current.get(activePanelId)?.natural : undefined
        }
        onContextMenu={handleSectionContextMenu}
        style={{
          flex: 1,
          width: '100%',
          height: '100%',
          overflow: 'auto',
          position: 'relative',
          boxSizing: 'border-box',
          display: 'flex',
          ...(inHorizontalBar
            ? { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }
            : iconPlacement(stackVertical, section.align)),
          flexWrap: inHorizontalBar ? 'nowrap' : 'wrap',
          gap: 4,
          padding: inHorizontalBar ? 0 : ICON_MARGIN,
          background:
            host.kind === 'floating' || host.kind === 'tile' ? 'var(--surface-2)' : 'transparent',
          borderRadius: outlineRadius,
          border: inHorizontalBar && showDashedOutline ? outlineBorder : undefined,
          minWidth: 0,
          minHeight: 0,
          // In a Top Bar or Bottom Bar, the icon keeps its Panel's own width as its preferred width, so the Panel
          // comes back when there's room again.
          ...(inHorizontalBar && contentSizes.current.get(activePanelId)
            ? {
                width: Math.max(
                  contentSizes.current.get(activePanelId)!.natural,
                  contentSizes.current.get(activePanelId)!.min + CHROME_REOPEN_ROOM,
                ),
                maxWidth: '100%',
              }
            : {}),
          ...style,
        }}
      >
        {inHorizontalBar ? null : outlineOverlay}
        {panelIds.map((pid) => (
          <PanelIconButtonEntry
            key={pid}
            panelId={pid}
            sectionId={section.id}
            host={host}
            placeBg={placeBg}
          />
        ))}
      </div>
    );
  }

  // ---- Horizontal Bar chrome panel (Breadcrumb, View, Edit Layout, Settings) ----
  if (inHorizontalBar && isChromeSolo) {
    return (
      <div
        ref={rootRef}
        data-section-id={section.id}
        data-collapsed={isCollapsed || undefined}
        data-content-min={contentSizes.current.get(activePanelId)?.min}
        data-content-natural={contentSizes.current.get(activePanelId)?.natural}
        onPointerDown={handleSectionPointerDown}
        onContextMenu={handleSectionContextMenu}
        style={{
          position: 'relative',
          boxSizing: 'border-box',
          display: 'flex',
          alignItems: 'center',
          overflow: 'hidden',
          minWidth: 0,
          height: '100%',
          flex: 1,
          outline: showDashedOutline ? outlineBorder : undefined,
          outlineOffset: -2,
          borderRadius: showDashedOutline ? 'var(--radius-pill)' : undefined,
          paddingInline: edit.isEditMode && !isInlineControlsSolo ? 4 : undefined,
          cursor: edit.isEditMode && !isInlineControlsSolo ? 'grab' : undefined,
          ...style,
        }}
      >
        <div
          ref={contentRef}
          style={{
            display: 'flex',
            alignItems: 'center',
            minWidth: 0,
            flex: 1,
            overflow: 'hidden',
            pointerEvents: edit.dragItem && !isInlineControlsSolo ? 'none' : undefined,
          }}
        >
          <PanelContent panelId={activePanelId} inContainer={inContainer} />
        </div>
        {optionsButton}
      </div>
    );
  }

  // ---- Settings icon-only panel in vertical container (Sidebar / Right Bar) ----
  if (isButtonSolo && host.kind === 'container') {
    return (
      <div
        ref={rootRef}
        data-section-id={section.id}
        onPointerDown={handleSectionPointerDown}
        onContextMenu={handleSectionContextMenu}
        style={{
          position: 'relative',
          boxSizing: 'border-box',
          display: 'flex',
          ...iconPlacement(false, section.align),
          flex: 1,
          minHeight: 0,
          padding: ICON_MARGIN,
          borderRadius: outlineRadius,
          flexShrink: 0,
          cursor: edit.isEditMode ? 'grab' : undefined,
          ...style,
        }}
      >
        {outlineOverlay}
        <PanelIconButtonEntry
          panelId={activePanelId}
          sectionId={section.id}
          host={host}
          placeBg={placeBg}
        />
      </div>
    );
  }

  // ---- Full Panel Section (Tile, Vertical Container, or Floating) ----
  // The x hides the whole Tile, the same as its View entry. In Edit Layout mode the options button has its place, and
  // the same room, so the Panel doesn't move when the mode starts or ends.
  const closeTileId = host.kind === 'tile' && !edit.isEditMode ? host.tileId : null;
  const hasTabs = panelIds.length > 1;
  // A row of buttons (View, Breadcrumb…) has no top row of its own to leave room in.
  const cornerButton = !hasTabs && (closeTileId !== null || showOptionsButton);
  const cornerBesidePanel = cornerButton && Boolean(activeMeta.chromePanel);
  const showFloatingBg = host.kind === 'floating' || host.kind === 'tile';

  return (
    <div
      ref={rootRef}
      data-section-id={section.id}
      data-full-panel
      onPointerDown={handleSectionPointerDown}
      onContextMenu={handleSectionContextMenu}
      style={{
        position: 'relative',
        boxSizing: 'border-box',
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        background: showFloatingBg ? 'var(--surface-2)' : 'transparent',
        paddingInline: sidePadding ? 8 : undefined,
        borderRadius: showFloatingBg ? 'var(--radius-20)' : outlineRadius,
        overflow: 'hidden',
        cursor: edit.isEditMode && !isInlineControlsSolo ? 'grab' : undefined,
        ...style,
      }}
    >
      {/* Multi-panel tab strip (shown when >1 panel in section) */}
      {panelIds.length > 1 ? (
        <div
          onPointerDown={(e) => {
            if (!edit.isEditMode && onHeaderPointerDown) {
              onHeaderPointerDown(e);
            }
          }}
          style={{
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            // Leave room for the options button or the x, so it never covers a tab.
            padding:
              showOptionsButton || closeTileId
                ? `${tabsTop}px 48px 4px 10px`
                : `${tabsTop}px 10px 4px`,
            flexShrink: 0,
            zIndex: 2,
          }}
        >
          <div
            role="tablist"
            aria-label="Section panels"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              padding: 3,
              gap: 2,
              borderRadius: 'var(--radius-pill)',
              background: 'var(--surface-1)',
              maxWidth: '100%',
              overflowX: 'auto',
            }}
          >
            {panelIds.map((pid) => (
              <SectionTabButton
                key={pid}
                panelId={pid}
                sectionId={section.id}
                host={host}
                selected={pid === activePanelId}
                onSelect={() => {
                  edit.commitLiveLayout((prev) => setActiveSectionTab(prev, section.id, pid));
                }}
              />
            ))}
          </div>
        </div>
      ) : null}

      {/* Only the selected, full Panel mounts its content. In Edit Layout mode a right-click anywhere on it opens the
          Panel's options, so it is taken before the Panel's own menus (a file's, a session's) get it. */}
      <div
        onContextMenuCapture={handleSectionContextMenu}
        style={{
          flex: 1,
          minHeight: 0,
          minWidth: 0,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          // A Sidebar's or Right Bar's section has a margin of its own; elsewhere the button sits 10 from the edge.
          marginRight: cornerBesidePanel
            ? CORNER_BUTTON_ROOM + (host.kind === 'container' ? 0 : 10)
            : undefined,
        }}
      >
        <PanelBody
          panelId={activePanelId}
          inContainer={inContainer}
          cornerRoom={cornerButton && !cornerBesidePanel}
          editing={edit.isEditMode}
          dragging={Boolean(edit.dragItem)}
        />
      </div>

      {/* Edit Mode dashed outline overlay */}
      {showDashedOutline ? (
        <span
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: 0,
            border: outlineBorder,
            borderRadius: outlineRadius,
            pointerEvents: 'none',
            zIndex: 4,
          }}
        />
      ) : null}

      {optionsButton}
      {closeTileId ? (
        <span
          style={{ position: 'absolute', top: cornerTop, right: 10, zIndex: 7 }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <SinkIconButton
            icon="x"
            size="M"
            tone="quiet"
            className="sink-over-text"
            label={`Close ${panelIds.map((id) => PANEL_REGISTRY[id].label).join(', ')}`}
            onClick={() =>
              edit.commitLiveLayout((prev) => toggleTileVisible(prev, closeTileId, false))
            }
          />
        </span>
      ) : null}
    </div>
  );
}
