import { startTransition, useEffect, useState } from 'react';

/** This many of the newest turns fill any screen. */
const NEWEST = 8;

/**
 * Opening a long chat at its end: the newest turns are drawn first, so the chat is there at once, and the older ones
 * above them right after, in small pieces that leave the page usable. Returns the index of the first turn to draw:
 * 0 once all are drawn. Everything is drawn at once when `all` says so (the chat opens somewhere else than its end,
 * Find looks through it).
 */
export function useNewestFirst(
  sessionId: string | undefined,
  turnCount: number,
  all: (sessionId: string) => boolean,
): number {
  const [drawn, setDrawn] = useState<string | undefined>(undefined);
  const loaded = turnCount > 0;
  useEffect(() => {
    if (loaded) startTransition(() => setDrawn(sessionId));
  }, [sessionId, loaded]);
  if (!sessionId || drawn === sessionId || turnCount <= NEWEST || all(sessionId)) return 0;
  return turnCount - NEWEST;
}
