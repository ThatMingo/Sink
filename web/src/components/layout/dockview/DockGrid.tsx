import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  DockviewReact,
  type DockviewApi,
  type DockviewReadyEvent,
  type DockviewTheme,
  type IDockviewPanelProps,
  type SerializedDockview,
} from 'dockview-react';
import 'dockview-react/dist/styles/dockview.css';
import './dockview.css';

/**
 * A grid of places drawn by Dockview. Sink keeps its own layout as the saved
 * record; this component turns it into a Dockview grid, lets Dockview own the
 * geometry (splits, dividers, minimum sizes, hiding and showing) and reports
 * the sizes back when the user finishes dragging a divider.
 */

export type DockAxis = 'row' | 'column';

export interface DockLeaf {
  kind: 'leaf';
  id: string;
  visible: boolean;
  /** Share of the free space along the parent's axis. Ignored when `fixed` is set. */
  weight: number;
  /** A fixed extent along the parent's axis, in px. */
  fixed?: number;
  minWidth: number;
  minHeight: number;
  maxWidth?: number;
  maxHeight?: number;
}

export interface DockBranch {
  kind: 'branch';
  id: string;
  direction: DockAxis;
  weight: number;
  fixed?: number;
  children: DockNode[];
}

export type DockNode = DockLeaf | DockBranch;

const PANEL_PREFIX = 'p:';
const GROUP_PREFIX = 'g:';
const NOMINAL = 1000;

const theme: DockviewTheme = { name: 'sink', className: 'sink-dockview', gap: 0 };

type LeafRenderer = (leafId: string) => ReactNode;
const RenderContext = createContext<LeafRenderer>(() => null);

function LeafPanel({ params }: IDockviewPanelProps<{ leafId: string }>) {
  const render = useContext(RenderContext);
  return <div className="sink-dock-leaf">{render(params.leafId)}</div>;
}

const components = { leaf: LeafPanel };

function isVisible(node: DockNode): boolean {
  return node.kind === 'leaf' ? node.visible : node.children.some(isVisible);
}

/**
 * Children of a branch as Dockview sees them: same-direction branches are merged into their parent. A merged
 * branch's children share that branch's own weight, in their proportions: weights are shares within their own
 * split, so taken as they are they would be counted on the parent's scale (a row [[A, B], C] at 0.5 / 0.5 inside
 * 0.5 / 0.5 gave A, B and C a third each, and every reload drew different sizes from the saved ones).
 */
function expand(branch: DockBranch): DockNode[] {
  return branch.children.flatMap((child) => {
    if (child.kind !== 'branch' || child.direction !== branch.direction) return [child];
    const inner = expand(child);
    const flexible = inner.filter((node) => node.fixed === undefined);
    const shown = flexible.filter(isVisible);
    const total =
      (shown.length ? shown : flexible).reduce(
        (sum, node) => sum + Math.max(0.0001, node.weight),
        0,
      ) || 1;
    return inner.map((node) =>
      node.fixed === undefined
        ? { ...node, weight: (Math.max(0.0001, node.weight) * child.weight) / total }
        : node,
    );
  });
}

/** Splits `extent` between the children, fixed ones first, the rest by weight. */
function shareOut(
  children: DockNode[],
  extent: number,
  count: (node: DockNode) => boolean,
): number[] {
  const counted = children.map(count);
  const fixedTotal = children.reduce(
    (sum, child, idx) => sum + (counted[idx] && child.fixed !== undefined ? child.fixed : 0),
    0,
  );
  const weightTotal = children.reduce(
    (sum, child, idx) =>
      sum + (counted[idx] && child.fixed === undefined ? Math.max(0.0001, child.weight) : 0),
    0,
  );
  const free = Math.max(0, extent - fixedTotal);
  return children.map((child) => {
    if (child.fixed !== undefined) return child.fixed;
    return weightTotal > 0 ? (free * Math.max(0.0001, child.weight)) / weightTotal : 0;
  });
}

