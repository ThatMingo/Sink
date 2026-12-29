import { useSyncExternalStore } from 'react';
import { CONTROL_STEP, type TopRow } from './layout-sizing';

/**
 * The strip at the top of Sink's window that the page may use itself: Sink installed as an app in Chrome or Edge, after
 * the person clicked the small arrow in the window's title bar once ("Window Controls Overlay",
 * https://developer.mozilla.org/docs/Web/API/Window_Controls_Overlay_API). Everywhere else there is none, and nothing
 * in the layout changes.
 */
export interface TitleStrip {
  /** What the window's own buttons cover at the left (a Mac's red, yellow and green ones), from the window's edge. */
  left: number;
  /** The same at the right: the browser's menu, and on Windows and Linux the window's buttons. */
  right: number;
  height: number;
}

interface WindowControlsOverlay extends EventTarget {
  readonly visible: boolean;
  getTitlebarAreaRect(): DOMRect;
}

const overlay = (): WindowControlsOverlay | undefined =>
  typeof navigator === 'undefined'
    ? undefined
    : (navigator as Navigator & { windowControlsOverlay?: WindowControlsOverlay })
        .windowControlsOverlay;

export const titleStripFilled = (): boolean => Boolean(overlay()?.visible);

let last: TitleStrip | null = null;

function read(): TitleStrip | null {
  const area = overlay()?.visible ? overlay()!.getTitlebarAreaRect() : null;
  if (!area?.height) return (last = null);
  const next = {
    left: Math.ceil(area.left),
    right: Math.max(0, Math.ceil(window.innerWidth - area.right)),
    height: Math.ceil(area.bottom),
  };
  // The same object while nothing changed, so React doesn't draw again.
  if (last?.left === next.left && last.right === next.right && last.height === next.height)
    return last;
  return (last = next);
}

function subscribe(changed: () => void): () => void {
  const from = overlay();
  from?.addEventListener('geometrychange', changed);
  window.addEventListener('resize', changed);
  return () => {
    from?.removeEventListener('geometrychange', changed);
    window.removeEventListener('resize', changed);
  };
}

export function useTitleStrip(): TitleStrip | null {
  return useSyncExternalStore(subscribe, read, () => null);
}

/** A window without such a strip, such as a browser tab: Sink's top row looks the same there, with nothing in the way. */
export const NO_STRIP: TitleStrip = { left: 0, right: 0, height: 0 };

/** The usual height of the Top Bar, and the part of it that its Panels fill. */
const TOP_BAR = 48;
const TOP_BAR_ROW = 44;

/**
 * Sink's top row: the window's buttons, the show/hide buttons, the Top Bar and the browser's menu stand in it, across
 * the whole window, and everything else starts below it, all at one height. It is as low as it goes without cutting the
 * Top Bar's Panels off at the window's edge, so what stands in it is in its middle (3 px under the buttons of a Mac).
 *
 * No other Container reaches into it, because the browser paints a solid box in one color behind the window's buttons
 * and behind its menu. The row has that color all over, so the boxes don't show, whatever bars are shown.
 */
const rowHeight = (strip: TitleStrip) => Math.max(strip.height, TOP_BAR_ROW);

/** Where the show/hide buttons start in the row: right after the window's buttons. */
export function stripControls(strip: TitleStrip): { left: number; top: number } {
  return { left: strip.left || 16, top: (rowHeight(strip) - CONTROL_STEP.size) / 2 };
}

export function topRow(strip: TitleStrip, controlsCount: number, framePadding: number): TopRow {
  const leftEnd = controlsCount
    ? stripControls(strip).left + controlsCount * CONTROL_STEP.step
    : strip.left && strip.left + CONTROL_STEP.gap;
  return {
    under: rowHeight(strip) - framePadding,
    left: Math.max(0, leftEnd - framePadding),
    right: Math.max(0, strip.right - framePadding),
  };
}

/**
 * Where a Top Bar of this height starts, from the window's top edge, and the space under it; below zero, its empty edge
 * lies over what is under it. A bar of the usual height has its middle in the row's middle, so it can reach over the
 * row's edges with the few pixels its Panels don't fill. A higher one, with a whole Panel in it, starts at the window's
 * edge and gets the usual space under it.
 */
export function topBarPlace(
  strip: TitleStrip,
  size: number,
  framePadding: number,
): { top: number; under: number } {
  const spare = (rowHeight(strip) - TOP_BAR) / 2;
  const higher = Math.max(0, size - TOP_BAR);
  return {
    top: spare < 0 ? Math.min(0, spare + higher) : spare,
    under: Math.min(Math.max(spare, framePadding), spare + higher),
  };
}

/**
 * The part of the top row that moves the window: all of it. In it the computer keeps the pointer to itself, so a bar
 * that shows by itself at the window's edge gets none, and its edge stays free. What stands on it (buttons, Panels,
 * popups) says "not here" in title-strip.css.
 */
export function dragArea(
  strip: TitleStrip,
  bars: Record<'sidebar' | 'rightBar', { shown: boolean; autoHide: boolean }>,
): { left: number; right: number; top: number; height: number } {
  const free = (bar: { shown: boolean; autoHide: boolean }) => (bar.autoHide && !bar.shown ? 8 : 0);
  return {
    left: free(bars.sidebar),
    right: free(bars.rightBar),
    top: 0,
    height: rowHeight(strip),
  };
}
