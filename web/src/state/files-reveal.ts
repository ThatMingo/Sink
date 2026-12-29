/**
 * "Reveal" for a project (PROJECTS-SESSIONS.md "Reveal in Finder"; SINK-WEB.md §10: the Files Panel is Sink's Finder):
 * asks the Files Panel to open the folder that holds a path and select it. The ask waits here until the Files Panel
 * is on screen to take it, so it works whether or not the Panel was already shown.
 */
let pending: string | null = null;
const listeners = new Set<() => void>();

export function revealInFiles(absPath: string): void {
  pending = absPath;
  for (const listener of listeners) listener();
}

/** The path waiting to be revealed, if any; taking it clears it. */
export function takeFilesReveal(): string | null {
  const next = pending;
  pending = null;
  return next;
}

export function subscribeFilesReveal(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