interface Built {
  json: SerializedDockview;
}

/** Sizes every node along its parent's axis, then writes the Dockview layout. */
function buildLayout(root: DockNode, width: number, height: number): Built {
  const panels: SerializedDockview['panels'] = {};
  const rootBranch: DockBranch =
    root.kind === 'branch'
      ? root
      : { kind: 'branch', id: '__root', direction: 'row', weight: 1, children: [root] };

  const leafJson = (leaf: DockLeaf, size: number, visible: boolean) => {
    const panelId = PANEL_PREFIX + leaf.id;
    panels[panelId] = {
      id: panelId,
      contentComponent: 'leaf',
      title: leaf.id,
      params: { leafId: leaf.id },
      minimumWidth: leaf.minWidth,
      minimumHeight: leaf.minHeight,
      maximumWidth: leaf.maxWidth,
      maximumHeight: leaf.maxHeight,
    };
    return {
      type: 'leaf' as const,
      data: { id: GROUP_PREFIX + leaf.id, views: [panelId], activeView: panelId, hideHeader: true },
      size: Math.max(1, Math.round(size)),
      ...(visible ? {} : { visible: false }),
    };
  };

  // `extent` is the branch's size along its own axis, `cross` along the other.
  const branchJson = (
    branch: DockBranch,
    extent: number,
    cross: number,
    size: number,
    visible: boolean,
  ): unknown => {
    const children = expand(branch);
    // Shown children share the space among themselves; hidden ones keep the size they'd have if all were shown.
    const shown = shareOut(children, extent, isVisible);
    const all = shareOut(children, extent, () => true);
    const data = children.map((child, idx) => {
      const childVisible = isVisible(child);
      const childSize = childVisible ? shown[idx] : all[idx];
      return child.kind === 'leaf'
        ? leafJson(child, childSize, childVisible)
        : branchJson(child, cross, childSize, childSize, childVisible);
    });
    return {
      type: 'branch',
      data,
      size: Math.max(1, Math.round(size)),
      ...(visible ? {} : { visible: false }),
    };
  };

  const horizontal = rootBranch.direction === 'row';
  const w = width || NOMINAL;
  const h = height || NOMINAL;
  const rootJson = branchJson(
    rootBranch,
    horizontal ? w : h,
    horizontal ? h : w,
    horizontal ? h : w,
    true,
  );
  return {
    json: {
      grid: {
        root: rootJson as SerializedDockview['grid']['root'],
        width: w,
        height: h,
        orientation: horizontal
          ? ('HORIZONTAL' as SerializedDockview['grid']['orientation'])
          : ('VERTICAL' as SerializedDockview['grid']['orientation']),
      },
      panels,
    },
  };
}

interface SerialNode {
  type: 'leaf' | 'branch';
  data: unknown;
  size?: number;
  visible?: boolean;
}

/** Dockview's own branch, as far as this file uses it. Not part of Dockview's public API. */
interface GridBranch {
  children: (GridBranch | object)[];
  splitview?: { viewItems: { visible: boolean; size: number }[]; relayout: () => void };
}

/**
 * Puts every shown place at the size the saved layout gives it, without rebuilding the grid, so the Panels inside
 * keep running. The same layout always gives the same picture, whatever was shown or hidden before.
 */
function applySizes(api: DockviewApi, root: DockNode, width: number, height: number): boolean {
  const grid = (api as unknown as { component?: { gridview?: { root?: GridBranch } } }).component
    ?.gridview;
  if (!grid?.root) return false;
  const { json } = buildLayout(root, width, height);
  const walk = (node: GridBranch, serial: SerialNode) => {
    const items = node.splitview?.viewItems;
    const data = serial.data as SerialNode[];
    if (!items || !Array.isArray(data) || items.length !== data.length) return;
    data.forEach((child, idx) => {
      if (items[idx].visible && child.visible !== false && child.size) items[idx].size = child.size;
    });
    node.splitview?.relayout();
    node.children.forEach((child, idx) => {
      if ('children' in child && data[idx]?.type === 'branch') walk(child as GridBranch, data[idx]);
    });
  };
  walk(grid.root, json.grid.root as unknown as SerialNode);
  return true;
}

