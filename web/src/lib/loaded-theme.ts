import { THEME_COLOR_ROLES, THEME_FOLLOWING_ROLES, type SinkTheme } from '@sink/shared';
import { titleStripFilled } from './title-strip';

/**
 * Puts a loaded theme on the page (APP-BASICS.md "Themes"): its value for every color role, and its fonts
 * where it sets them. With no loaded theme, the built-in Default theme from tokens.css shows.
 */

const ROLES = [...THEME_COLOR_ROLES, ...Object.keys(THEME_FOLLOWING_ROLES)];
export const SINK_TEXT_FONT = 'Inter, system-ui, sans-serif';
const SINK_CODE_FONT = '"JetBrains Mono", ui-monospace, monospace';

let applied = false;

export function applyLoadedTheme(
  theme: SinkTheme | null,
  el: HTMLElement = document.documentElement,
): void {
  if (!theme) {
    if (applied) {
      for (const role of ROLES) el.style.removeProperty(`--${role}`);
      el.style.removeProperty('--font-sans');
      el.style.removeProperty('--font-mono');
      el.removeAttribute('data-sink-theme');
      applied = false;
    }
    return;
  }
  for (const role of THEME_COLOR_ROLES) el.style.setProperty(`--${role}`, theme.colors[role]);
  for (const [role, follows] of Object.entries(THEME_FOLLOWING_ROLES)) {
    el.style.setProperty(`--${role}`, theme.colors[role] ?? theme.colors[follows]);
  }
  const textOk = theme.textFont && fontInstalled(theme.textFont);
  const codeOk = theme.codeFont && fontInstalled(theme.codeFont);
  if (textOk) el.style.setProperty('--font-sans', `"${theme.textFont}", ${SINK_TEXT_FONT}`);
  else el.style.removeProperty('--font-sans');
  if (codeOk) el.style.setProperty('--font-mono', `"${theme.codeFont}", ${SINK_CODE_FONT}`);
  else el.style.removeProperty('--font-mono');
  el.setAttribute('data-sink-theme', theme.name);
  applied = true;
}

/**
 * Colors the strip at the top of Sink's own window on a computer (an installed app) like the page's background.
 * Call it once the theme is on the page. The tag stands after the phone's own two in index.html, which win there.
 * Where Sink fills that strip itself, the browser still paints it behind the window's buttons and behind its own menu.
 * There it follows the dimming under a dialog too, or two bright boxes would stay in the window's corners.
 */
export function applyWindowColor(): void {
  const tag = document.querySelector<HTMLMetaElement>('meta[data-sink-window-color]');
  const color = getComputedStyle(document.documentElement).getPropertyValue('--surface-0').trim();
  if (tag && color) tag.content = titleStripFilled() ? dimmed(color) : color;
}

/** The dimmed backgrounds that are open, the first one lowest. */
const dims = new Set<HTMLElement>();

/** The `ref` of a dialog's dimmed background (`.sink-overlay`). */
export function dimsWindow(backdrop: HTMLElement | null): (() => void) | undefined {
  if (!backdrop) return undefined;
  dims.add(backdrop);
  applyWindowColor();
  return () => {
    dims.delete(backdrop);
    applyWindowColor();
  };
}

function dimmed(color: string): string {
  if (!dims.size) return color;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d');
  if (!ctx) return color;
  for (const layer of [color, ...[...dims].map((el) => getComputedStyle(el).backgroundColor)]) {
    ctx.fillStyle = layer;
    ctx.fillRect(0, 0, 1, 1);
  }
  const [red, green, blue] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${red}, ${green}, ${blue})`;
}

const fontCache = new Map<string, boolean>();

/**
 * Whether a font is on this computer: text drawn in it differs from text drawn in the fallback fonts.
 * (document.fonts.check says yes for any font that has nothing to download, so it can't tell.)
 */
export function fontInstalled(name: string): boolean {
  const cached = fontCache.get(name);
  if (cached !== undefined) return cached;
  let found = false;
  try {
    const ctx = document.createElement('canvas').getContext('2d');
    if (ctx) {
      const sample = 'mmmmmmmmmmlliWWW@#0123456789';
      found = ['monospace', 'serif', 'sans-serif'].some((fallback) => {
        ctx.font = `72px ${fallback}`;
        const base = ctx.measureText(sample).width;
        ctx.font = `72px "${name}", ${fallback}`;
        return ctx.measureText(sample).width !== base;
      });
    }
  } catch {
    found = false;
  }
  fontCache.set(name, found);
  return found;
}

/** The fonts a theme names that aren't on this computer, for Settings → Appearance to say so. */
export function missingThemeFonts(theme: SinkTheme): string[] {
  return [theme.textFont, theme.codeFont].filter(
    (f): f is string => Boolean(f) && !fontInstalled(f as string),
  );
}
