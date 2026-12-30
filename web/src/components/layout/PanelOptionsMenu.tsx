import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  PANEL_REGISTRY,
  closeFloating,
  getFloatingDisplayLabel,
  isActivePanelId,
  isPanelId,
  isSpacerId,
  removePanelFromLayout,
  removeTileFromLayout,
  setSectionAlign,
  showPanelInFloating,
  type LayoutSection,
  type LayoutState,
  type SectionAlign,
  type SectionAlignEdge,
} from '@sink/shared';
import { SinkPopup, type SinkPopupEntry } from '../primitives';
import { useEditLayout } from './EditLayoutContext';

const MENU_WIDTH = 236;

/** Where a section's icons sit across while nobody chose: the center in a Sidebar or Right Bar too narrow for its Panels. */
function defaultIconsX(sectionId: string | undefined): SectionAlignEdge {
  const element = sectionId
    ? document.querySelector(`[data-section-id="${CSS.escape(sectionId)}"]`)
    : null;
  const x = element && getComputedStyle(element).getPropertyValue('--sink-icons-x').trim();
  return x === 'center' ? 'center' : 'start';
}

export function PanelOptionsMenu() {
  const { isEditMode, layout, optionsMenu, closeOptionsMenu, mutateDraft } = useEditLayout();

  const [submenu, setSubmenu] = useState<'root' | 'floating' | 'align'>('root');
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 16, top: 16 });
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSubmenu('root');
  }, [optionsMenu]);

  useLayoutEffect(() => {
    if (!optionsMenu) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 10;
    const elH = containerRef.current?.offsetHeight ?? 200;
    const left = Math.max(margin, Math.min(vw - MENU_WIDTH - margin, optionsMenu.anchorX));
    const top = Math.max(margin, Math.min(vh - elH - margin, optionsMenu.anchorY));
    setPos({ left: Math.round(left), top: Math.round(top) });
  }, [optionsMenu, submenu]);

  const items = useMemo<SinkPopupEntry[]>(() => {
    if (!optionsMenu) return [];
    const { itemId, tileId, floatingId } = optionsMenu;
    const isSpacer = isSpacerId(itemId);
    const isActivePanel = isActivePanelId(itemId);
    const titleLabel = isSpacer
      ? 'Spacer'
      : isPanelId(itemId)
        ? PANEL_REGISTRY[itemId].label
        : 'Panel';

    const getViewport = () => ({
      width: typeof window !== 'undefined' ? window.innerWidth : 1280,
      height: typeof window !== 'undefined' ? window.innerHeight : 800,
    });

    if (submenu === 'floating' && isActivePanel) {
      const existingEntries: SinkPopupEntry[] = layout.floatings
        .slice()
        .sort((a, b) => a.createdAt - b.createdAt)
        .map((f) => {
          const info = getFloatingDisplayLabel(f);
          const alreadySolo = info.panelIds.length === 1 && info.panelIds[0] === itemId;
          return {
            id: `float-${f.id}`,
            icon: 'floating',
            label: info.label,
            chosen: alreadySolo,
            onClick: () => {
              mutateDraft((prev) => showPanelInFloating(prev, itemId, f.id, getViewport()));
              closeOptionsMenu();
            },
          };
        });

      return [
        {
          type: 'back',
          label: 'Show in Floating',
          onClick: () => setSubmenu('root'),
        },
        {
          id: 'new-floating',
          icon: 'plus',
          label: 'New Floating',
          onClick: () => {
            mutateDraft((prev) => showPanelInFloating(prev, itemId, 'new', getViewport()));
            closeOptionsMenu();
          },
        },
        ...(existingEntries.length > 0
          ? [{ type: 'section' as const, label: 'Existing Floatings' }, ...existingEntries]
          : []),
      ];
    }

    const section = optionsMenu.sectionId ? findSection(layout, optionsMenu.sectionId) : undefined;
    const chosen: SectionAlign = section?.align ?? {};
    // What the menu names is where the icons sit now, also when nobody chose.
    const align = { x: chosen.x ?? defaultIconsX(section?.id), y: chosen.y ?? 'start' };
    if (submenu === 'align' && section) {
      const pick = (next: SectionAlign) => () => {
        mutateDraft((prev) => setSectionAlign(prev, section.id, next));
        closeOptionsMenu();
      };
      const names: Record<'x' | 'y', [SectionAlignEdge, string][]> = {
        x: [
          ['start', 'Left'],
          ['center', 'Center'],
          ['end', 'Right'],
        ],
        y: [
          ['start', 'Top'],
          ['center', 'Middle'],
          ['end', 'Bottom'],
        ],
      };
      return [
        { type: 'back', label: 'Align', onClick: () => setSubmenu('root') },
        { type: 'section', label: 'Across' },
        ...names.x.map(([edge, label]) => ({
          id: `align-x-${edge}`,
          label,
          chosen: align.x === edge,
          onClick: pick({ ...chosen, x: edge }),
        })),
        { type: 'section', label: 'Up and down' },
        ...names.y.map(([edge, label]) => ({
          id: `align-y-${edge}`,
          label,
          chosen: align.y === edge,
          onClick: pick({ ...chosen, y: edge }),
        })),
      ];
    }

    const rootEntries: SinkPopupEntry[] = [{ type: 'title', label: titleLabel }];

    if (section && !isSpacer) {
      const word = {
        start: ['Left', 'Top'],
        center: ['Center', 'Middle'],
        end: ['Right', 'Bottom'],
      };
      rootEntries.push({
        id: 'align',
        icon: 'editLayout',
        label: 'Align',
        second: `${word[align.y][1]} ${word[align.x][0].toLowerCase()}`,
        more: true,
        onClick: () => setSubmenu('align'),
      });
    }

    if (isActivePanel) {
      if (layout.floatings.length > 0) {
        rootEntries.push({
          id: 'show-in-floating',
          icon: 'floating',
          label: 'Show in Floating',
          more: true,
          onClick: () => setSubmenu('floating'),
        });
      } else {
        rootEntries.push({
          id: 'show-in-floating-new',
          icon: 'floating',
          label: 'Show in Floating',
          onClick: () => {
            mutateDraft((prev) => showPanelInFloating(prev, itemId, 'new', getViewport()));
            closeOptionsMenu();
          },
        });
      }
    }

    rootEntries.push({
      id: 'remove-from-layout',
      icon: 'x',
      label: 'Remove from layout',
      danger: true,
      onClick: () => {
        mutateDraft((prev) => removePanelFromLayout(prev, itemId));
        closeOptionsMenu();
      },
    });

    if (tileId) {
      rootEntries.push({
        id: 'remove-tile',
        icon: 'trash',
        label: 'Remove Tile',
        danger: true,
        onClick: () => {
          mutateDraft((prev) => removeTileFromLayout(prev, tileId));
          closeOptionsMenu();
        },
      });
    }

    if (floatingId) {
      rootEntries.push({
        id: 'remove-floating',
        icon: 'trash',
        label: 'Remove Floating',
        danger: true,
        onClick: () => {
          mutateDraft((prev) => closeFloating(prev, floatingId));
          closeOptionsMenu();
        },
      });
    }

    return rootEntries;
  }, [optionsMenu, submenu, layout, mutateDraft, closeOptionsMenu]);

  if (!isEditMode || !optionsMenu) return null;

  return (
    <div
      ref={containerRef}
      style={{
        position: 'fixed',
        left: pos.left,
        top: pos.top,
        zIndex: 500,
      }}
    >
      <SinkPopup
        width={MENU_WIDTH}
        ariaLabel="Panel options"
        onClose={closeOptionsMenu}
        items={items}
      />
    </div>
  );
}

function findSection(layout: LayoutState, sectionId: string): LayoutSection | undefined {
  for (const container of Object.values(layout.containers)) {
    const hit = container.sections.find((section) => section.id === sectionId);
    if (hit) return hit;
  }
  for (const floating of layout.floatings) {
    const hit = floating.sections.find((section) => section.id === sectionId);
    if (hit) return hit;
  }
  const stack = layout.mainTiles ? [layout.mainTiles] : [];
  while (stack.length) {
    const node = stack.pop()!;
    if (node.kind === 'tile') {
      if (node.section.id === sectionId) return node.section;
    } else stack.push(...node.children);
  }
  return undefined;
}
