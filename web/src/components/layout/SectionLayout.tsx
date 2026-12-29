import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import {
  PANEL_REGISTRY,
  getSectionTree,
  isHorizontalContainer,
  isPanelId,
  isSpacerId,
  resizeLayoutSections,
  type LayoutContainerState,
  type LayoutSection,
  type MainEdge,
  type SectionTree,
} from '@sink/shared';
import {
  barWidthLimit,
  EDIT_SPACER_MINIMUM,
  hasOneSize,
  leafAxes,
  leafIds,
  leafWidths,
  sectionFlex,
  sectionMinimum,
  sectionWeight,
} from '../../lib/layout-sizing';
import { useEditLayout } from './EditLayoutContext';
import { SectionFrame } from './SectionFrame';
import { DockGrid, type DockNode } from './dockview/DockGrid';
import { toDockNode, withEnd } from './dockview/section-dock';
import {
  resizeBarPanel,
  resizeSpacerPair,
  startSectionResize,
  type SectionHost as Host,
  type SectionResizeContext,
} from './section-resize';

type SectionGroup = Pick<LayoutContainerState, 'direction' | 'sections' | 'sectionTree'>;
type Axis = SectionGroup['direction'];

const sides: MainEdge[] = ['left', 'right', 'top', 'bottom'];

