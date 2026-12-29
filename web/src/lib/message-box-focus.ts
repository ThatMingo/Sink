/**
 * Typing goes into the message box right after the owner picked a chat or New session (the owner's finding 8,
 * 2026-12-27). On a touch screen it would open the keyboard over the chat, so there the owner taps the box.
 */
const EVENT = 'sink:focus-composer';
/** The box may still be on its way: another chat's box, or a Chat that was hidden. */
const WAITS_MS = 1500;

let askedAt = -Infinity;

export function focusMessageBox(): void {
  if (window.matchMedia('(pointer: coarse)').matches) return;
  askedAt = performance.now();
  // After the click's own focus and a closing menu's.
  requestAnimationFrame(() => window.dispatchEvent(new Event(EVENT)));
}

/** Tells a message box when to take the keyboard, also when it was asked just before the box came. */
export function onFocusMessageBox(take: () => void): () => void {
  if (performance.now() - askedAt < WAITS_MS) take();
  window.addEventListener(EVENT, take);
  return () => window.removeEventListener(EVENT, take);
}