/** Dockview's frame around the grid, as far as this file uses it. Not part of Dockview's public API. */
interface DockShell {
  _middleColumn?: {
    minimumSize: number;
    _splitview?: { viewItems: { view: { minimumSize: number } }[] };
  };
}

/**
 * Lets the grid be as narrow and as low as its box. Dockview (8.11.1) lays its frame out at 100 by 100 at least, with no
 * option for it, so in a narrower Sidebar everything was drawn wider than the Sidebar and nothing could be centered.
 * The places in the grid keep their own minimum sizes.
 */
function dropFrameMinimum(api: DockviewApi) {
  const column = (api as unknown as { component?: { _shellManager?: DockShell } }).component
    ?._shellManager?._middleColumn;
  if (!column) return;
  column.minimumSize = 0;
  for (const item of column._splitview?.viewItems ?? []) item.view.minimumSize = 0;
}

/** Reads every node's size along its parent's axis from Dockview, keyed by Sink's ids. */
export function readSizes(root: DockNode, json: SerializedDockview): Map<string, number> {
  const sizes = new Map<string, number>();
  const rootBranch: DockBranch =
    root.kind === 'branch'
      ? root
      : { kind: 'branch', id: '__root', direction: 'row', weight: 1, children: [root] };
  const walk = (branch: DockBranch, nodes: SerialNode[]) => {
    let cursor = 0;
    const take = (parent: DockBranch) => {
      for (const child of parent.children) {
        if (child.kind === 'branch' && child.direction === parent.direction) {
          const start = cursor;
          take(child);
          // A merged branch is as big as its shown children: a hidden one keeps a size Dockview remembers for it.
          let total = 0;
          let shown = 0;
          for (let i = start; i < cursor; i++) {
            total += nodes[i]?.size ?? 0;
            if (nodes[i] && nodes[i].visible !== false) shown += nodes[i].size ?? 0;
          }
          sizes.set(child.id, shown > 0 ? shown : total);
          continue;
        }
        const node = nodes[cursor++];
        if (!node) return;
        sizes.set(child.id, node.size ?? 0);
        if (child.kind === 'branch' && node.type === 'branch')
          walk(child, node.data as SerialNode[]);
      }
    };
    take(branch);
  };
  walk(rootBranch, (json.grid.root as unknown as SerialNode).data as SerialNode[]);
  return sizes;
}

/** What makes Dockview rebuild: the shape, the fixed sizes and the limits. Not visibility. */
function shapeKey(node: DockNode): string {
  if (node.kind === 'leaf') {
    return `L(${node.id},${node.fixed ?? ''},${node.minWidth},${node.minHeight},${node.maxWidth ?? ''},${node.maxHeight ?? ''})`;
  }
  return `B(${node.id},${node.direction},${node.fixed ?? ''},[${node.children.map(shapeKey).join(',')}])`;
}

function weightKey(node: DockNode): string {
  if (node.kind === 'leaf') return node.fixed !== undefined ? '' : node.weight.toFixed(3);
  const flexible = node.children.filter((child) => child.fixed === undefined);
  const total = flexible.reduce((sum, child) => sum + child.weight, 0) || 1;
  return (
    `${node.children.map((child) => (child.fixed === undefined ? (child.weight / total).toFixed(2) : 'f')).join('/')}` +
    `[${node.children.map(weightKey).join(';')}]`
  );
}

function leaves(node: DockNode): DockLeaf[] {
  return node.kind === 'leaf' ? [node] : node.children.flatMap(leaves);
}

