import { createContext, useContext, type CSSProperties } from 'react';
import { getPhoneTheme } from './phone-layout';

export type ThemeMode = 'dark' | 'light';

/** Light or dark, from Sink's state: the page's own mark is only set after a redraw, too late to read while drawing. */
export const ThemeModeContext = createContext<ThemeMode | null>(null);

export function useCurrentTheme(): ThemeMode {
  return useContext(ThemeModeContext) ?? getCurrentTheme();
}
export type CornerStyle = 'rounded' | 'soft' | 'square';
export type BuiltinHarnessId = 'pi' | 'codex' | 'claude-code';

export interface RGB {
  r: number;
  g: number;
  b: number;
}

export interface HarnessPalette {
  /** Resolved base harness color for the active theme */
  color: string;
  /** 16% harness color into surface-2, mixed by the page so that it follows a change of the theme */
  tint: string;
  /** 12% white into harness color */
  hover: string;
  /** 12% black into harness color */
  pressed: string;
  /** 26% harness color into surface-2, as tint */
  trackPhone: string;
  /** High-contrast foreground on harness fill */
  onHarness: string;
}

/** Default user-chosen harness colors (Dark theme values from tokens.json) */
export const DEFAULT_HARNESS_COLORS: Record<BuiltinHarnessId, string> = {
  pi: '#A391FF',
  codex: '#64A2FF',
  'claude-code': '#F2915F',
};

/** Exact Light-mode base colors from tokens.json for default harness hues */
const LIGHT_HARNESS_DEFAULTS: Record<string, string> = {
  '#A391FF': '#654BE7',
  '#64A2FF': '#1863D2',
  '#F2915F': '#AB4B18',
};

/** Short badge names for built-in harnesses */
export const DEFAULT_HARNESS_SHORT_NAMES: Record<BuiltinHarnessId, string> = {
  pi: 'Pi',
  codex: 'Cx',
  'claude-code': 'CC',
};

/** Curated swatch palette for Settings → Harnesses color picker */
export const HARNESS_SWATCHES: readonly string[] = [
  '#A391FF', // Pi violet
  '#64A2FF', // Codex blue
  '#F2915F', // Claude Code orange
  '#4BD08A', // Mint green
  '#F0B44C', // Amber gold
  '#FF7AA8', // Rose pink
  '#56D4E0', // Cyan
  '#C78CFF', // Orchid
];

/** surface-2 of the built-in light theme */
const LIGHT_SURFACE_2 = '#E7E7E7';

export function normalizeHex(hex: string, fallback = '#A391FF'): string {
  const raw = (hex || fallback).trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    return (
      '#' +
      raw
        .split('')
        .map((c) => c + c)
        .join('')
        .toUpperCase()
    );
  }
  if (/^[0-9a-fA-F]{6}$/.test(raw)) {
    return '#' + raw.toUpperCase();
  }
  return fallback.toUpperCase();
}

export function parseHex(hex: string): RGB {
  const norm = normalizeHex(hex).slice(1);
  return {
    r: parseInt(norm.slice(0, 2), 16),
    g: parseInt(norm.slice(2, 4), 16),
    b: parseInt(norm.slice(4, 6), 16),
  };
}

export function rgbToHex({ r, g, b }: RGB): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

/**
 * Linear RGB mix matching DESIGN.md & Sink*.dc.html:
 * mixColors(source, base, t) puts `t` (0..1) of `source` into `base`.
 */
export function mixColors(sourceHex: string, baseHex: string, t: number): string {
  const s = parseHex(sourceHex);
  const b = parseHex(baseHex);
  return rgbToHex({
    r: b.r + (s.r - b.r) * t,
    g: b.g + (s.g - b.g) * t,
    b: b.b + (s.b - b.b) * t,
  });
}

function srgbChannelToLinear(v: number): number {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** WCAG 2.1 relative luminance (0..1) */
export function relativeLuminance(hex: string): number {
  const { r, g, b } = parseHex(hex);
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

/** WCAG 2.1 contrast ratio (1..21) */
export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function rgbToHsl({ r, g, b }: RGB): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) {
    return { h: 0, s: 0, l };
  }
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  switch (max) {
    case rn:
      h = (gn - bn) / d + (gn < bn ? 6 : 0);
      break;
    case gn:
      h = (bn - rn) / d + 2;
      break;
    case bn:
      h = (rn - gn) / d + 4;
      break;
  }
  h /= 6;
  return { h, s, l };
}

