import { useLayoutEffect, type DependencyList, type RefObject } from 'react';

// A long chat: turns out of view are left out by the browser (`content-visibility`, global.css), so that a new word
// or a scroll costs the same in a chat of 3 turns and one of 300. A turn left out keeps its place by the height the
// browser remembers of it. A turn it never drew has none, and a guess would make the chat jump while someone scrolls
// up. So a turn rests only once it was drawn in full at the width it has now.

/** Longer than between two steps of a drag, so all turns aren't drawn at each of them. */
const QUIET_MS = 300;

/**
 * Marks the turns in `transcriptRef` that may rest. `boxDeps` say when the transcript is a new one; `looks` is what can
 * change a turn's height without the turn itself changing (settings, the Steps Panel).
 */
export function useRestingTurns(
  transcriptRef: RefObject<HTMLElement | null>,
  boxDeps: DependencyList,
  looks: DependencyList,
): void {
  useLayoutEffect(() => {
    const transcript = transcriptRef.current;
    if (!transcript) return;
    const boxes = () => transcript.querySelectorAll<HTMLElement>(':scope > [data-turn-box]');
    let width = transcript.clientWidth;
    let quiet = 0;
    // The browser remembers a height in the same step as it reports it here.
    const drawn = new ResizeObserver((entries) => {
      if (quiet) return;
      for (const { target } of entries)
        if (target.isConnected) (target as HTMLElement).dataset.rests = '';
    });
    const watch = () => {
      drawn.disconnect();
      for (const box of boxes()) drawn.observe(box);
    };
    const wake = () => {
      for (const box of boxes()) delete box.dataset.rests;
      window.clearTimeout(quiet);
      quiet = window.setTimeout(() => {
        quiet = 0;
        watch();
      }, QUIET_MS);
    };
    wake();
    const resized = new ResizeObserver(() => {
      if (transcript.clientWidth === width) return;
      width = transcript.clientWidth;
      wake();
    });
    resized.observe(transcript);
    // Turns that come in later: the older ones of a long chat, and new ones.
    const added = new MutationObserver((changes) => {
      if (quiet) return;
      for (const { addedNodes } of changes)
        for (const node of addedNodes)
          if (node instanceof HTMLElement && node.dataset.turnBox !== undefined)
            drawn.observe(node);
    });
    added.observe(transcript, { childList: true });
    return () => {
      window.clearTimeout(quiet);
      drawn.disconnect();
      resized.disconnect();
      added.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the caller says what makes the turns look different
  }, [...boxDeps, ...looks]);
}
