/**
 * Themes (APP-BASICS.md "Themes", DESIGN.md "Color roles"). A theme sets every color role, and can set the
 * text font, the code font and the corner style. A theme never changes the harness colors, so the harness
 * roles are not part of a theme.
 */

export type ThemeKind = 'light' | 'dark';
export type ThemeCorners = 'rounded' | 'soft' | 'square';

/** Every color role a theme must set (DESIGN.md "Color roles", without the harness colors). */
export const THEME_COLOR_ROLES = [
  'surface-0',
  'surface-1',
  'surface-2',
  'surface-3',
  'surface-4',
  'surface-5',
  'text-1',
  'text-2',
  'text-3',
  'text-4',
  'accent',
  'accent-hover',
  'accent-pressed',
  'on-accent',
  'knob',
  'qr',
  'on-tint-fill',
  'on-tint-open',
  'on-tint-hover-row',
  'on-tint-hover-button',
  'on-tint-pressed',
  'on-tint-code',
  'secondary-hover-popup',
  'destructive',
  'destructive-hover',
  'destructive-pressed',
  'on-destructive',
  'warning',
  'on-warning',
  'failed',
  'connected',
  'git-added',
  'git-removed',
  'git-modified',
  'git-deleted',
  'code-plain',
  'code-keyword',
  'code-string',
  'code-name',
  'code-attribute',
  'code-line-number',
  'code-comment',
  'code-added-line',
  'code-removed-line',
  'outline-focus',
  'outline-dash',
  'overlay-dim',
  'slider-stop-on-fill',
] as const;

/** Roles that follow another role (DESIGN.md "= surface-4" and so on). A theme may set them; else they follow. */
export const THEME_FOLLOWING_ROLES: Record<string, string> = {
  track: 'surface-4',
  'line-on-1': 'surface-3',
  'line-on-2': 'surface-4',
  'line-marker': 'text-4',
};

export type ThemeColorRole = (typeof THEME_COLOR_ROLES)[number];

export interface SinkTheme {
  name: string;
  kind: ThemeKind;
  colors: Record<string, string>;
  textFont?: string;
  codeFont?: string;
  corners?: ThemeCorners;
}

/** The name of the built-in light theme and the built-in dark theme. */
export const BUILTIN_THEME_NAME = 'Default';

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const RGB =
  /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*(0|1|0?\.\d+|1\.0+)\s*)?\)$/;

/** A color value Sink can read: #rgb, #rgba, #rrggbb, #rrggbbaa, rgb(r,g,b) or rgba(r,g,b,a). */
export function parseColor(value: string): { r: number; g: number; b: number; a: number } | null {
  const v = value.trim();
  if (HEX.test(v)) {
    let h = v.slice(1);
    if (h.length <= 4) h = [...h].map((c) => c + c).join('');
    const n = (i: number) => Number.parseInt(h.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) / 255 : 1 };
  }
  const m = RGB.exec(v);
  if (m) {
    const [r, g, b] = [m[1], m[2], m[3]].map(Number);
    if (r > 255 || g > 255 || b > 255) return null;
    return { r, g, b, a: m[4] === undefined ? 1 : Number(m[4]) };
  }
  return null;
}

/** A font name Sink can put into CSS: letters, digits, spaces and a few marks, nothing that ends the value. */
const FONT_NAME = /^[\p{L}\p{N} ._'-]{1,64}$/u;

/** Reads a theme file. Refuses a file that misses a color role or holds a value Sink can't read, saying what. */
export function parseThemeFile(text: string): { theme: SinkTheme } | { error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { error: 'The file is not a theme file: it is not JSON.' };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    return { error: 'The file is not a theme file.' };
  const o = raw as Record<string, unknown>;
  const name = typeof o.name === 'string' ? o.name.trim() : '';
  if (!name) return { error: 'The theme has no name.' };
  if (name.length > 60) return { error: 'The theme’s name is longer than 60 characters.' };
  if (name.toLowerCase() === BUILTIN_THEME_NAME.toLowerCase()) {
    return {
      error: `A loaded theme can't be named ${BUILTIN_THEME_NAME}. Give it another name in the file.`,
    };
  }
  if (o.kind !== 'light' && o.kind !== 'dark')
    return {
      error: 'The theme doesn’t say whether it is light or dark ("kind": "light" or "dark").',
    };
  if (!o.colors || typeof o.colors !== 'object' || Array.isArray(o.colors))
    return { error: 'The theme has no colors.' };
  const src = o.colors as Record<string, unknown>;
  const missing = THEME_COLOR_ROLES.filter((role) => src[role] === undefined);
  if (missing.length)
    return {
      error: `The theme misses ${missing.length === 1 ? 'a color role' : `${missing.length} color roles`}: ${missing.join(', ')}.`,
    };
  const colors: Record<string, string> = {};
  for (const role of [...THEME_COLOR_ROLES, ...Object.keys(THEME_FOLLOWING_ROLES)]) {
    const v = src[role];
    if (v === undefined) continue;
    if (typeof v !== 'string' || !parseColor(v))
      return { error: `Sink can't read the value of ${role}: ${JSON.stringify(v)}.` };
    colors[role] = v.trim();
  }
  const theme: SinkTheme = { name, kind: o.kind, colors };
  for (const key of ['textFont', 'codeFont'] as const) {
    if (o[key] === undefined) continue;
    if (typeof o[key] !== 'string' || !FONT_NAME.test((o[key] as string).trim())) {
      return {
        error: `Sink can't read the ${key === 'textFont' ? 'text font' : 'code font'}: ${JSON.stringify(o[key])}.`,
      };
    }
    theme[key] = (o[key] as string).trim();
  }
  if (o.corners !== undefined) {
    if (o.corners !== 'rounded' && o.corners !== 'soft' && o.corners !== 'square') {
      return { error: 'The corner style must be "rounded", "soft" or "square".' };
    }
    theme.corners = o.corners;
  }
  return { theme };
}

function luminance(c: { r: number; g: number; b: number }): number {
  const ch = (x: number) => {
    const s = x / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
}

/** The contrast ratio of two colors (WCAG), 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const ca = parseColor(a);
  const cb = parseColor(b);
  if (!ca || !cb) return 21;
  const [hi, lo] = [luminance(ca), luminance(cb)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** text-1, text-2 and text-3 against surface-0 to surface-3 below 4.5:1 (APP-BASICS.md "Themes"). */
export function themeContrastProblems(theme: SinkTheme): string[] {
  const out: string[] = [];
  for (const text of ['text-1', 'text-2', 'text-3']) {
    for (const surface of ['surface-0', 'surface-1', 'surface-2', 'surface-3']) {
      const ratio = contrastRatio(theme.colors[text], theme.colors[surface]);
      if (ratio < 4.5) out.push(`${text} on ${surface}: ${ratio.toFixed(1)}:1`);
    }
  }
  return out;
}