function hslToRgb(h: number, s: number, l: number): RGB {
  if (s === 0) {
    const v = Math.round(l * 255);
    return { r: v, g: v, b: v };
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return {
    r: Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    g: Math.round(hue2rgb(p, q, h) * 255),
    b: Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  };
}

/**
 * In Light mode, darken a user-chosen hue until its contrast against
 * surface-2 (#E7E7E7) is at least 4.5:1 (per DESIGN.md).
 * Exact tokens.json defaults are preserved verbatim.
 */
export function darkenForLightMode(hex: string, minContrast = 4.5): string {
  const norm = normalizeHex(hex);
  const preset = LIGHT_HARNESS_DEFAULTS[norm];
  if (preset) return preset;

  const surface2 = LIGHT_SURFACE_2;
  if (contrastRatio(norm, surface2) >= minContrast) {
    return norm;
  }

  const { h, s, l } = rgbToHsl(parseHex(norm));
  let lo = 0;
  let hi = l;
  let best = rgbToHex(hslToRgb(h, s, 0));

  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    const candidate = rgbToHex(hslToRgb(h, s, mid));
    if (contrastRatio(candidate, surface2) >= minContrast) {
      best = candidate;
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return best;
}

/**
 * Compute full harness palette (`color`, `tint`, `hover`, `pressed`, `trackPhone`, `onHarness`)
 * matching DESIGN.md & tokens.json.
 */
export function computeHarnessPalette(hex: string, theme: ThemeMode = 'dark'): HarnessPalette {
  const norm = normalizeHex(hex);
  const base = theme === 'light' ? darkenForLightMode(norm) : norm;

  const tint = `color-mix(in srgb, ${base} 16%, var(--surface-2))`;
  const hover = mixColors('#FFFFFF', base, 0.12);
  const pressed = mixColors('#000000', base, 0.12);
  const trackPhone = `color-mix(in srgb, ${base} 26%, var(--surface-2))`;

  // Dark default is #0A0A0A, Light default is #FFFFFF; fall back to higher-contrast ink for extreme custom hues.
  const onHarness =
    theme === 'light'
      ? contrastRatio(base, '#FFFFFF') >= contrastRatio(base, '#0A0A0A')
        ? '#FFFFFF'
        : '#0A0A0A'
      : contrastRatio(base, '#0A0A0A') >= contrastRatio(base, '#FFFFFF')
        ? '#0A0A0A'
        : '#FFFFFF';

  return { color: base, tint, hover, pressed, trackPhone, onHarness };
}

/** Resolve a harness's configured hex color by id (falls back to Pi violet) */
export function getDefaultHarnessColor(harnessId?: string): string {
  if (!harnessId) return DEFAULT_HARNESS_COLORS.pi;
  const key = harnessId.toLowerCase() as BuiltinHarnessId;
  return DEFAULT_HARNESS_COLORS[key] ?? DEFAULT_HARNESS_COLORS.pi;
}

/** Generate CSS custom properties for a scoped harness container (e.g. Chat tile, Approval card) */
export function getHarnessCssVars(hex: string, theme: ThemeMode = 'dark'): CSSProperties {
  const p = computeHarnessPalette(hex, theme);
  return {
    '--harness': p.color,
    '--harness-tint': p.tint,
    '--harness-hover': p.hover,
    '--harness-pressed': p.pressed,
    '--harness-track-phone': p.trackPhone,
    '--on-harness': p.onHarness,
  } as CSSProperties;
}

/** Read the currently active theme from document.documentElement */
export function getCurrentTheme(): ThemeMode {
  if (typeof document === 'undefined') return 'dark';
  return (
    getPhoneTheme() ??
    (document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark')
  );
}

export function applyTheme(theme: ThemeMode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-theme', theme);
}

export function applyCorners(corners: CornerStyle): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-corners', corners);
}

export function applyReducedMotion(reduced: boolean): void {
  if (typeof document === 'undefined') return;
  if (reduced) {
    document.documentElement.setAttribute('data-reduced-motion', 'true');
  } else {
    document.documentElement.removeAttribute('data-reduced-motion');
  }
}

export function applyChatFontSize(px: number): void {
  if (typeof document === 'undefined') return;
  const clamped = Math.max(9, Math.min(32, Math.round(px)));
  document.documentElement.style.setProperty('--chat-font-size', `${clamped}px`);
}

export function applyHarnessVars(
  hex: string,
  theme: ThemeMode = getCurrentTheme(),
  target?: HTMLElement,
): HarnessPalette {
  const palette = computeHarnessPalette(hex, theme);
  const el = target ?? (typeof document !== 'undefined' ? document.documentElement : null);
  if (el) {
    el.style.setProperty('--harness', palette.color);
    el.style.setProperty('--harness-tint', palette.tint);
    el.style.setProperty('--harness-hover', palette.hover);
    el.style.setProperty('--harness-pressed', palette.pressed);
    el.style.setProperty('--harness-track-phone', palette.trackPhone);
    el.style.setProperty('--on-harness', palette.onHarness);
  }
  return palette;
}