function InsertMarker({ id, side, host }: { id: string; side: MainEdge; host: Host }) {
  const { hoverTarget } = useEditLayout();
  const hot =
    ((hoverTarget?.kind === 'container-insert' &&
      host.kind === 'container' &&
      hoverTarget.containerId === host.containerId) ||
      (hoverTarget?.kind === 'floating-insert' &&
        host.kind === 'floating' &&
        hoverTarget.floatingId === host.floatingId)) &&
    hoverTarget.sectionId === id &&
    hoverTarget.side === side;
  const vertical = side === 'left' || side === 'right';
  return (
    <div
      aria-hidden="true"
      data-layout-insert={side}
      data-layout-insert-section={id}
      style={{
        position: 'absolute',
        [side]: 0,
        zIndex: 16,
        ...(vertical
          ? { width: 'min(16px, 30%)', height: '45%', top: '27.5%' }
          : { height: 'min(16px, 30%)', width: '45%', left: '27.5%' }),
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <span
        style={{
          pointerEvents: 'none',
          borderRadius: 2,
          width: vertical ? 4 : '100%',
          height: vertical ? '100%' : 4,
          background: hot ? 'var(--accent)' : 'var(--outline-dash)',
        }}
      />
    </div>
  );
}

export function SectionLayout({
  group,
  host,
  markers,
  spacer,
  onHeaderPointerDown,
}: {
  group: SectionGroup;
  host: Host;
  markers: boolean;
  spacer?: (section: LayoutSection, axis: Axis) => ReactNode;
  onHeaderPointerDown?: (event: ReactPointerEvent<HTMLDivElement>) => void;
}) {
  const edit = useEditLayout();
  const bar = host.kind === 'container' && isHorizontalContainer(host.containerId);
  const roomForEditControls = edit.isEditMode && bar;
  const tree = useMemo(() => getSectionTree(group), [group]);
  const sections = useMemo(
    () => new Map(group.sections.map((section) => [section.id, section])),
    [group.sections],
  );
  const sideContainer = host.kind === 'container' && !bar;
  const editing = edit.isEditMode;
  // The Container's inner width, so a narrow section of icons knows how many rows it needs.
  const [measureEl, setMeasureEl] = useState<HTMLSpanElement | null>(null);
  const [innerWidth, setInnerWidth] = useState<number | undefined>(undefined);
  useEffect(() => {
    const host = measureEl?.parentElement;
    if (!host) return;
    const read = () => {
      const style = getComputedStyle(host);
      const width = Math.round(
        host.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
      );
      if (width > 0) setInnerWidth(width);
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(host);
    return () => observer.disconnect();
  }, [measureEl]);
  const widths = useMemo(
    () =>
      sideContainer && tree && innerWidth !== undefined && group.direction === 'column'
        ? leafWidths(tree, innerWidth, sections)
        : undefined,
    [sideContainer, tree, innerWidth, group.direction, sections],
  );
  const dock = useMemo(
    () =>
      sideContainer && tree
        ? withEnd(
            toDockNode(tree, group.direction, group.direction, sections, editing, widths),
            group.direction,
            tree,
            sections,
          )
        : null,
    [sideContainer, tree, group.direction, sections, editing, widths],
  );
  const { mutateDraft } = edit;
  const onDockResizeEnd = useCallback(
    (sizes: Map<string, number>) => {
      if (host.kind !== 'container' || !tree || !dock) return;
      // Only what the drag changed is kept; sections it didn't touch keep their own size.
      const expected = new Map<string, number>();
      const walk = (node: DockNode) => {
        if (node.kind === 'leaf') {
          if (node.fixed !== undefined) expected.set(node.id, node.fixed);
        } else node.children.forEach(walk);
      };
      walk(dock);
      const axes = leafAxes(tree, group.direction);
      mutateDraft((layout) => {
        const container = layout.containers[host.containerId];
        const updates = new Map<
          string,
          { weight?: number; shareWeight?: number; fixedSize?: number }
        >();
        for (const section of container.sections) {
          const size = sizes.get(section.id);
          if (!size || size <= 0) continue;
          if (axes.get(section.id) !== group.direction) {
            updates.set(section.id, { shareWeight: size });
            continue;
          }
          if (isSpacerId(section.items[0])) {
            updates.set(section.id, { weight: size });
            continue;
          }
          if (section.weight > 0) {
            updates.set(section.id, { weight: size });
            continue;
          }
          const was = expected.get(section.id);
          if (was !== undefined && Math.abs(was - size) <= 1) continue;
          updates.set(section.id, { weight: 0, fixedSize: Math.round(size) });
        }
        return updates.size ? resizeLayoutSections(layout, host, updates) : layout;
      });
    },
    [host, mutateDraft, tree, dock, group.direction],
  );

  const resizeContext: SectionResizeContext = {
    host,
    sections,
    roomForEditControls,
    isEditMode: edit.isEditMode,
    mutateDraft: edit.mutateDraft,
  };

  const render = (
    node: SectionTree,
    axis: Axis,
    next?: SectionTree,
    root = false,
    leadingHandle = true,
    shrinkRank = 0,
  ): ReactNode => {
    const isLeaf = typeof node === 'string';
    const id = isLeaf ? node : leafIds(node)[0];
    const section = isLeaf ? sections.get(node) : undefined;
    const spacerItem = section && isSpacerId(section.items[0]);
    const nextLeaf = typeof next === 'string' ? sections.get(next) : undefined;
    const item = section?.items[0];
    const panel = isPanelId(item) ? PANEL_REGISTRY[item] : undefined;
    // A Panel that is a single button has one size. Edit Layout is a single button outside Edit Layout mode.
    const oneSize = section?.items.length === 1 && hasOneSize(item);
    const resizePanel =
      bar && axis === 'row' && !spacerItem && !oneSize && edit.isEditMode && !edit.dragItem
        ? section
        : undefined;
    const resizable =
      next &&
      edit.isEditMode &&
      !edit.dragItem &&
      !resizePanel &&
      !(bar && axis === 'row') &&
      !spacerItem &&
      !(nextLeaf && isSpacerId(nextLeaf.items[0]));
    const canTab =
      section &&
      !spacerItem &&
      edit.dragItem?.kind === 'panel' &&
      !isSpacerId(edit.dragItem.itemId) &&
      !(section.items.length === 1 && section.items[0] === edit.dragItem.itemId);
    const hot = edit.hoverTarget;
    const tabHot =
      canTab &&
      (hot?.kind === 'container-section' || hot?.kind === 'floating-section') &&
      hot.sectionId === id;
    const horizontalSlot = bar && axis === 'row';
    const fills = isLeaf
      ? Boolean(section && (spacerItem || section.weight > 0))
      : sectionWeight(node, axis, sections) > 0;
    const givenWidth =
      horizontalSlot && section && !spacerItem && !oneSize ? section.fixedSize : undefined;
    const spacerMinimum = edit.isEditMode ? EDIT_SPACER_MINIMUM : 0;
    let flex = root
      ? '1 1 0px'
      : section
        ? sectionFlex(section, axis, edit.isEditMode)
        : `${sectionWeight(node, axis, sections)} 1 0px`;
    if (spacerItem) flex = `${section.weight || 1} 1 0px`;
    if (!root && horizontalSlot) {
      // When the bar gets too small, Spacers with a size give up their room first, then Panels shrink, starting
      // from the left. The exponent spreads the shrink almost entirely onto the leftmost section that can still shrink.
      const shrink = spacerItem ? 1e15 : 1000 ** Math.min(4, shrinkRank);
      if (fills)
        flex = `${spacerItem ? section.weight || 1 : sectionWeight(node, axis, sections)} ${shrink} 0px`;
      else flex = `0 ${shrink} ${givenWidth !== undefined ? `${givenWidth}px` : 'auto'}`;
    }
    // A section's edge handle faces the room it can grow into: the section that fills, or the free space on the left.
    const fillsChild = (child: SectionTree) => {
      if (typeof child !== 'string')
        return !isLeaf && sectionWeight(child, node.direction, sections) > 0;
      const s = sections.get(child);
      return Boolean(s && (isSpacerId(s.items[0]) || s.weight > 0));
    };
    const firstFiller = isLeaf ? -1 : node.children.findIndex(fillsChild);
    // A Panel's own width, before anyone resizes it, is its content's width, up to the Panel's own limit.
    const widthLimit =
      horizontalSlot && section && !spacerItem && givenWidth === undefined && !oneSize
        ? barWidthLimit(section.activeItemId)
        : undefined;
    const style = {
      flex,
      minWidth: sectionMinimum(node, sections, 'row', roomForEditControls, spacerMinimum),
      minHeight: sectionMinimum(node, sections, 'column', false, spacerMinimum),
      maxWidth: widthLimit,
      position: 'relative',
      display: 'flex',
      alignSelf: root ? 'stretch' : undefined,
      flexDirection: isLeaf ? 'column' : node.direction,
      justifyContent: !isLeaf && bar && node.direction === 'row' ? 'flex-end' : undefined,
    } as CSSProperties;
    return (
      <div
        key={id}
        style={style}
        data-layout-section={section?.id}
        data-layout-spacer-slot={spacerItem || undefined}
        data-layout-fills={horizontalSlot && fills ? true : undefined}
        className={
          section
            ? bar
              ? 'sink-layout-section-bar'
              : host.kind === 'container'
                ? 'sink-layout-section-side'
                : undefined
            : undefined
        }
        data-layout-tab-target={canTab ? section.id : undefined}
        onPointerDown={
          section && !edit.isEditMode && onHeaderPointerDown
            ? (event) => {
                const target = event.target as HTMLElement;
                if (
                  target.closest('.sink-panel-header') &&
                  !target.closest('button, input, textarea, select, a, [role="tab"]')
                ) {
                  onHeaderPointerDown(event);
                }
              }
            : undefined
        }
      >
        {section ? (
          spacerItem ? (
            spacer?.(section, axis)
          ) : (
            <SectionFrame
              section={section}
              host={host}
              isDropHot={Boolean(tabHot)}
              onHeaderPointerDown={onHeaderPointerDown}
            />
          )
        ) : (
          !isLeaf &&
          node.children.map((child, idx) =>
            render(
              child,
              node.direction,
              node.children[idx + 1],
              false,
              firstFiller === -1 || idx > firstFiller,
              node.children.length - idx,
            ),
          )
        )}
        {section && markers
          ? sides.map((side) => <InsertMarker key={side} id={section.id} side={side} host={host} />)
          : null}
        {bar &&
        axis === 'row' &&
        spacerItem &&
        nextLeaf &&
        isSpacerId(nextLeaf.items[0]) &&
        edit.isEditMode &&
        !edit.dragItem ? (
          <div
            role="separator"
            aria-label="Resize Spacers"
            aria-orientation="vertical"
            className="sink-bar-panel-resizer"
            style={{ right: -4 }}
            onPointerDown={(event) => resizeSpacerPair(resizeContext, event, section, nextLeaf)}
          />
        ) : null}
        {resizePanel ? (
          <div
            role="separator"
            aria-label={`Resize ${panel?.label ?? 'section'}`}
            aria-orientation="vertical"
            className="sink-bar-panel-resizer"
            data-leading={leadingHandle || undefined}
            onPointerDown={(event) =>
              resizeBarPanel(resizeContext, event, resizePanel, leadingHandle)
            }
          />
        ) : null}
        {resizable ? (
          <div
            role="separator"
            aria-label={
              host.kind === 'container' ? 'Resize container sections' : 'Resize floating sections'
            }
            aria-orientation={axis === 'row' ? 'vertical' : 'horizontal'}
            onPointerDown={(event) => startSectionResize(resizeContext, event, axis, node, next)}
            style={{
              position: 'absolute',
              zIndex: 12,
              touchAction: 'none',
              ...(axis === 'row'
                ? { top: 0, bottom: 0, right: -4, width: 8, cursor: 'col-resize' }
                : { left: 0, right: 0, bottom: -4, height: 8, cursor: 'row-resize' }),
            }}
          />
        ) : null}
      </div>
    );
  };

  if (!tree) return null;
  if (dock) {
    const axes = leafAxes(tree, group.direction);
    return (
      <>
        <span hidden ref={setMeasureEl} />
        <DockGrid
          root={dock}
          label={host.kind === 'container' ? `${host.containerId} sections` : undefined}
          resizable={editing && !edit.dragItem}
          onResizeEnd={onDockResizeEnd}
          sashLabel="Resize container sections"
          renderLeaf={(id) => render(id, axes.get(id) ?? group.direction, undefined, true)}
        />
      </>
    );
  }
  if (typeof tree !== 'string') return render(tree, group.direction, undefined, true);
  return (
    <div
      style={{
        display: 'flex',
        flex: 1,
        alignSelf: 'stretch',
        flexDirection: group.direction,
        justifyContent: bar ? 'flex-end' : undefined,
        minWidth: 0,
        minHeight: 0,
      }}
    >
      {render(tree, group.direction)}
    </div>
  );
}
