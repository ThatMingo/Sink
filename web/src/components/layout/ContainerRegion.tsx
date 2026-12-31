import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  CONTAINER_IDS,
  CONTAINER_LABELS,
  isHorizontalContainer,
  removePanelFromLayout,
  updateContainerConfig,
  type ContainerId,
  type LayoutSection,
  type MainEdge,
  type SpacerId,
} from '@sink/shared';
import {
  CONTAINER_CONTROLS,
  containerMinimum,
  iconsMinimum,
  narrowForPanels,
} from '../../lib/layout-sizing';
import { useSink } from '../../state/store';
import { SinkIconButton, SinkPill, type SinkIconName } from '../primitives';
import { useEditLayout } from './EditLayoutContext';
import { SectionLayout } from './SectionLayout';
import '../../styles/narrow-bar.css';

interface ContainerRegionProps {
  containerId: ContainerId;
  size: number;
  maxSize: number;
  /** The room this Container leaves for the show/hide buttons: above its sections, or left of them in a bar. */
  controlsRoom?: number;
  insetLeft?: number;
  insetRight?: number;
}

function SpacerSection({
  section,
  spacerId,
  containerId,
  isHoriz,
}: {
  section: LayoutSection;
  spacerId: SpacerId;
  containerId: ContainerId;
  isHoriz: boolean;
}) {
  const edit = useEditLayout();
  const [hovered, setHovered] = useState(false);

  const spacerRef = useRef<HTMLDivElement>(null);
  if (!edit.isEditMode) {
    return null;
  }

  return (
    <div
      ref={spacerRef}
      data-spacer-id={spacerId}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onPointerDown={(e) => {
        edit.startPanelDrag(e, {
          itemId: spacerId,
          label: 'Spacer',
          icon: 'minus',
          sourceSectionId: section.id,
          sourceContainerId: containerId,
        });
      }}
      onContextMenu={(e: ReactMouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        edit.openOptionsMenu({
          itemId: spacerId,
          containerId,
          sectionId: section.id,
          anchorX: e.clientX,
          anchorY: e.clientY,
        });
      }}
      className="sink-layout-spacer"
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        position: 'relative',
        boxSizing: 'border-box',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        border: '2px dashed var(--outline-dash)',
        borderRadius: isHoriz ? 'var(--radius-pill)' : 'var(--radius-10)',
        color: 'var(--text-4)',
        fontSize: 12,
        fontWeight: 600,
        cursor: 'grab',
        userSelect: 'none',
      }}
    >
      <span style={{ overflow: 'hidden', whiteSpace: 'nowrap' }}>Spacer</span>
      {hovered && !edit.dragItem ? (
        <span
          style={{
            position: 'absolute',
            right: 12,
            top: '50%',
            transform: 'translateY(-50%)',
            display: 'inline-flex',
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <SinkIconButton
            icon="x"
            size="S"
            tone="quiet"
            label="Remove spacer"
            onClick={(e) => {
              e.stopPropagation();
              edit.mutateDraft((prev) => removePanelFromLayout(prev, spacerId));
            }}
          />
        </span>
      ) : null}
    </div>
  );
}

/** The show/hide buttons, at one spot in the window's top-left corner (CONTAINER_CONTROLS). */
/** Each button's drawing has its line on the side where the Container is. */
const CONTAINER_ICONS: Record<ContainerId, SinkIconName> = {
  sidebar: 'sidebar',
  topBar: 'topbar',
  rightBar: 'rightbar',
  bottomBar: 'bottombar',
};

export function ContainerButtons({
  at = CONTAINER_CONTROLS,
  maxWidth,
}: {
  at?: { left: number; top: number };
  maxWidth?: number;
}) {
  const edit = useEditLayout();
  if (edit.layout.hideContainerToggleButtons) return null;
  const ids = CONTAINER_IDS.filter((id) => {
    const bar = edit.layout.containers[id];
    return bar.enabled && bar.canHide && (!bar.autoHide || edit.isContainerShown(id));
  });
  if (!ids.length) return null;
  return (
    <div data-container-buttons className="sink-container-buttons" style={{ ...at, maxWidth }}>
      {ids.map((id) => {
        const shown = edit.isContainerShown(id);
        return (
          <SinkIconButton
            key={id}
            icon={CONTAINER_ICONS[id]}
            size="M"
            tone="quiet"
            label={`${shown ? 'Hide' : 'Show'} ${CONTAINER_LABELS[id].toLowerCase()}`}
            onClick={() => {
              if (edit.layout.containers[id].autoHide) {
                edit.reportAutoRevealed(id, !shown);
              } else {
                edit.commitLiveLayout((layout) =>
                  updateContainerConfig(layout, id, { visible: !shown }),
                );
              }
            }}
          />
        );
      })}
    </div>
  );
}

