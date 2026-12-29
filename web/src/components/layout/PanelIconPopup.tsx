import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { PANEL_REGISTRY, updatePopupSize, type PanelId } from '@sink/shared';
import { hasOneSize } from '../../lib/layout-sizing';
import { useEditLayout } from './EditLayoutContext';
import { PanelContent } from './PanelRegistry';

export interface PanelIconPopupProps {
  mainAreaRef: RefObject<HTMLDivElement | null>;
}

type ResizeEdge = 'left' | 'right' | 'top' | 'bottom' | 'tl' | 'tr' | 'bl' | 'br';

const POPUP_FRAME_PADDING = 6;
const VIEWPORT_MARGIN = 6;

function clamp(n: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(max, Math.max(min, n));
}

export function PanelIconPopup({ mainAreaRef }: PanelIconPopupProps) {
  const edit = useEditLayout();
  const popup = edit.openIconPopup;
  const popupRef = useRef<HTMLDivElement>(null);

  const [liveSize, setLiveSize] = useState<{ width: number; height: number } | null>(null);
  const [, setViewportTick] = useState(0);

  // Reset liveSize when switching panels
  const panelId = popup?.panelId ?? null;
  useEffect(() => {
    setLiveSize(null);
  }, [panelId]);

  // The main area's boundary moves when a bar is resized, shown, or hidden.
  useEffect(() => {
    if (!popup || !mainAreaRef.current) return;
    const onResize = () => setViewportTick((tick) => tick + 1);
    const observer = new ResizeObserver(onResize);
    observer.observe(mainAreaRef.current);
    window.addEventListener('resize', onResize);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, [popup, mainAreaRef]);

  // Dismiss on outside click or Escape
  useEffect(() => {
    if (!popup) return;
    const onKeyDown = (e: KeyboardEvent) => {
      // A dialog or a large picture over the popup takes its own Escape first.
      if (document.querySelector('.sink-overlay')) return;
      if (e.key === 'Escape' && !popupRef.current?.querySelector('[popover]:popover-open')) {
        e.stopPropagation();
        edit.setOpenIconPopup(null);
      }
    };
    // Window + capture + pointerdown: Dockview and drag handles stop or prevent mouse events, so a plain
    // document mousedown listener missed some presses and the popup stayed open.
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (popupRef.current && popupRef.current.contains(target)) return;
      // Ignore clicks on icon buttons that manage toggling themselves
      if (target.closest('[data-sink-panel-icon-trigger="true"]')) return;
      // Ignore clicks inside SinkDialog / fixed portal overlays
      if (target.closest('.sink-overlay')) return;
      edit.setOpenIconPopup(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [popup, edit]);

  const startResize = useCallback(
    (edge: ResizeEdge, currentW: number, currentH: number, pid: PanelId) =>
      (downEv: ReactPointerEvent<HTMLDivElement>) => {
        downEv.preventDefault();
        downEv.stopPropagation();
        const meta = PANEL_REGISTRY[pid];
        const minW = meta.minWidth + POPUP_FRAME_PADDING * 2;
        const minH = meta.minHeight + POPUP_FRAME_PADDING * 2;
        const maxW = Math.max(minW, window.innerWidth - VIEWPORT_MARGIN * 2);
        const maxH = Math.max(minH, window.innerHeight - VIEWPORT_MARGIN * 2);
        const startX = downEv.clientX;
        const startY = downEv.clientY;
        let lastW = currentW;
        let lastH = currentH;

        const cursorMap: Record<ResizeEdge, string> = {
          left: 'ew-resize',
          right: 'ew-resize',
          top: 'ns-resize',
          bottom: 'ns-resize',
          tl: 'nwse-resize',
          br: 'nwse-resize',
          tr: 'nesw-resize',
          bl: 'nesw-resize',
        };
        document.body.style.cursor = cursorMap[edge];
        document.body.style.userSelect = 'none';

        const onMove = (moveEv: PointerEvent) => {
          const dx = moveEv.clientX - startX;
          const dy = moveEv.clientY - startY;
          let nextW = currentW;
          let nextH = currentH;

          if (edge === 'right' || edge === 'tr' || edge === 'br') {
            nextW = currentW + dx;
          } else if (edge === 'left' || edge === 'tl' || edge === 'bl') {
            nextW = currentW - dx;
          }

          if (edge === 'bottom' || edge === 'bl' || edge === 'br') {
            nextH = currentH + dy;
          } else if (edge === 'top' || edge === 'tl' || edge === 'tr') {
            nextH = currentH - dy;
          }

          lastW = clamp(Math.round(nextW), minW, maxW);
          lastH = clamp(Math.round(nextH), minH, maxH);
          setLiveSize({ width: lastW, height: lastH });
        };

        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          document.body.style.cursor = '';
          document.body.style.userSelect = '';
          const innerW = Math.max(meta.minWidth, lastW - POPUP_FRAME_PADDING * 2);
          const innerH = Math.max(meta.minHeight, lastH - POPUP_FRAME_PADDING * 2);
          edit.commitLiveLayout((prev) =>
            updatePopupSize(prev, pid, { width: innerW, height: innerH }),
          );
          setLiveSize(null);
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      },
    [edit],
  );

  // A Panel that has one size (Settings, Edit Layout…) opens a popup exactly as big as its content, with no resize.
  const oneSize = Boolean(popup && hasOneSize(popup.panelId));
  const [fit, setFit] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const element = popupRef.current;
    if (!oneSize || !element) {
      setFit(null);
      return;
    }
    const measure = () => {
      const width = Math.ceil(element.scrollWidth);
      const height = Math.ceil(element.scrollHeight);
      setFit((previous) =>
        previous && previous.width === width && previous.height === height
          ? previous
          : { width, height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const child of Array.from(element.children)) observer.observe(child);
    return () => observer.disconnect();
  }, [oneSize, panelId, edit.isEditMode]);

  if (!popup) return null;

  const meta = PANEL_REGISTRY[popup.panelId];
  if (!meta) return null;

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

  const saved = edit.layout.popupSizes[popup.panelId];
  const desiredOuterW =
    liveSize?.width ?? (saved?.width ?? meta.defaultPopupWidth) + POPUP_FRAME_PADDING * 2;
  const desiredOuterH =
    liveSize?.height ?? (saved?.height ?? meta.defaultPopupHeight) + POPUP_FRAME_PADDING * 2;

  const minOuterW = meta.minWidth + POPUP_FRAME_PADDING * 2;
  const minOuterH = meta.minHeight + POPUP_FRAME_PADDING * 2;
  const mainRect = mainAreaRef.current?.getBoundingClientRect();
  const anchor = popup.anchorElement?.isConnected
    ? popup.anchorElement.getBoundingClientRect()
    : popup.anchorRect;

  const leftEdge = popup.hostSide === 'left' ? (mainRect?.left ?? anchor.right) : VIEWPORT_MARGIN;
  const rightEdge =
    popup.hostSide === 'right' ? (mainRect?.right ?? anchor.left) : vw - VIEWPORT_MARGIN;
  const topEdge = popup.hostSide === 'top' ? (mainRect?.top ?? anchor.bottom) : VIEWPORT_MARGIN;
  const bottomEdge =
    popup.hostSide === 'bottom' ? (mainRect?.bottom ?? anchor.top) : vh - VIEWPORT_MARGIN;
  const outerW = oneSize
    ? (fit?.width ?? 0)
    : Math.min(Math.max(minOuterW, desiredOuterW), Math.max(0, rightEdge - leftEdge));
  const outerH = oneSize
    ? (fit?.height ?? 0)
    : Math.min(Math.max(minOuterH, desiredOuterH), Math.max(0, bottomEdge - topEdge));

  let left = anchor.left;
  let top = anchor.top;
  if (popup.hostSide === 'left') left = leftEdge;
  if (popup.hostSide === 'right') left = rightEdge - outerW;
  if (popup.hostSide === 'top') top = topEdge;
  if (popup.hostSide === 'bottom') top = bottomEdge - outerH;
  if (popup.hostSide === 'floating')
    top = anchor.bottom + outerH <= bottomEdge ? anchor.bottom : anchor.top - outerH;
  left = clamp(left, leftEdge, rightEdge - outerW);
  top = clamp(top, topEdge, bottomEdge - outerH);

  // Edges facing away from the Container show resize handles (IconPopups-Dark.dc.html)
  const allowLeft = popup.hostSide !== 'left';
  const allowRight = popup.hostSide !== 'right';
  const allowTop = popup.hostSide !== 'top';
  const allowBottom = popup.hostSide !== 'bottom';

  const handleEdge = (edge: ResizeEdge, style: CSSProperties) => (
    <div
      key={edge}
      aria-hidden="true"
      onPointerDown={startResize(edge, outerW, outerH, popup.panelId)}
      style={{
        position: 'absolute',
        zIndex: 8,
        ...style,
      }}
    />
  );

  return (
    <div
      ref={popupRef}
      role="dialog"
      aria-label={meta.label}
      style={{
        position: 'fixed',
        left,
        top,
        width: oneSize ? 'max-content' : outerW,
        height: oneSize ? 'auto' : outerH,
        visibility: oneSize && !fit ? 'hidden' : undefined,
        zIndex: 310,
        boxSizing: 'border-box',
        padding: POPUP_FRAME_PADDING,
        background: 'var(--surface-3)',
        borderRadius: 'var(--radius-panel-frame)',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Inner panel surface (exact IconPopups-Dark.dc.html: surface-2, radius-20) */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          minWidth: 0,
          background: 'var(--surface-2)',
          borderRadius: 'var(--radius-20)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <PanelContent panelId={popup.panelId} inPopup />
      </div>

      {/* Edge & corner resize hit strips facing away from the host container */}
      {oneSize ? null : (
        <>
          {allowLeft
            ? handleEdge('left', { left: -3, top: 12, bottom: 12, width: 8, cursor: 'ew-resize' })
            : null}
          {allowRight
            ? handleEdge('right', { right: -3, top: 12, bottom: 12, width: 8, cursor: 'ew-resize' })
            : null}
          {allowTop
            ? handleEdge('top', { top: -3, left: 12, right: 12, height: 8, cursor: 'ns-resize' })
            : null}
          {allowBottom
            ? handleEdge('bottom', {
                bottom: -3,
                left: 12,
                right: 12,
                height: 8,
                cursor: 'ns-resize',
              })
            : null}
          {allowTop && allowLeft
            ? handleEdge('tl', { top: -3, left: -3, width: 14, height: 14, cursor: 'nwse-resize' })
            : null}
          {allowTop && allowRight
            ? handleEdge('tr', { top: -3, right: -3, width: 14, height: 14, cursor: 'nesw-resize' })
            : null}
          {allowBottom && allowLeft
            ? handleEdge('bl', {
                bottom: -3,
                left: -3,
                width: 14,
                height: 14,
                cursor: 'nesw-resize',
              })
            : null}
          {allowBottom && allowRight
            ? handleEdge('br', {
                bottom: -3,
                right: -3,
                width: 14,
                height: 14,
                cursor: 'nwse-resize',
              })
            : null}
        </>
      )}
    </div>
  );
}
