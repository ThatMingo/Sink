/**
 * A Panel's own padding (DESIGN.md: Panel padding space-10). In a Sidebar or Right Bar the Container already pads its
 * sections, so the section sets --sink-panel-pad to 0 and every Panel there sits the same distance from the edge.
 */
export const PANEL_PAD = 'var(--sink-panel-pad, 10px)';

/** The left padding of what stands beside a list inside the Panel: its distance from that list, not from the edge. */
export const padAfter = (list: boolean) => (list ? '8px' : PANEL_PAD);

/**
 * The room a Panel's top row leaves free at its right end for the button in its corner: the close button (x) of its
 * Tile, or its options button in Edit Layout mode. The section of a Panel alone in its place sets --sink-close-room;
 * it is 0 everywhere else.
 */
export const CLOSE_ROOM = 'var(--sink-close-room, 0px)';

/** What a title row does with a button that has no room left beside the options button: cut off, not under it. */
export const CORNER_CLIP = 'var(--sink-corner-clip, visible)';
