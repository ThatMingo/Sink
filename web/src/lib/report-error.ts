// One way for the screen to say that something failed (audit 2026-12-07, finding 19): an error toast with what
// was being done and why it failed, instead of silence. Works outside React too (stores, layout saving): the
// screen's store registers where the toasts go. Keep silence only where a comment says why.

import { AGENTS_BOX_AWAY } from '@sink/shared';
import { apiErrorCode } from '../state/api';

export interface ErrorToast {
  tone: 'error';
  title: string;
  body?: string;
}

type Reporter = (toast: ErrorToast) => void;

let reporter: Reporter | null = null;
/** The same title again within this time is not shown twice (a list that fails on every scroll, say). */
const REPEAT_MS = 5000;
const lastShown = new Map<string, number>();

/** The store's toast function. Returns a function that takes it off again. */
export function setErrorReporter(fn: Reporter): () => void {
  reporter = fn;
  return () => {
    if (reporter === fn) reporter = null;
  };
}

/** The readable part of an error: its message, or nothing when there is none. */
export function errorText(err: unknown): string | undefined {
  if (err instanceof Error) return err.message || undefined;
  if (typeof err === 'string') return err || undefined;
  return undefined;
}

export function reportError(title: string, err?: unknown, now = Date.now()): void {
  console.error(`[sink] ${title}`, err);
  const last = lastShown.get(title);
  if (last !== undefined && now - last < REPEAT_MS) return;
  lastShown.set(title, now);
  const body = errorText(err);
  reporter?.({ tone: 'error', title, ...(body ? { body } : {}) });
}

/**
 * For what a Panel loads by itself. While the agents' box is away nothing is said here: the notification about the box
 * says it already, and the Panel loads again once the box is back (`connectedAgain`).
 */
export function reportLoadError(title: string, err: unknown): void {
  if (apiErrorCode(err) === AGENTS_BOX_AWAY) return;
  reportError(title, err);
}

/** For `.catch(reportTo('Could not …'))`. */
export function reportTo(title: string): (err: unknown) => void {
  return (err) => reportError(title, err);
}