export function ContainerRegion({
  containerId,
  size,
  maxSize,
  controlsRoom = 0,
  insetLeft = 0,
  insetRight = 0,
}: ContainerRegionProps) {
  const sink = useSink();
  const edit = useEditLayout();
  const containerRef = useRef<HTMLDivElement>(null);
  const container = edit.layout.containers[containerId];
  const horizontal = isHorizontalContainer(containerId);
  const shown = edit.isContainerShown(containerId);
  const autoHide = container.enabled && container.autoHide;
  const popupSide =
    containerId === 'sidebar'
      ? 'left'
      : containerId === 'rightBar'
        ? 'right'
        : containerId === 'topBar'
          ? 'top'
          : 'bottom';
  const { reportAutoRevealed } = edit;

  useEffect(() => {
    if (!autoHide) {
      reportAutoRevealed(containerId, false);
      return;
    }
    const edgeReached = (x: number, y: number) => {
      if (containerId === 'sidebar') return x <= 8;
      if (containerId === 'rightBar') return x >= window.innerWidth - 8;
      if (x <= 8 || x >= window.innerWidth - 8) return false;
      return containerId === 'topBar' ? y <= 8 : y >= window.innerHeight - 8;
    };
    const close = () => {
      if (edit.openIconPopup?.hostSide !== popupSide) reportAutoRevealed(containerId, false);
    };
    const onMove = (pointer: PointerEvent) => {
      if (pointer.pointerType === 'touch' || pointer.buttons || edit.dragItem) return;
      const { clientX: x, clientY: y } = pointer;
      if (edgeReached(x, y)) {
        reportAutoRevealed(containerId, true);
        return;
      }
      const rect = containerRef.current?.getBoundingClientRect();
      if (
        rect &&
        (x < rect.left - 4 || x > rect.right + 4 || y < rect.top - 4 || y > rect.bottom + 4)
      )
        close();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('blur', close);
    document.documentElement.addEventListener('pointerleave', close);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('blur', close);
      document.documentElement.removeEventListener('pointerleave', close);
    };
  }, [
    autoHide,
    containerId,
    edit.dragItem,
    edit.openIconPopup?.hostSide,
    popupSide,
    reportAutoRevealed,
  ]);

  const startOuterResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    const start = horizontal ? event.clientY : event.clientX;
    const sign = containerId === 'sidebar' || containerId === 'topBar' ? 1 : -1;
    const floor = containerMinimum(container, horizontal ? 'column' : 'row', edit.isEditMode);
    handle.setPointerCapture(event.pointerId);
    const move = (pointer: PointerEvent) => {
      const current = horizontal ? pointer.clientY : pointer.clientX;
      const next = Math.max(floor, Math.min(Math.floor(maxSize), size + sign * (current - start)));
      edit.commitLiveLayout((layout) => updateContainerConfig(layout, containerId, { size: next }));
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener(
      'lostpointercapture',
      () => handle.removeEventListener('pointermove', move),
      { once: true },
    );
  };

  if (!shown) return null;
  const markers = edit.dragItem?.kind === 'panel' && edit.dragPointer?.containerId === containerId;
  const hot =
    edit.hoverTarget?.kind === 'container-insert' && edit.hoverTarget.containerId === containerId;
  // Keep the frame inset at normal widths and give it back before clipping an icon. Counted from what the icons need, not
  // from the Container's own minimum, which is a little wider: that difference would all end up on their right.
  const sidePadding = horizontal
    ? 0
    : Math.min(10, Math.max(0, (size - iconsMinimum(container, 'row')) / 2));
  const edge: MainEdge =
    containerId === 'sidebar'
      ? 'right'
      : containerId === 'rightBar'
        ? 'left'
        : containerId === 'topBar'
          ? 'bottom'
          : 'top';
  const resizeStyle: CSSProperties = horizontal
    ? { left: 0, right: 0, height: 8, cursor: 'row-resize' }
    : { top: 0, bottom: 0, width: 8, cursor: 'col-resize' };

  return (
    <div
      ref={containerRef}
      role={horizontal ? (containerId === 'topBar' ? 'banner' : 'contentinfo') : 'complementary'}
      aria-label={CONTAINER_LABELS[containerId]}
      data-container-id={containerId}
      data-narrow={(!horizontal && narrowForPanels(container, size - 2 * sidePadding)) || undefined}
      className={horizontal ? 'sink-bar' : 'sink-side-panel'}
      style={{
        width: horizontal ? '100%' : size,
        height: horizontal ? size : '100%',
        display: 'flex',
        flexDirection: container.direction,
        flexShrink: 0,
        minWidth: 0,
        position: 'relative',
        paddingLeft: horizontal ? insetLeft : sidePadding,
        paddingRight: horizontal ? insetRight : sidePadding,
        zIndex: horizontal ? 30 : 35,
      }}
    >
      {controlsRoom ? (
        <div
          aria-hidden="true"
          style={{ [horizontal ? 'width' : 'height']: controlsRoom, flexShrink: 0 }}
        />
      ) : null}
      {containerId === 'topBar' &&
      (sink.wsState === 'reconnecting' || sink.wsState === 'disconnected') ? (
        <SinkPill
          kind="status"
          icon="warning"
          label={sink.wsState === 'reconnecting' ? 'Reconnecting…' : 'Offline'}
        />
      ) : null}
      {container.sections.length ? (
        <SectionLayout
          group={container}
          host={{ kind: 'container', containerId }}
          markers={markers}
          spacer={(section, axis) => (
            <SpacerSection
              section={section}
              spacerId={section.items[0] as SpacerId}
              containerId={containerId}
              isHoriz={axis === 'row'}
            />
          )}
        />
      ) : edit.isEditMode ? (
        <div
          data-layout-empty-container
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            display: 'grid',
            placeItems: 'center',
            border: hot ? '2px solid var(--accent)' : '2px dashed var(--outline-dash)',
            borderRadius: 'var(--radius-10)',
            textAlign: 'center',
            overflow: 'hidden',
            fontSize: 12,
            fontWeight: 600,
            color: 'var(--text-4)',
          }}
        >
          {horizontal || size > 100 ? `Drop in ${CONTAINER_LABELS[containerId]}` : '+'}
        </div>
      ) : null}
      <div
        role="separator"
        aria-orientation={horizontal ? 'horizontal' : 'vertical'}
        aria-label={`Resize ${CONTAINER_LABELS[containerId]}`}
        onPointerDown={startOuterResize}
        style={{
          position: 'absolute',
          [edge]: -4,
          zIndex: 25,
          touchAction: 'none',
          ...resizeStyle,
        }}
      />
    </div>
  );
}
