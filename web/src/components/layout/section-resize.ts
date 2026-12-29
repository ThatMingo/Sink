// How the sections of a Top Bar, a Bottom Bar or a Floating are resized by hand, in Edit Layout mode. These places
// are drawn with flexbox, not Dockview: a Top or Bottom Bar section is as wide as its content (View grows with its
// Tiles) up to a limit, and only grows into free room, which Dockview's grid can't do (every pane needs a set size).
import type { PointerEvent as ReactPointerEvent } from 'react';
import {
  resizeLayoutSections,
  type LayoutContainerState,
  type LayoutSection,
  type LayoutState,
  type SectionTree,
} from '@sink/shared';
import {
  barWidthLimitIn,
  CHROME_REOPEN_ROOM,
  EDIT_SPACER_MINIMUM,
  leafIds,
  sectionMinimum,
} from '../../lib/layout-sizing';

type Axis = 'row' | 'column';

export type SectionHost =
  | { kind: 'container'; containerId: LayoutContainerState['id'] }
  | { kind: 'floating'; floatingId: string };

export interface SectionResizeContext {
  host: SectionHost;
  sections: ReadonlyMap<string, LayoutSection>;
  /** In a Top or Bottom Bar in Edit Layout mode, Edit Layout's section keeps room for its controls. */
  roomForEditControls: boolean;
  isEditMode: boolean;
  mutateDraft: (updater: (prev: LayoutState) => LayoutState) => void;
}