export function DockGrid({
  root,
  renderLeaf,
  onResizeEnd,
  resizable = true,
  className,
  label,
  sashLabel = 'Resize',
  rebuildKey = '',
}: {
  root: DockNode | null;
  renderLeaf: LeafRenderer;
  /** Called once when the user lets go of a divider, with every node's size along its parent's axis. */
  onResizeEnd?: (sizes: Map<string, number>) => void;
  resizable?: boolean;
  className?: string;
  label?: string;
  /** Accessible name of every divider. */
  sashLabel?: string;
  /** A change rebuilds the grid from the saved sizes, such as entering or leaving Edit Layout mode, where many
   *  places show or hide at once and Dockview's own memory of hidden sizes would hand space to the wrong place. */
  rebuildKey?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [api, setApi] = useState<DockviewApi | null>(null);
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  const built = useRef<{ shape: string; weights: string; key: string } | null>(null);
  const echo = useRef(false);
  const rootRef = useRef(root);
  rootRef.current = root;
  const onResizeEndRef = useRef(onResizeEnd);
  onResizeEndRef.current = onResizeEnd;

  // Dockview follows its box by itself, but one picture late: it waits for the next animation frame. Dragging a
  // Container's edge then showed the box at its new size with everything in it at the old one. This observer runs
  // before the picture is drawn, so box and contents change together; Dockview's own later check finds nothing to do.
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      // Rounded as Dockview does, or it would lay everything out again by a pixel.
      const width = Math.round(entry.contentRect.width);
      const height = Math.round(entry.contentRect.height);
      // A hidden grid has no size; it keeps the sizes it had.
      if (width <= 0 || height <= 0) return;
      setBox((prev) => prev ?? { width, height });
      if (api && (api.width !== width || api.height !== height)) api.layout(width, height);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [api]);

  const shape = useMemo(() => (root ? shapeKey(root) : ''), [root]);
  const weights = useMemo(() => (root ? weightKey(root) : ''), [root]);

  // Rebuild when the shape changes, or when the sizes change from somewhere other than this grid.
  useEffect(() => {
    if (!api || !box) return;
    const current = rootRef.current;
    if (!current) {
      if (built.current) api.clear();
      built.current = null;
      return;
    }
    const last = built.current;
    const el = hostRef.current;
    const rect = el?.getBoundingClientRect();
    if (last && last.shape === shape) {
      if (last.weights === weights && last.key === rebuildKey) return;
      if (echo.current && last.key === rebuildKey) {
        echo.current = false;
        built.current = { shape, weights, key: rebuildKey };
        return;
      }
      // Same places, new sizes or a new set of shown places: resize in place, so the Panels keep running.
      for (const leaf of leaves(current)) {
        const group = api.getGroup(GROUP_PREFIX + leaf.id);
        if (group && group.api.isVisible !== leaf.visible) group.api.setVisible(leaf.visible);
      }
      if (applySizes(api, current, rect?.width || box.width, rect?.height || box.height)) {
        built.current = { shape, weights, key: rebuildKey };
        echo.current = false;
        return;
      }
    }
    const { json } = buildLayout(current, rect?.width || box.width, rect?.height || box.height);
    api.fromJSON(json);
    built.current = { shape, weights, key: rebuildKey };
    echo.current = false;
  }, [api, box, shape, weights, rebuildKey]);

  // Showing or hiding a place doesn't rebuild: the group is shown or hidden, then every place gets its saved size.
  const visibility = useMemo(
    () =>
      root
        ? leaves(root)
            .map((leaf) => `${leaf.id}:${leaf.visible ? 1 : 0}`)
            .join(',')
        : '',
    [root],
  );
  useEffect(() => {
    const current = rootRef.current;
    if (!api || !current || !built.current) return;
    let changed = false;
    for (const leaf of leaves(current)) {
      const group = api.getGroup(GROUP_PREFIX + leaf.id);
      if (group && group.api.isVisible !== leaf.visible) {
        group.api.setVisible(leaf.visible);
        changed = true;
      }
    }
    const rect = hostRef.current?.getBoundingClientRect();
    if (changed && rect && rect.width > 0) applySizes(api, current, rect.width, rect.height);
  }, [api, visibility, shape]);

  useEffect(() => {
    if (!api) return;
    api.updateOptions({ locked: !resizable });
  }, [api, resizable]);

  // Dockview's dividers are plain elements; name them so they can be found and read out.
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const label = () => {
      for (const sash of el.querySelectorAll<HTMLElement>('.dv-sash')) {
        if (sash.closest('.sink-dock-host') !== el) continue;
        if (sash.classList.contains('dv-disabled')) {
          if (sash.hasAttribute('role')) {
            sash.removeAttribute('role');
            sash.removeAttribute('aria-label');
            sash.removeAttribute('aria-orientation');
          }
          continue;
        }
        const vertical = Boolean(
          sash.closest('.dv-split-view-container')?.classList.contains('dv-horizontal'),
        );
        if (sash.getAttribute('aria-label') !== sashLabel)
          sash.setAttribute('aria-label', sashLabel);
        if (sash.getAttribute('role') !== 'separator') sash.setAttribute('role', 'separator');
        const orientation = vertical ? 'vertical' : 'horizontal';
        if (sash.getAttribute('aria-orientation') !== orientation)
          sash.setAttribute('aria-orientation', orientation);
      }
    };
    label();
    const observer = new MutationObserver(label);
    observer.observe(el, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class'],
    });
    return () => observer.disconnect();
  }, [sashLabel]);

  // One report per finished divider drag. The drag ends with the pointer let go; when that never reaches the page
  // (a context menu, a lost pointer), the sizes are still reported once the layout has been quiet for a moment.
  useEffect(() => {
    const el = hostRef.current;
    if (!el || !api) return;
    let dragging = false;
    let quiet: number | null = null;
    const commit = () => {
      if (quiet !== null) {
        window.clearTimeout(quiet);
        quiet = null;
      }
      const current = rootRef.current;
      if (!current || !onResizeEndRef.current) return;
      echo.current = true;
      window.setTimeout(() => {
        echo.current = false;
      }, 1500);
      onResizeEndRef.current(readSizes(current, api.toJSON()));
    };
    const report = () => {
      if (!dragging) return;
      dragging = false;
      window.removeEventListener('pointerup', report, true);
      window.removeEventListener('pointercancel', report, true);
      commit();
    };
    const onDown = (event: PointerEvent) => {
      if (!(event.target as HTMLElement | null)?.closest('.dv-sash')) return;
      dragging = true;
      window.addEventListener('pointerup', report, true);
      window.addEventListener('pointercancel', report, true);
    };
    const changed = api.onDidLayoutChange(() => {
      if (!dragging) return;
      if (quiet !== null) window.clearTimeout(quiet);
      quiet = window.setTimeout(commit, 1200);
    });
    el.addEventListener('pointerdown', onDown, true);
    return () => {
      el.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointerup', report, true);
      window.removeEventListener('pointercancel', report, true);
      if (quiet !== null) window.clearTimeout(quiet);
      changed.dispose();
    };
  }, [api]);

  return (
    <RenderContext.Provider value={renderLeaf}>
      <div
        ref={hostRef}
        className={`sink-dock-host${className ? ` ${className}` : ''}`}
        aria-label={label}
      >
        <DockviewReact
          components={components}
          onReady={(event: DockviewReadyEvent) => {
            dropFrameMinimum(event.api);
            setApi(event.api);
          }}
          theme={theme}
          disableDnd
          disableFloatingGroups
          hideBorders
          locked={!resizable}
          noPanelsOverlay="emptyGroup"
          singleTabMode="fullwidth"
        />
      </div>
    </RenderContext.Provider>
  );
}
