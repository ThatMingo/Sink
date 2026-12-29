import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  MODULE_REGISTRY,
  PANEL_IDS,
  PANEL_REGISTRY,
  createSpacerId,
  getPanelModuleId,
  isPanelModuleEnabled,
  isPanelPlaced,
  type PanelId,
} from '@sink/shared';
import { useSink } from '../../state/store';
import { ICON_MAP, SinkIcon, SinkPopupItem, type SinkIconName } from '../primitives';
import { useEditLayout } from './EditLayoutContext';

function resolveIcon(icon: string): SinkIconName {
  if (icon === 'ring' || icon in ICON_MAP) {
    return icon as SinkIconName;
  }
  return 'layers';
}

export function AddPanelPopup() {
  const sink = useSink();
  const {
    isEditMode,
    storedLayout,
    dragItem,
    addPanelOpen,
    addPanelAnchorEl,
    closeAddPanel,
    startPanelDrag,
  } = useEditLayout();

  const popupRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 64, left: 16 });

  const visible = isEditMode && addPanelOpen && !dragItem;
  const enabledModules = sink.settings.modules.enabled;

  const { notInLayout, inLayout, moduleOffPanels, unavailablePanels } = useMemo(() => {
    const unplaced: PanelId[] = [];
    const placed: PanelId[] = [];
    const off: Array<{ id: PanelId; note: string; title: string }> = [];
    const unavailable: typeof off = [];
    for (const id of PANEL_IDS) {
      const meta = PANEL_REGISTRY[id];
      if (!meta.available) {
        unavailable.push({
          id,
          note: meta.unavailableNote ?? 'Unavailable',
          title: 'This Panel is unavailable in Sink Web.',
        });
        continue;
      }
      if (!isPanelModuleEnabled(id, enabledModules)) {
        const modId = getPanelModuleId(id);
        const modLabel = modId ? MODULE_REGISTRY[modId].label : meta.label;
        off.push({
          id,
          note: 'Off',
          title: `Module is Off. Turn on ${modLabel} in Settings → Modules.`,
        });
        continue;
      }
      if (isPanelPlaced(storedLayout, id)) {
        placed.push(id);
      } else {
        unplaced.push(id);
      }
    }
    return {
      notInLayout: unplaced,
      inLayout: placed,
      moduleOffPanels: off,
      unavailablePanels: unavailable,
    };
  }, [storedLayout, enabledModules]);

  useLayoutEffect(() => {
    if (!visible) return;
    const updatePosition = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const popupWidth = Math.min(500, vw - 20);
      const margin = 10;

      if (addPanelAnchorEl) {
        const rect = (
          addPanelAnchorEl.closest('.sink-edit-layout-pill') ?? addPanelAnchorEl
        ).getBoundingClientRect();
        // Right-align with Add Panel button if near right edge, otherwise left-align
        let left = rect.right - popupWidth;
        if (left < margin) {
          left = rect.left;
        }
        left = Math.max(margin, Math.min(vw - popupWidth - margin, left));

        let top = rect.bottom + 14;
        const estHeight = popupRef.current?.offsetHeight ?? 480;
        if (top + estHeight > vh - margin && rect.top - estHeight - 8 >= margin) {
          top = rect.top - estHeight - 8;
        }
        top = Math.max(margin, Math.min(vh - 120, top));
        setPos({ top: Math.round(top), left: Math.round(left) });
      } else {
        setPos({
          top: 64,
          left: Math.max(margin, vw - popupWidth - margin),
        });
      }
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    return () => window.removeEventListener('resize', updatePosition);
  }, [visible, addPanelAnchorEl]);

  useEffect(() => {
    if (!visible) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeAddPanel();
      }
    };

    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popupRef.current?.contains(target)) return;
      if (addPanelAnchorEl?.contains(target)) return;
      closeAddPanel();
    };

    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [visible, addPanelAnchorEl, closeAddPanel]);

  if (!visible) return null;

  return (
    <div
      ref={popupRef}
      role="dialog"
      aria-label="Add Panel"
      className="sink-add-panel-popup"
      style={{
        position: 'fixed',
        top: pos.top,
        left: pos.left,
        zIndex: 400,
        width: 'min(500px, calc(100vw - 20px))',
        maxHeight: 'calc(100vh - 84px)',
        overflow: 'hidden',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--surface-3)',
        borderRadius: 'var(--radius-26)',
        color: 'var(--text-1)',
        fontFamily: 'var(--font-sans)',
      }}
    >
      <div
        className="sink-soft-edges"
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          minHeight: 0,
          padding: '12px 10px 10px',
          overflowY: 'auto',
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'baseline',
            gap: 10,
            padding: '2px 12px 0',
          }}
        >
          <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-1)' }}>Add Panel</span>
          <span style={{ fontSize: 13, fontWeight: 400, color: 'var(--text-3)' }}>
            Drag a Panel into the window
          </span>
        </div>

        {/* Section 1: Not in the layout */}
        <span
          style={{
            padding: '8px 12px 0',
            fontSize: 12,
            fontWeight: 600,
            color: 'var(--text-3)',
          }}
        >
          Not in the layout
        </span>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
            columnGap: 8,
            rowGap: 8,
          }}
        >
          {notInLayout.map((panelId) => {
            const meta = PANEL_REGISTRY[panelId];
            const iconName = resolveIcon(meta.icon);
            return (
              <div
                key={panelId}
                role="button"
                tabIndex={0}
                aria-label={`Drag ${meta.label} into layout`}
                className="sink-popup-item sink-add-panel-draggable"
                data-surface="popup"
                data-card="true"
                onPointerDown={(e) => {
                  startPanelDrag(e, {
                    itemId: panelId,
                    label: meta.label,
                    icon: iconName,
                  });
                }}
                style={{
                  minHeight: 40,
                  padding: '0 12px',
                  cursor: 'grab',
                  touchAction: 'none',
                }}
              >
                <span
                  style={{
                    width: 18,
                    flexShrink: 0,
                    display: 'inline-flex',
                    justifyContent: 'center',
                    alignItems: 'center',
                  }}
                >
                  <SinkIcon icon={iconName} size={18} color="currentColor" />
                </span>
                <span
                  style={{
                    flex: 1,
                    minWidth: 0,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    fontWeight: 600,
                  }}
                >
                  {meta.label}
                </span>
              </div>
            );
          })}

          {/* Dashed repeatable Spacer chip (Containers only) */}
          <div
            role="button"
            tabIndex={0}
            aria-label="Spacer, a new one each time"
            title="Drag into a Container (Sidebar, Top Bar, Right Bar, or Bottom Bar)"
            className="sink-add-panel-spacer"
            onPointerDown={(e) => {
              startPanelDrag(e, {
                itemId: createSpacerId(),
                label: 'Spacer',
                icon: 'grip',
              });
            }}
            style={{
              minHeight: 40,
              boxSizing: 'border-box',
              display: 'flex',
              alignItems: 'center',
              padding: '0 12px',
              border: '2px dashed var(--outline-dash)',
              borderRadius: 'var(--radius-16)',
              color: 'var(--text-2)',
              fontSize: 14,
              fontWeight: 600,
              cursor: 'grab',
              userSelect: 'none',
              touchAction: 'none',
            }}
          >
            Spacer
          </div>
        </div>

        {/* Section 2: In the layout */}
        <span
          style={{
            padding: '8px 12px 0',
            fontSize: 12,
            fontWeight: 600,
            color: 'var(--text-3)',
          }}
        >
          In the layout
        </span>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
            columnGap: 8,
            rowGap: 4,
          }}
        >
          {inLayout.map((panelId) => {
            const meta = PANEL_REGISTRY[panelId];
            const iconName = resolveIcon(meta.icon);
            return (
              <div
                key={panelId}
                role="button"
                tabIndex={0}
                aria-label={`Drag ${meta.label} to move it`}
                className="sink-popup-item sink-add-panel-draggable"
                data-surface="popup"
                onPointerDown={(e) => {
                  startPanelDrag(e, {
                    itemId: panelId,
                    label: meta.label,
                    icon: iconName,
                  });
                }}
                style={{
                  minHeight: 40,
                  padding: '0 12px',
                  cursor: 'grab',
                  touchAction: 'none',
                }}
              >
                <span
                  style={{
                    width: 18,
                    flexShrink: 0,
                    display: 'inline-flex',
                    justifyContent: 'center',
                    alignItems: 'center',
                  }}
                >
                  <SinkIcon icon={iconName} size={18} color="currentColor" />
                </span>
                <span
                  style={{
                    flex: 1,
                    minWidth: 0,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    fontWeight: 400,
                  }}
                >
                  {meta.label}
                </span>
              </div>
            );
          })}
        </div>

        {/* Unavailable and Off-Module Panels */}
        {[
          { label: 'Module Off', panels: moduleOffPanels },
          { label: 'Unavailable', panels: unavailablePanels },
        ]
          .filter(({ panels }) => panels.length > 0)
          .map(({ label, panels }) => (
            <div key={label} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span
                style={{
                  padding: '8px 12px 0',
                  fontSize: 12,
                  fontWeight: 600,
                  color: 'var(--text-3)',
                }}
              >
                {label}
              </span>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                  columnGap: 8,
                  rowGap: 4,
                }}
              >
                {panels.map(({ id: panelId, note, title }) => {
                  const meta = PANEL_REGISTRY[panelId];
                  return (
                    <div key={panelId} title={title}>
                      <SinkPopupItem
                        surface="popup"
                        icon={resolveIcon(meta.icon)}
                        label={meta.label}
                        shortcut={note}
                        disabled
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
      </div>
    </div>
  );
}