/** The edge between two sections side by side or stacked moves the room between them. */
export function startSectionResize(
  ctx: SectionResizeContext,
  event: ReactPointerEvent<HTMLDivElement>,
  axis: Axis,
  first: SectionTree,
  second: SectionTree,
) {
  const { sections, roomForEditControls, host } = ctx;
  if (event.button !== 0) return;
  const handle = event.currentTarget;
  const before = handle.parentElement;
  const after = before?.nextElementSibling;
  if (!before || !after) return;
  event.preventDefault();
  event.stopPropagation();
  handle.setPointerCapture(event.pointerId);
  const isRow = axis === 'row';
  const dimension = isRow ? 'width' : 'height';
  const start = isRow ? event.clientX : event.clientY;
  const extentA = before.getBoundingClientRect()[dimension];
  const extentB = after.getBoundingClientRect()[dimension];
  const floorA = sectionMinimum(first, sections, axis, roomForEditControls);
  const floorB = sectionMinimum(second, sections, axis, roomForEditControls);
  const idsA = leafIds(first);
  const idsB = leafIds(second);
  const sizesAtStart = new Map(
    [...idsA, ...idsB].flatMap((id) => {
      const section = sections.get(id);
      const element = before.parentElement?.querySelector<HTMLElement>(
        `[data-layout-section="${CSS.escape(id)}"]`,
      );
      return section && element
        ? [[id, { section, extent: element.getBoundingClientRect()[dimension] }] as const]
        : [];
    }),
  );
  const move = (pointer: PointerEvent) => {
    const current = isRow ? pointer.clientX : pointer.clientY;
    const delta = Math.min(extentB - floorB, Math.max(floorA - extentA, current - start));
    const sizes = new Map<string, { weight: number; fixedSize?: number }>();
    for (const [ids, ratio] of [
      [idsA, (extentA + delta) / extentA],
      [idsB, (extentB - delta) / extentB],
    ] as const) {
      for (const id of ids) {
        const saved = sizesAtStart.get(id);
        if (!saved) continue;
        sizes.set(
          id,
          saved.section.weight > 0
            ? { weight: Math.max(0.001, saved.section.weight * ratio) }
            : { weight: 0, fixedSize: saved.extent * ratio },
        );
      }
    }
    ctx.mutateDraft((layout) => resizeLayoutSections(layout, host, sizes));
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener(
    'lostpointercapture',
    () => handle.removeEventListener('pointermove', move),
    { once: true },
  );
}

/** Every section in a Top Bar or Bottom Bar resizes the same way. Its edge follows the pointer, it never gets
 *  smaller than its minimum, and it only grows into room that is free: a Spacer that fills, or empty space. */
export function resizeBarPanel(
  ctx: SectionResizeContext,
  event: ReactPointerEvent<HTMLDivElement>,
  section: LayoutSection,
  leading: boolean,
) {
  const { sections, roomForEditControls, host } = ctx;
  const handle = event.currentTarget;
  const slot = handle.parentElement;
  const row = slot?.parentElement;
  if (event.button !== 0 || !slot || !row) return;
  event.preventDefault();
  event.stopPropagation();
  handle.setPointerCapture(event.pointerId);
  const min = sectionMinimum(section.id, sections, 'row', roomForEditControls);
  const start = event.clientX;
  const width = slot.getBoundingClientRect().width;
  const children = Array.from(row.children) as HTMLElement[];
  const used = children.reduce((total, child) => total + child.getBoundingClientRect().width, 0);
  const fillerRoom = children.reduce(
    (total, child) =>
      child === slot || !child.hasAttribute('data-layout-fills')
        ? total
        : total +
          Math.max(
            0,
            child.getBoundingClientRect().width -
              (child.hasAttribute('data-layout-spacer-slot') && ctx.isEditMode
                ? EDIT_SPACER_MINIMUM
                : 0),
          ),
    0,
  );
  const max = Math.max(min, Math.floor(width + Math.max(0, row.clientWidth - used) + fillerRoom));
  const move = (pointer: PointerEvent) => {
    const delta = (pointer.clientX - start) * (leading ? -1 : 1);
    let fixedSize = Math.max(min, Math.min(max, Math.round(width + delta)));
    // Narrower than its Panel's smallest width, a section folds to the Panel's icon instead of leaving empty room.
    const frame = slot.querySelector<HTMLElement>('[data-section-id]');
    const contentMin = Number(frame?.dataset.contentMin) || 0;
    const natural = Number(frame?.dataset.contentNatural) || 0;
    if (fixedSize < contentMin + CHROME_REOPEN_ROOM) fixedSize = min;
    // Dragged back to the Panel's own width, the section lets go of its size and follows its content again,
    // such as View growing and shrinking with its Tiles.
    const limit = barWidthLimitIn(section.activeItemId, row.clientWidth);
    const own = natural > 0 && Math.abs(fixedSize - Math.min(natural, limit)) <= 8;
    ctx.mutateDraft((layout) =>
      resizeLayoutSections(
        layout,
        host,
        new Map([
          [
            section.id,
            own
              ? { weight: 0, clearFixedSize: true, compactView: false }
              : { weight: 0, fixedSize, compactView: false },
          ],
        ]),
      ),
    );
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener(
    'lostpointercapture',
    () => handle.removeEventListener('pointermove', move),
    { once: true },
  );
}

/** The edge between two Spacers splits the room left over between them. */
export function resizeSpacerPair(
  ctx: SectionResizeContext,
  event: ReactPointerEvent<HTMLDivElement>,
  a: LayoutSection,
  b: LayoutSection,
) {
  const { host } = ctx;
  const handle = event.currentTarget;
  const slot = handle.parentElement;
  const nextSlot = slot?.nextElementSibling;
  if (event.button !== 0 || !slot || !nextSlot) return;
  event.preventDefault();
  event.stopPropagation();
  handle.setPointerCapture(event.pointerId);
  const start = event.clientX;
  const widthA = slot.getBoundingClientRect().width;
  const total = widthA + nextSlot.getBoundingClientRect().width;
  const floor = ctx.isEditMode ? EDIT_SPACER_MINIMUM : 0;
  const move = (pointer: PointerEvent) => {
    const left = Math.max(floor, Math.min(total - floor, widthA + pointer.clientX - start));
    ctx.mutateDraft((layout) =>
      resizeLayoutSections(
        layout,
        host,
        new Map([
          [a.id, { weight: Math.max(1, left) }],
          [b.id, { weight: Math.max(1, total - left) }],
        ]),
      ),
    );
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener(
    'lostpointercapture',
    () => handle.removeEventListener('pointermove', move),
    { once: true },
  );
}
