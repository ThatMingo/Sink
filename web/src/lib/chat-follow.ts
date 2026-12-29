import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DependencyList,
  type MutableRefObject,
  type RefObject,
} from 'react';

// Following the end: the Chat, a subagent's page, the Steps Panel and the output of Run and Test keep their newest
// line in view. They stop the moment the person goes up themselves, and start again only at the very bottom or with
// Jump to latest.
//
// How far the end is says nothing about who moved (owner's bug, 2026-12-27): a reply grows between Sink's own scroll
// and the browser's word about it. Safari tells it a moment later, so Sink used to take its own scroll for the
// person's, and the chat stopped following by itself. A lower place alone doesn't say it either: content that gets
// shorter and longer again before the next picture pushes the view up, in a box that is as high as before. So only a
// move of the person counts: up by wheel, finger or key, with the pointer held (the scrollbar, selecting text), or
// while nothing in the box changed at all (the browser's own Find, a screen reader).

/** At the very bottom: following starts again here. */
export const AT_END = 2;

/** Buttons that unfold something where it stands. */
const UNFOLDS = '[aria-expanded], summary';

const distanceToEnd = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight;

/** Whether a move up at `target` moves the box: not in a field, nor in a smaller scrolling box that still has room. */
function movesTheBox(target: EventTarget | null, box: HTMLElement): boolean {
  if (box.scrollTop <= 0) return false;
  let el = target instanceof Element ? target : null;
  for (; el && el !== box; el = el.parentElement) {
    if (el.matches('textarea, input, select, [contenteditable="true"]')) return false;
    if (el.scrollTop > 0 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return false;
  }
  return true;
}

export interface FollowEnd {
  /** Following the newest output. */
  followingRef: MutableRefObject<boolean>;
  /** Left the end, with something below to go back to: **Jump to latest** shows. */
  away: boolean;
  /** For every scroll event of the box. Gives back whether it follows. */
  onScroll: () => boolean;
  /** Sink itself put the view somewhere (the place from last time): it follows when that is the end. */
  settle: () => void;
  /** Sink itself takes the person to something in the box (Find, a step): it stops following unless that is the end. */
  leaveFor: (target: Element) => void;
  /** To the end, and follow from there. */
  toEnd: (behavior?: ScrollBehavior) => void;
}

/**
 * Keeps the end of `scrollRef` in view while its content (`contentRef`) or the box itself changes size, whatever the
 * reason. `deps` say when the box is a new one.
 */
export function useFollowEnd(
  scrollRef: RefObject<HTMLElement | null>,
  contentRef: RefObject<HTMLElement | null>,
  deps: DependencyList,
  { follow = true, room = 80 }: { follow?: boolean; room?: number } = {},
): FollowEnd {
  const followingRef = useRef(follow);
  const pointerHeldRef = useRef(false);
  // The box at the last look, and whether anything in it changed after that.
  const lastRef = useRef({ top: 0, height: 0, view: 0 });
  const changedRef = useRef(false);
  const [away, setAway] = useState(false);

  const note = useCallback(
    (el: HTMLElement) => {
      lastRef.current = { top: el.scrollTop, height: el.scrollHeight, view: el.clientHeight };
      changedRef.current = false;
      setAway(!followingRef.current && el.scrollHeight > el.clientHeight + room);
    },
    [room],
  );

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return followingRef.current;
    const last = lastRef.current;
    const up = el.scrollTop < last.top;
    const still =
      !changedRef.current && el.scrollHeight === last.height && el.clientHeight === last.view;
    if (distanceToEnd(el) <= AT_END) {
      // Got there: the person came down, or the content got shorter. The first small step up, and Safari's bounce at
      // the end, change nothing.
      const shorter = el.scrollHeight - el.clientHeight < last.height - last.view;
      if (!up || shorter) followingRef.current = true;
    } else if (el.scrollTop < last.top - 1 && (still || pointerHeldRef.current)) {
      followingRef.current = false;
    } else if (up && followingRef.current) {
      // Pushed up by what changed, not by the person: back to the end.
      el.scrollTop = el.scrollHeight;
    }
    note(el);
    return followingRef.current;
  }, [scrollRef, note]);

  const settle = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    followingRef.current = distanceToEnd(el) <= AT_END;
    note(el);
  }, [scrollRef, note]);

  const leaveFor = useCallback(
    (target: Element) => {
      const el = scrollRef.current;
      if (!el) return;
      const box = el.getBoundingClientRect();
      const row = target.getBoundingClientRect();
      // Where the box goes to put the target in its middle.
      const top = el.scrollTop + row.top + row.height / 2 - (box.top + box.height / 2);
      if (top < el.scrollHeight - el.clientHeight - AT_END) followingRef.current = false;
      note(el);
    },
    [scrollRef, note],
  );

  const toEnd = useCallback(
    (behavior: ScrollBehavior = 'auto') => {
      followingRef.current = true;
      setAway(false);
      const el = scrollRef.current;
      if (!el) return;
      if (behavior === 'smooth') el.scrollTo({ top: el.scrollHeight, behavior });
      else el.scrollTop = el.scrollHeight;
      note(el);
    },
    [scrollRef, note],
  );

  useLayoutEffect(() => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el || !content) return;
    // The person just unfolded something: the view stays where it is, and whoever isn't at the end afterwards has
    // stopped following. Otherwise the end would pull away what they opened to read.
    let heightAtPress: number | null = null;
    const stayAtPressed = () => {
      const before = heightAtPress;
      heightAtPress = null;
      if (before !== null && el.scrollHeight !== before) settle();
    };
    const keepUp = () => {
      stayAtPressed();
      if (followingRef.current) el.scrollTop = el.scrollHeight;
      note(el);
    };
    const onClick = (e: MouseEvent) => {
      if (!followingRef.current || !(e.target instanceof Element && e.target.closest(UNFOLDS)))
        return;
      heightAtPress = el.scrollHeight;
      setTimeout(stayAtPressed);
    };
    keepUp();
    // Content that got shorter and longer again leaves the size as it was, but the view higher. Looked at with the
    // next picture, so a change explains a move up for that one picture only.
    let picture = 0;
    const changes = new MutationObserver(() => {
      changedRef.current = true;
      picture ||= requestAnimationFrame(() => {
        picture = 0;
        if (el.scrollTop < lastRef.current.top) keepUp();
        else note(el);
      });
    });
    changes.observe(content, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    const observer = new ResizeObserver(keepUp);
    observer.observe(content);
    observer.observe(el);
    el.addEventListener('click', onClick, { capture: true });
    return () => {
      cancelAnimationFrame(picture);
      changes.disconnect();
      observer.disconnect();
      el.removeEventListener('click', onClick, { capture: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the caller's deps say when the box is a new one
  }, deps);

  // The person's own move up stops following at once, before the next output can pull the view back down.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const leave = (e: Event) => {
      if (!followingRef.current || !movesTheBox(e.target, el)) return;
      followingRef.current = false;
      note(el);
    };
    let touchY: number | null = null;
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY < 0 && Math.abs(e.deltaY) > Math.abs(e.deltaX) && !e.ctrlKey) leave(e);
    };
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === 'ArrowUp' ||
        e.key === 'PageUp' ||
        e.key === 'Home' ||
        (e.key === ' ' && e.shiftKey)
      )
        leave(e);
    };
    const onTouchStart = (e: TouchEvent) => {
      touchY = e.touches[0]?.clientY ?? null;
    };
    // A finger moving down the screen scrolls the box up.
    const onTouchMove = (e: TouchEvent) => {
      const y = e.touches[0]?.clientY;
      if (touchY !== null && y !== undefined && y > touchY + 4) leave(e);
    };
    const onPointerDown = () => {
      pointerHeldRef.current = true;
      note(el);
    };
    const onPointerUp = () => {
      pointerHeldRef.current = false;
    };
    el.addEventListener('wheel', onWheel, { passive: true });
    el.addEventListener('keydown', onKey);
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: true });
    el.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('keydown', onKey);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the caller's deps say when the box is a new one
  }, deps);

  return useMemo(
    () => ({ followingRef, away, onScroll, settle, leaveFor, toEnd }),
    [away, onScroll, settle, leaveFor, toEnd],
  );
}
