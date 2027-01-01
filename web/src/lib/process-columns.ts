/**
 * The widths of the Port and RAM columns in Running Processes (DESIGN.md "Run, Test and Running Processes"). The name
 * gets the rest. A width someone dragged is kept in this browser; without one, Port is as wide as what stands in it.
 */
export type ProcessColumn = 'port' | 'ram';
export type ProcessColumnWidths = Partial<Record<ProcessColumn, number>>;

const KEY = 'sink-running-processes-columns';
/** What the name keeps, however wide the other columns were made. */
export const NAME_MIN = 88;
/** A digit in the mono font at 12, a little rounded up. */
const DIGIT = 7.3;
/** Open in Preview with the gap before it. */
const PREVIEW = 32;
const PORT_MIN = 36;
const PORT_AUTO_MAX = 124;
/** "1023 MB" whole: the number is never cut. */
const RAM_MIN = 56;
const WIDEST = 600;

export function portMinimum(ports: number[][], preview: boolean): number {
  return PORT_MIN + (preview && ports.some((list) => list.length > 0) ? PREVIEW : 0);
}

/** The widths to draw: the dragged ones, and for the rest what the rows need. */
export function processColumnWidths(
  chosen: ProcessColumnWidths,
  ports: number[][],
  preview: boolean,
): Record<ProcessColumn, number> {
  const longest = Math.max(0, ...ports.map((list) => list.join(', ').length));
  const least = portMinimum(ports, preview);
  const needed = Math.ceil(longest * DIGIT) + (preview && longest > 0 ? PREVIEW : 0);
  return {
    port: Math.max(least, chosen.port ?? Math.min(PORT_AUTO_MAX, needed)),
    ram: Math.max(RAM_MIN, chosen.ram ?? RAM_MIN),
  };
}

/** The columns as CSS: Port and RAM give up room before the name gets less than its least. */
export function processGridColumns(widths: Record<ProcessColumn, number>, portLeast: number) {
  return `minmax(${NAME_MIN}px, 1fr) minmax(${portLeast}px, ${widths.port}px) minmax(${RAM_MIN}px, ${widths.ram}px) 28px`;
}

/**
 * A column's width after its left edge moved by `moved` (to the right is positive, and makes it narrower).
 * `spare` is what the name can still give up.
 */
export function draggedWidth(
  column: ProcessColumn,
  start: number,
  moved: number,
  spare: number,
  portLeast: number,
): number {
  const least = column === 'port' ? portLeast : RAM_MIN;
  const most = Math.max(least, Math.min(WIDEST, start + Math.max(0, spare)));
  return Math.round(Math.max(least, Math.min(most, start - moved)));
}

export function loadProcessColumns(): ProcessColumnWidths {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown> | null;
    const widths: ProcessColumnWidths = {};
    for (const column of ['port', 'ram'] as const) {
      const width = raw?.[column];
      if (typeof width === 'number' && width >= PORT_MIN && width <= WIDEST) widths[column] = width;
    }
    return widths;
  } catch {
    return {};
  }
}

export function saveProcessColumns(widths: ProcessColumnWidths): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(widths));
  } catch {
    // Without storage the widths last until the page is reloaded.
  }
}
