import { useSyncExternalStore } from 'react';

/**
 * APP-BASICS.md "Accessibility": Sink follows Reduce motion, Reduce transparency and Increase contrast. In the browser
 * these come from the computer's own settings through CSS media queries.
 */
export const REDUCED_TRANSPARENCY_QUERY = '(prefers-reduced-transparency: reduce)';
export const MORE_CONTRAST_QUERY = '(prefers-contrast: more)';

function media(query: string): MediaQueryList | null {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(query)
    : null;
}

export function mediaMatches(query: string): boolean {
  return media(query)?.matches ?? false;
}

export function subscribeMedia(query: string, listener: () => void): () => void {
  const mq = media(query);
  if (!mq) return () => {};
  mq.addEventListener?.('change', listener);
  return () => mq.removeEventListener?.('change', listener);
}

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (listener) => subscribeMedia(query, listener),
    () => mediaMatches(query),
    () => false,
  );
}

/** Puts the computer's Reduce transparency and Increase contrast on the page, for tokens.css. */
export function applyMediaPrefs(): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (mediaMatches(REDUCED_TRANSPARENCY_QUERY))
    root.setAttribute('data-reduced-transparency', 'true');
  else root.removeAttribute('data-reduced-transparency');
  if (mediaMatches(MORE_CONTRAST_QUERY)) root.setAttribute('data-contrast', 'more');
  else root.removeAttribute('data-contrast');
}
