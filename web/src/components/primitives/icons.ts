/**
 * Sink Icon Map — exact SVG path data, stroke widths, dim background paths,
 * fill flags, dashed stroke handling, and visual-bounds centering transforms
 * extracted verbatim from docs/WORK/ds-gen/icons.json and sink-design/SinkIcon.dc.html.
 */

export interface IconDefinition {
  /** Primary SVG path data (in 0 0 16 16 viewBox) */
  d: string;
  /** Stroke width (default 1.4) for stroke icons */
  w?: number;
  /** Optional 25%-opacity background path (e.g. spin, appearance) */
  dim?: string;
  /** True for filled icons (more, stop) */
  fill?: true;
  /** Stroke dasharray (outside = "2 2.4") */
  dash?: string;
  /** Precomputed visual-bounds centering transform */
  tf?: string;
}

const MORE_DOTS =
  'M4.8 8a1.3 1.3 0 1 1-2.6 0a1.3 1.3 0 1 1 2.6 0zM9.3 8a1.3 1.3 0 1 1-2.6 0a1.3 1.3 0 1 1 2.6 0zM13.8 8a1.3 1.3 0 1 1-2.6 0a1.3 1.3 0 1 1 2.6 0z';

export const ICON_MAP = {
  plus: {
    d: 'M8 3.5v9M3.5 8h9',
    w: 1.5,
    tf: 'translate(0 0)',
  },
  appearance: {
    d: 'M13.5 8a5.5 5.5 0 1 1-11 0a5.5 5.5 0 1 1 11 0zM8 2.5v11',
    w: 1.4,
    dim: 'M8 5h4.6M8 8h5.5M8 11h4.6',
    tf: 'translate(0.0 0.0)',
  },
  hand: {
    d: 'M5.5 8V3.8a1 1 0 0 1 2 0V7.5M7.5 7V3a1 1 0 0 1 2 0v4.5M9.5 7.5V4a1 1 0 0 1 2 0v5c0 2.8-1.8 4.5-4.2 4.5-1.6 0-2.5-.7-3.4-2L2.6 8.9a1 1 0 0 1 1.6-1.2L5.5 9',
    w: 1.3,
    tf: 'translate(1.05 0.25)',
  },
  bolt: {
    d: 'M9 1.8L3.5 9h4l-1 5.2L12.5 7h-4z',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  check: {
    d: 'M3.5 8.5l3 3 6-7',
    w: 2,
    tf: 'translate(0.0 0.0)',
  },
  chevR: {
    d: 'M6 4l4 4-4 4',
    w: 1.8,
    tf: 'translate(0 0)',
  },
  chevD: {
    d: 'M4 6l4 4 4-4',
    w: 2,
    tf: 'translate(0 0)',
  },
  chevL: {
    d: 'M10 4L6 8l4 4',
    w: 1.8,
    tf: 'translate(0 0)',
  },
  x: {
    d: 'M4.5 4.5l7 7M11.5 4.5l-7 7',
    w: 1.8,
    tf: 'translate(0 0)',
  },
  search: {
    d: 'M11.6 7.2a4.4 4.4 0 1 1-8.8 0a4.4 4.4 0 1 1 8.8 0zM10.3 10.3l3 3',
    w: 1.4,
    tf: 'translate(-0.05 -0.05)',
  },
  file: {
    d: 'M4.5 1.8h4.6l3.4 3.4v8a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1V2.8a1 1 0 0 1 1-1zM9 2v3.4h3.4',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  filePlus: {
    d: 'M4.5 1.8h4.6l3.4 3.4v8a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1V2.8a1 1 0 0 1 1-1zM8 7.5v4.5M5.75 9.75h4.5',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  folder: {
    d: 'M2 4.5a1.5 1.5 0 0 1 1.5-1.5h3l1.5 1.8h4.5A1.5 1.5 0 0 1 14 6.3v5.2a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  folderOpen: {
    d: 'M2 11.5V4.5A1.5 1.5 0 0 1 3.5 3h3l1.5 1.8h4A1.5 1.5 0 0 1 13.5 6.3V7M2 11.5l1.4-3.6A1.5 1.5 0 0 1 4.8 7h8.7a.8.8 0 0 1 .75 1.1l-1.3 3.9a1.5 1.5 0 0 1-1.4 1H3.5A1.5 1.5 0 0 1 2 11.5z',
    w: 1.4,
    tf: 'translate(-0.15 0.0)',
  },
  folderPlus: {
    d: 'M2 4.5a1.5 1.5 0 0 1 1.5-1.5h3l1.5 1.8h4.5A1.5 1.5 0 0 1 14 6.3v5.2a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5zM8 6.5v4.5M5.75 8.75h4.5',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  collapse: {
    d: 'M4.5 2.5L8 6l3.5-3.5M4.5 13.5L8 10l3.5 3.5',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  copy: {
    d: 'M7 5h4.5a2 2 0 0 1 2 2v4.5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM11 5V4a1.5 1.5 0 0 0-1.5-1.5h-5A1.5 1.5 0 0 0 3 4v5A1.5 1.5 0 0 0 4.5 10.5H5',
    w: 1.4,
    tf: 'translate(-0.25 0.0)',
  },
  retry: {
    d: 'M13 8a5 5 0 1 1-1.5-3.6M12 2v3h-3',
    w: 1.4,
    tf: 'translate(-0.0 0.51)',
  },
  reply: {
    d: 'M6.5 3.5L3 7l3.5 3.5M3 7h6.5a3.5 3.5 0 0 1 3.5 3.5v2',
    w: 1.4,
    tf: 'translate(0 0)',
  },
  undo: {
    d: 'M5.5 3.5L2.5 6.5l3 3M2.5 6.5H10a3.5 3.5 0 0 1 0 7H7',
    w: 1.4,
    tf: 'translate(0.0 -0.5)',
  },
  arrowUp: {
    d: 'M8 13V3.5M4 7.5l4-4 4 4',
    w: 2,
    tf: 'translate(0.0 -0.25)',
  },
  arrowDown: {
    d: 'M8 3v9.5M4 8.5l4 4 4-4',
    w: 1.6,
    tf: 'translate(0.0 0.25)',
  },
  queue: {
    d: 'M1.75 2.75h8M1.75 6.75h8M1.75 10.75h5M11.75 8.25v5M9.25 10.75h5',
    w: 1.8,
    tf: 'translate(0.0 0.0)',
  },
  gear: {
    d: 'M6.85 3.03L7.04 1.57A6.5 6.5 0 0 1 8.96 1.57L9.15 3.03A5.1 5.1 0 0 1 10.70 3.67L11.87 2.77A6.5 6.5 0 0 1 13.23 4.13L12.33 5.30A5.1 5.1 0 0 1 12.97 6.85L14.43 7.04A6.5 6.5 0 0 1 14.43 8.96L12.97 9.15A5.1 5.1 0 0 1 12.33 10.70L13.23 11.87A6.5 6.5 0 0 1 11.87 13.23L10.70 12.33A5.1 5.1 0 0 1 9.15 12.97L8.96 14.43A6.5 6.5 0 0 1 7.04 14.43L6.85 12.97A5.1 5.1 0 0 1 5.30 12.33L4.13 13.23A6.5 6.5 0 0 1 2.77 11.87L3.67 10.70A5.1 5.1 0 0 1 3.03 9.15L1.57 8.96A6.5 6.5 0 0 1 1.57 7.04L3.03 6.85A5.1 5.1 0 0 1 3.67 5.30L2.77 4.13A6.5 6.5 0 0 1 4.13 2.77L5.30 3.67A5.1 5.1 0 0 1 6.85 3.03ZM10.1 8a2.1 2.1 0 1 1-4.2 0 2.1 2.1 0 1 1 4.2 0z',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  usage: {
    d: 'M4 12.5V9M8 12.5V3.5M12 12.5V6.5',
    w: 1.8,
    tf: 'translate(0.0 0.0)',
  },
  editLayout: {
    d: 'M3.6 2.5h1.8A1.6 1.6 0 0 1 7 4.1v1.8A1.6 1.6 0 0 1 5.4 7.5H3.6A1.6 1.6 0 0 1 2 5.9V4.1A1.6 1.6 0 0 1 3.6 2.5zM3.6 9h1.8A1.6 1.6 0 0 1 7 10.6v1.3a1.6 1.6 0 0 1-1.6 1.6H3.6A1.6 1.6 0 0 1 2 11.9v-1.3A1.6 1.6 0 0 1 3.6 9zM10.1 2.5h2.3a1.6 1.6 0 0 1 1.6 1.6v7.8a1.6 1.6 0 0 1-1.6 1.6h-2.3a1.6 1.6 0 0 1-1.6-1.6V4.1a1.6 1.6 0 0 1 1.6-1.6z',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  sidebar: {
    d: 'M4.5 3h7A2.5 2.5 0 0 1 14 5.5v5a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 2 10.5v-5A2.5 2.5 0 0 1 4.5 3zM6.5 3v10',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  topbar: {
    d: 'M4.5 3h7A2.5 2.5 0 0 1 14 5.5v5a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 2 10.5v-5A2.5 2.5 0 0 1 4.5 3zM2 6.5h12',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  /** `sidebar` and `topbar` with the line on the other side. */
  rightbar: {
    d: 'M4.5 3h7A2.5 2.5 0 0 1 14 5.5v5a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 2 10.5v-5A2.5 2.5 0 0 1 4.5 3zM9.5 3v10',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  bottombar: {
    d: 'M4.5 3h7A2.5 2.5 0 0 1 14 5.5v5a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 2 10.5v-5A2.5 2.5 0 0 1 4.5 3zM2 9.5h12',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  branch: {
    d: 'M4.5 2v12M4.5 11.5c0-3.5 7-2.5 7-6M11.5 5.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 1 0 0 3',
    w: 1.4,
    tf: 'translate(-0.75 0.0)',
  },
  trash: {
    d: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.6-8.5',
    w: 1.4,
    tf: 'translate(0.0 -0.45)',
  },
  pencil: {
    d: 'M10.5 2.5l3 3L6 13H3v-3z',
    w: 1.4,
    tf: 'translate(-0.25 0.25)',
  },
  warning: {
    d: 'M8 1.8l6.5 11.7H1.5zM8 5.8v3M8 11.2v.1',
    w: 1.6,
    tf: 'translate(0.0 0.35)',
  },
  lock: {
    d: 'M5 7h6a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2zM5.5 7V5a2.5 2.5 0 0 1 5 0v2',
    w: 1.6,
    tf: 'translate(0.0 -0.25)',
  },
  pin: {
    d: 'M10 2l4 4-2.5 1.5-2.5 2.5.5 3L8 15 1 8l2-1.5 3 .5L8.5 4.5z',
    w: 1.6,
    tf: 'translate(0.5 -0.5)',
  },
  sparkle: {
    d: 'M8 2l1.3 3.7L13 7l-3.7 1.3L8 12l-1.3-3.7L3 7l3.7-1.3z',
    w: 1.4,
    tf: 'translate(0.0 1.0)',
  },
  chat: {
    d: 'M2.5 4a1.5 1.5 0 0 1 1.5-1.5h8A1.5 1.5 0 0 1 13.5 4v5.5A1.5 1.5 0 0 1 12 11H6.5L3.5 13.5V11A1.5 1.5 0 0 1 2.5 9.5z',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  layers: {
    d: 'M8 2.5l6 3-6 3-6-3zM2 8.5l6 3 6-3M2 11.5l6 3 6-3',
    w: 1.4,
    tf: 'translate(0.0 -0.5)',
  },
  phone: {
    d: 'M5.5 1.5h5A1.5 1.5 0 0 1 12 3v10a1.5 1.5 0 0 1-1.5 1.5h-5A1.5 1.5 0 0 1 4 13V3a1.5 1.5 0 0 1 1.5-1.5zM7 12h2',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  spin: {
    d: 'M8 2.5a5.5 5.5 0 0 1 5.5 5.5',
    w: 2,
    dim: 'M13.5 8a5.5 5.5 0 1 1-11 0a5.5 5.5 0 1 1 11 0z',
    tf: 'translate(0 0)',
  },
  outside: {
    d: 'M13.5 8a5.5 5.5 0 1 1-11 0a5.5 5.5 0 1 1 11 0z',
    w: 2,
    dash: '2 2.4',
    tf: 'translate(0 0)',
  },
  merge: {
    d: 'M4.5 2v12M4.5 5.5c0 3 7 2 7 6.5M11.5 14.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 1 0 0 3',
    w: 1.4,
    tf: 'translate(-0.75 -0.25)',
  },
  stash: {
    d: 'M2.5 5.5h11v7a1.5 1.5 0 0 1-1.5 1.5H4a1.5 1.5 0 0 1-1.5-1.5zM2 2.5h12v3H2zM6.5 8.5h3',
    w: 1.4,
    tf: 'translate(0.0 -0.25)',
  },
  reveal: {
    d: 'M9 3h4v4M13 3L7.5 8.5M11 9.5V13H3V5h3.5',
    w: 1.5,
    tf: 'translate(0.0 0.0)',
  },
  steer: {
    d: 'M13.5 8a5.5 5.5 0 1 1-11 0a5.5 5.5 0 1 1 11 0zM9.5 8a1.5 1.5 0 1 1-3 0a1.5 1.5 0 1 1 3 0zM2.6 7.1l3.9.7M9.5 7.8l3.9-.7M8 9.5v4',
    w: 1.6,
    tf: 'translate(0 0)',
  },
  chevU: {
    d: 'M4 10l4-4 4 4',
    w: 2,
    tf: 'translate(0 0)',
  },
  code: {
    d: 'M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5M9 3l-2 10',
    w: 1.5,
    tf: 'translate(0.0 0.0)',
  },
  wrap: {
    d: 'M2.5 4h11M2.5 8h9a2 2 0 0 1 0 4H8.5M10 10.5L8.5 12l1.5 1.5M2.5 12h3',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  eye: {
    d: 'M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8zM10 8a2 2 0 1 1-4 0a2 2 0 1 1 4 0z',
    w: 1.4,
    tf: 'translate(-0.0 0.0)',
  },
  split: {
    d: 'M4.5 3h7A2.5 2.5 0 0 1 14 5.5v5a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 2 10.5v-5A2.5 2.5 0 0 1 4.5 3zM8 3v10',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  qr: {
    d: 'M2.5 2.5h4v4h-4zM9.5 2.5h4v4h-4zM2.5 9.5h4v4h-4zM9.5 9.5h1.5v1.5M13.5 9.5v4h-4',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  approvals: {
    d: 'M8 1.8l5 2v4c0 3-2.2 5.2-5 6.4-2.8-1.2-5-3.4-5-6.4v-4zM5.8 8.2l1.6 1.6 3-3.2',
    w: 1.5,
    tf: 'translate(0.0 0.0)',
  },
  activity: {
    d: 'M1.5 8h3l2-4.5 3 9 2-4.5h3',
    w: 1.5,
    tf: 'translate(0.0 0.0)',
  },
  plan: {
    d: 'M2.5 4l1.2 1.2 2-2.2M7.5 4.5h6M2.5 10l1.2 1.2 2-2.2M7.5 10.5h6',
    w: 1.5,
    tf: 'translate(0.0 0.9)',
  },
  eyeOff: {
    d: 'M2 2l12 12M6.6 3.7A6.8 6.8 0 0 1 8 3.5c4.1 0 6.5 4.5 6.5 4.5a11 11 0 0 1-1.8 2.4M4.2 4.9C2.5 6.1 1.5 8 1.5 8s2.4 4.5 6.5 4.5c1.1 0 2-.3 2.9-.7',
    w: 1.4,
    tf: 'translate(-0.0 0.0)',
  },
  save: {
    d: 'M3.5 2.5h7.2l2.8 2.8v7.2a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zM5.5 2.5v3h4.5v-3M5 13.5v-4h6v4',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  composer: {
    d: 'M2.5 5.5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2zM5 8h3.5M10.5 6.3v3.4',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  changed: {
    d: 'M4.5 1.8h4.6l3.4 3.4v8a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1V2.8a1 1 0 0 1 1-1zM6 7.5h4M8 5.5v4M6 11.5h4',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  breadcrumb: {
    d: 'M3.5 4.5L7 8l-3.5 3.5M9 4.5L12.5 8 9 11.5',
    w: 1.5,
    tf: 'translate(0.0 0.0)',
  },
  view: {
    d: 'M3.5 2.5h3v3h-3zM9.5 2.5h3v3h-3zM3.5 9.5h3v3h-3zM9.5 9.5h3v3h-3z',
    w: 1.4,
    tf: 'translate(0.0 0.5)',
  },
  run: {
    d: 'M5 3.5v9l7-4.5z',
    w: 1.4,
    tf: 'translate(-0.5 0.0)',
  },
  test: {
    d: 'M6 2.5h4M6.5 2.5v4L3 12.5a1 1 0 0 0 .9 1.5h8.2a1 1 0 0 0 .9-1.5L9.5 6.5v-4M4.8 10h6.4',
    w: 1.4,
    tf: 'translate(0.0 -0.25)',
  },
  files: {
    d: 'M4.5 3.5h2.3l1.2 1.4h4.2a1.3 1.3 0 0 1 1.3 1.3v4.3M2.5 6.2h2.6l1.2 1.4h4.1a1.3 1.3 0 0 1 1.3 1.3v2.9a1.2 1.2 0 0 1-1.2 1.2H3.7a1.2 1.2 0 0 1-1.2-1.2z',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  home: {
    d: 'M2.5 7.6 8 3l5.5 4.6M4 6.6V13h2.9V9.6h2.2V13H12V6.6',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  grid: {
    d: 'M3 3h4v4H3zM9 3h4v4H9zM3 9h4v4H3zM9 9h4v4H9z',
    w: 1.3,
    tf: 'translate(0.0 0.0)',
  },
  list: {
    d: 'M5.5 4.5h8M5.5 8h8M5.5 11.5h8M2.5 4.5h.6M2.5 8h.6M2.5 11.5h.6',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  columns: {
    d: 'M2.5 3.5h11v9h-11zM6.2 3.5v9M9.8 3.5v9',
    w: 1.3,
    tf: 'translate(0.0 0.0)',
  },
  back: {
    d: 'M10 3.5 5.5 8l4.5 4.5',
    w: 1.5,
    tf: 'translate(0.0 0.0)',
  },
  forward: {
    d: 'M6 3.5 10.5 8 6 12.5',
    w: 1.5,
    tf: 'translate(0.0 0.0)',
  },
  image: {
    d: 'M2.5 3.5h11v9h-11zM2.5 10.5l3-3 2.5 2.5 1.8-1.8 3.7 3.3M10.3 6.3h.1',
    w: 1.3,
    tf: 'translate(0.0 0.0)',
  },
  transfer: {
    d: 'M5.5 13V3M3 5.5l2.5-2.5L8 5.5M10.5 3v10M8 10.5l2.5 2.5 2.5-2.5',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  upload: {
    d: 'M8 10.5v-8M4.8 5.7L8 2.5l3.2 3.2M3 13.5h10',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  download: {
    d: 'M8 2.5v8M4.8 7.3L8 10.5l3.2-3.2M3 13.5h10',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  processes: {
    d: 'M3 2.5h10a1 1 0 0 1 1 1v3H2v-3a1 1 0 0 1 1-1zM2 9.5h12v3a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1zM11 4.5h.01M11 11.5h.01',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  external: {
    d: 'M9 3h4v4M13 3L7 9M11 10v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2',
    w: 1.6,
    tf: 'translate(0.0 0.0)',
  },
  monitor: {
    d: 'M5 3.5h6A1.5 1.5 0 0 1 12.5 5v6a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 11V5A1.5 1.5 0 0 1 5 3.5zM6.5 1.5v2M9.5 1.5v2M6.5 12.5v2M9.5 12.5v2M1.5 6.5h2M1.5 9.5h2M12.5 6.5h2M12.5 9.5h2',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  steps: {
    d: 'M2.5 4h1M6 4h7.5M2.5 8h1M6 8h7.5M2.5 12h1M6 12h7.5',
    w: 1.6,
    tf: 'translate(0.0 0.0)',
  },
  sliders: {
    d: 'M2.5 4.5h4M9.5 4.5h4M2.5 11.5h7M12.5 11.5h1M9.5 4.5a1.5 1.5 0 1 1-3 0a1.5 1.5 0 1 1 3 0zM12.5 11.5a1.5 1.5 0 1 1-3 0a1.5 1.5 0 1 1 3 0z',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  bell: {
    d: 'M4 11V7a4 4 0 0 1 8 0v4l1.2 1.5H2.8zM6.5 13.8a1.6 1.6 0 0 0 3 0',
    w: 1.4,
    tf: 'translate(0.0 -0.92)',
  },
  plug: {
    d: 'M6 1.8v3M10 1.8v3M4.2 4.8h7.6v2.6a3.8 3.8 0 0 1-7.6 0zM8 11.2v3',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  shield: {
    d: 'M8 1.8l5 2v4c0 3.2-2.2 5.4-5 6.4-2.8-1-5-3.2-5-6.4v-4z',
    w: 1.4,
    tf: 'translate(0.0 -0.0)',
  },
  modules: {
    d: 'M3.9 2.5h1.7a1.4 1.4 0 0 1 1.4 1.4v1.7a1.4 1.4 0 0 1-1.4 1.4H3.9a1.4 1.4 0 0 1-1.4-1.4V3.9a1.4 1.4 0 0 1 1.4-1.4zM10.4 2.5h1.7a1.4 1.4 0 0 1 1.4 1.4v1.7a1.4 1.4 0 0 1-1.4 1.4h-1.7A1.4 1.4 0 0 1 9 5.6V3.9a1.4 1.4 0 0 1 1.4-1.4zM3.9 9h1.7A1.4 1.4 0 0 1 7 10.4v1.7a1.4 1.4 0 0 1-1.4 1.4H3.9a1.4 1.4 0 0 1-1.4-1.4v-1.7A1.4 1.4 0 0 1 3.9 9zM10.4 9h1.7a1.4 1.4 0 0 1 1.4 1.4v1.7a1.4 1.4 0 0 1-1.4 1.4h-1.7A1.4 1.4 0 0 1 9 12.1v-1.7A1.4 1.4 0 0 1 10.4 9z',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  keyboard: {
    d: 'M3.5 4h9a2 2 0 0 1 2 2v4.5a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM4.3 6.8h.01M6.8 6.8h.01M9.2 6.8h.01M11.7 6.8h.01M5 9.7h6',
    w: 1.4,
    tf: 'translate(0.0 -0.25)',
  },
  storage: {
    d: 'M3 4c0-1 2.2-1.8 5-1.8S13 3 13 4v8c0 1-2.2 1.8-5 1.8S3 13 3 12zM3 4c0 1 2.2 1.8 5 1.8S13 5 13 4M3 8c0 1 2.2 1.8 5 1.8S13 9 13 8',
    w: 1.4,
    tf: 'translate(0.0 -0.0)',
  },
  grip: {
    d: 'M6 3.5h.01M10 3.5h.01M6 8h.01M10 8h.01M6 12.5h.01M10 12.5h.01',
    w: 2.4,
    tf: 'translate(-0.0 0.0)',
  },
  minus: {
    d: 'M3.5 8h9',
    w: 1.6,
    tf: 'translate(0.0 0.0)',
  },
  floating: {
    d: 'M2 6.5A1.5 1.5 0 0 1 3.5 5h6A1.5 1.5 0 0 1 11 6.5v5A1.5 1.5 0 0 1 9.5 13h-6A1.5 1.5 0 0 1 2 11.5zM5 5V4.5A1.5 1.5 0 0 1 6.5 3h6A1.5 1.5 0 0 1 14 4.5v5a1.5 1.5 0 0 1-1.5 1.5H11',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  terminal: {
    d: 'M4.5 2.5h7A2.5 2.5 0 0 1 14 5v6a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 2 11V5a2.5 2.5 0 0 1 2.5-2.5zM5 6.5L7 8l-2 1.5M8.5 10h2.5',
    w: 1.4,
    tf: 'translate(0.0 0.0)',
  },
  more: {
    d: MORE_DOTS,
    fill: true,
    tf: 'translate(0.0 0.0)',
  },
  moreVertical: {
    d: MORE_DOTS,
    fill: true,
    tf: 'rotate(90 8 8)',
  },
  stop: {
    d: 'M5 1.8h6A3.2 3.2 0 0 1 14.2 5v6A3.2 3.2 0 0 1 11 14.2H5A3.2 3.2 0 0 1 1.8 11V5A3.2 3.2 0 0 1 5 1.8z',
    fill: true,
    tf: 'translate(0.0 0.0)',
  },
} as const satisfies Record<string, IconDefinition>;

export type PathIconName = keyof typeof ICON_MAP;
export type SinkIconName = PathIconName | 'ring';

export const NOT_CENTERED_ICONS: ReadonlySet<PathIconName> = new Set([
  'chevD',
  'chevL',
  'chevR',
  'chevU',
  'outside',
  'plus',
  'spin',
  'steer',
  'x',
]);
