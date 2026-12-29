import type { ThemeMode } from './theme';

/** The device's own light or dark appearance, for Appearance = System (APP-BASICS.md "Appearance"). */
const query = (): MediaQueryList | null =>
  typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;

export function getSystemTheme(): ThemeMode {
  const mq = query();
  return !mq || mq.matches ? 'dark' : 'light';
}

/** Changes at once when the device's appearance changes. */
export function subscribeToSystemTheme(onChange: () => void): () => void {
  const mq = query();
  if (!mq) return () => {};
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
}
