import {
  useCallback,
  useEffect,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import {
  MIN_FLOATING_SIZE,
  bringFloatingToFront,
  clampFloatingRect,
  getFloatingDisplayLabel,
  getSectionTree,
  toggleFloatingVisible,
  updateFloatingBounds,
  type FloatingWindow,
  type ViewportSize,
} from '@sink/shared';
import { sectionMinimum } from '../../lib/layout-sizing';
import { SinkIconButton } from '../primitives';
import { useEditLayout } from './EditLayoutContext';
import { SectionLayout } from './SectionLayout';

export interface FloatingsLayerProps {
  shellRef: RefObject<HTMLDivElement | null>;
}

type ResizeDir = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';

const EDGE_PAD = 8;
const FRAME_INSET = 6;

function clamp(n: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(max, Math.max(min, n));
}

function floatingMinimum(floating: FloatingWindow): ViewportSize {
  const tree = getSectionTree(floating);
  const sections = new Map(floating.sections.map((section) => [section.id, section]));
  return {
    width: Math.max(MIN_FLOATING_SIZE, sectionMinimum(tree, sections, 'row') + 2 * FRAME_INSET),
    height: Math.max(MIN_FLOATING_SIZE, sectionMinimum(tree, sections, 'column') + 2 * FRAME_INSET),
  };
}

function FloatingCard({
  floating,
  maxZIndex,
  minimum,
  shellRef,
}: {
  floating: FloatingWindow;
  maxZIndex: number;
  minimum: ViewportSize;
  shellRef: RefObject<HTMLDivElement | null>;
}) {
  const edit = useEditLayout();
  const display = getFloatingDisplayLabel(floating);
  const markers = edit.dragItem?.kind === 'panel' && edit.dragPointer?.floatingId === floating.id;

  const getViewport = useCallback(() => {
    const rect = shellRef.current?.getBoundingClientRect();
    return {
      width: rect ? rect.width : window.innerWidth,
      height: rect ? rect.height : window.innerHeight,
    };
  }, [shellRef]);

  const handleBringToFront = useCallback(() => {
    if (floating.zIndex < maxZIndex) {
      edit.commitLiveLayout((prev) => bringFloatingToFront(prev, floating.id));
    }
  }, [floating.id, floating.zIndex, maxZIndex, edit]);

  const startMove = useCallback(
    (downEv: ReactPointerEvent<HTMLElement>) => {
      if (downEv.button !== 0) return;
      downEv.preventDefault();
      downEv.stopPropagation();
      handleBringToFront();

      const startX = downEv.clientX;
      const startY = downEv.clientY;
      const originX = floating.x;
      const originY = floating.y;
      const vp = getViewport();

      document.body.style.cursor = 'grabbing';
      document.body.style.userSelect = 'none';

      const onMove = (moveEv: PointerEvent) => {
        const dx = moveEv.clientX - startX;
        const dy = moveEv.clientY - startY;
        const nextX = clamp(
          Math.round(originX + dx),
          EDGE_PAD,
          Math.max(EDGE_PAD, Math.round(vp.width - floating.width - EDGE_PAD)),
        );
        const nextY = clamp(
          Math.round(originY + dy),
          EDGE_PAD,
          Math.max(EDGE_PAD, Math.round(vp.height - floating.height - EDGE_PAD)),
        );
        edit.commitLiveLayout((prev) =>
          updateFloatingBounds(prev, floating.id, { x: nextX, y: nextY }, vp),
        );
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [
      floating.height,
      floating.id,
      floating.width,
      floating.x,
      floating.y,
      getViewport,
      handleBringToFront,
      edit,
    ],
  );

  const startResize = useCallback(
    (dir: ResizeDir) => (downEv: ReactPointerEvent<HTMLDivElement>) => {
      if (downEv.button !== 0) return;
      downEv.preventDefault();
      downEv.stopPropagation();
      handleBringToFront();

      const startX = downEv.clientX;
      const startY = downEv.clientY;
      const origX = floating.x;
      const origY = floating.y;
      const origW = floating.width;
      const origH = floating.height;
      const vp = getViewport();
      const minWidth = Math.min(minimum.width, origW);
      const minHeight = Math.min(minimum.height, origH);

      const cursorMap: Record<ResizeDir, string> = {
        n: 'ns-resize',
        s: 'ns-resize',
        e: 'ew-resize',
        w: 'ew-resize',
        nw: 'nwse-resize',
        se: 'nwse-resize',
        ne: 'nesw-resize',
        sw: 'nesw-resize',
      };
      document.body.style.cursor = cursorMap[dir];
      document.body.style.userSelect = 'none';

      const onMove = (moveEv: PointerEvent) => {
        const dx = moveEv.clientX - startX;
        const dy = moveEv.clientY - startY;

        let x = origX;
        let y = origY;
        let width = origW;
        let height = origH;

        if (dir.includes('e')) {
          width = clamp(origW + dx, minWidth, vp.width - origX - EDGE_PAD);
        }
        if (dir.includes('s')) {
          height = clamp(origH + dy, minHeight, vp.height - origY - EDGE_PAD);
        }
        if (dir.includes('w')) {
          const rightEdge = origX + origW;
          const nextX = clamp(origX + dx, EDGE_PAD, rightEdge - minWidth);
          x = nextX;
          width = rightEdge - nextX;
        }
        if (dir.includes('n')) {
          const bottomEdge = origY + origH;
          const nextY = clamp(origY + dy, EDGE_PAD, bottomEdge - minHeight);
          y = nextY;
          height = bottomEdge - nextY;
        }

        edit.commitLiveLayout((prev) =>
          updateFloatingBounds(prev, floating.id, { x, y, width, height }, vp),
        );
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [
      floating.height,
      floating.id,
      floating.width,
      floating.x,
      floating.y,
      getViewport,
      handleBringToFront,
      edit,
      minimum,
    ],
  );

  const resizeStrip = (dir: ResizeDir, style: CSSProperties) => (
    <div
      key={dir}
      aria-hidden="true"
      onPointerDown={startResize(dir)}
      style={{ position: 'absolute', zIndex: 10, ...style }}
    />
  );

  return (
    <div
      role="dialog"
      aria-label={`Floating: ${display.label}`}
      data-floating-id={floating.id}
      onPointerDown={(e) => {
        handleBringToFront();
        // Dragging directly on the outer 6px frame border moves the floating in BOTH normal & Edit mode
        if (e.target === e.currentTarget) {
          startMove(e);
        }
      }}
      style={{
        position: 'absolute',
        left: floating.x,
        top: floating.y,
        width: floating.width,
        height: floating.height,
        zIndex: floating.zIndex,
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: floating.direction,
        padding: FRAME_INSET,
        background: 'var(--surface-3)',
        borderRadius: 'var(--radius-panel-frame)',
        pointerEvents: 'auto',
        cursor: 'grab',
      }}
    >
      {/* Top-left Close pill: hides it, like the x of a Tile (Floatings-Dark.dc.html: top -14, left 18, surface-4, radius-pill) */}
      <span
        onPointerDown={(e) => e.stopPropagation()}
        style={{
          position: 'absolute',
          top: floating.y < 22 ? 0 : -14,
          left: Math.min(18, Math.max(0, floating.width - 32)),
          zIndex: 14,
          display: 'flex',
          alignItems: 'center',
          gap: 2,
          padding: 2,
          background: 'var(--surface-4)',
          borderRadius: 'var(--radius-pill)',
        }}
      >
        <SinkIconButton
          icon="x"
          size="S"
          label="Close floating"
          onClick={() => {
            edit.commitLiveLayout((prev) => toggleFloatingVisible(prev, floating.id, false));
          }}
        />
      </span>

      {/* Top center subtle grab area along outer frame (for easy dragging in both modes) */}
      <div
        aria-hidden="true"
        onPointerDown={startMove}
        style={{
          position: 'absolute',
          top: 0,
          left: 84,
          right: 20,
          height: 10,
          zIndex: 8,
          cursor: 'grab',
        }}
      />

      <div
        style={{
          display: 'flex',
          flex: 1,
          minWidth: 0,
          minHeight: 0,
          overflow:
            floating.width < minimum.width || floating.height < minimum.height ? 'auto' : undefined,
        }}
      >
        <SectionLayout
          group={floating}
          host={{ kind: 'floating', floatingId: floating.id }}
          markers={markers}
          onHeaderPointerDown={!edit.isEditMode ? startMove : undefined}
        />
      </div>

      {/* 8-direction resize handles along outer edges & corners */}
      {resizeStrip('n', { top: -3, left: 16, right: 16, height: 6, cursor: 'ns-resize' })}
      {resizeStrip('s', { bottom: -3, left: 16, right: 16, height: 6, cursor: 'ns-resize' })}
      {resizeStrip('w', { left: -3, top: 16, bottom: 16, width: 6, cursor: 'ew-resize' })}
      {resizeStrip('e', { right: -3, top: 16, bottom: 16, width: 6, cursor: 'ew-resize' })}
      {resizeStrip('nw', { top: -3, left: -3, width: 14, height: 14, cursor: 'nwse-resize' })}
      {resizeStrip('ne', { top: -3, right: -3, width: 14, height: 14, cursor: 'nesw-resize' })}
      {resizeStrip('sw', { bottom: -3, left: -3, width: 14, height: 14, cursor: 'nesw-resize' })}
      {resizeStrip('se', { bottom: -3, right: -3, width: 14, height: 14, cursor: 'nwse-resize' })}
    </div>
  );
}

export function FloatingsLayer({ shellRef }: FloatingsLayerProps) {
  const edit = useEditLayout();
  const [viewport, setViewport] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  useEffect(() => {
    const onResize = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const visibleFloatings = edit.layout.floatings.filter((f) => f.visible);

  if (visibleFloatings.length === 0) return null;

  const maxZIndex = visibleFloatings.reduce((max, f) => (f.zIndex > max ? f.zIndex : max), 0);

  return (
    <div
      aria-label="Floating windows"
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        zIndex: 100,
        overflow: 'hidden',
      }}
    >
      {visibleFloatings.map((floating) => {
        const minimum = floatingMinimum(floating);
        const bounds = clampFloatingRect(
          {
            ...floating,
            width: Math.max(minimum.width, floating.width),
            height: Math.max(minimum.height, floating.height),
          },
          viewport,
        );
        return (
          <FloatingCard
            key={floating.id}
            floating={{ ...floating, ...bounds }}
            maxZIndex={maxZIndex}
            minimum={minimum}
            shellRef={shellRef}
          />
        );
      })}
    </div>
  );
}
