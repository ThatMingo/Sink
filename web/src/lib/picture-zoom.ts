import { useEffect, type RefObject } from 'react';

export interface Zoom {
  scale: number;
  /** How far the picture's middle is from the middle of its room. */
  x: number;
  y: number;
}
export interface Point {
  x: number;
  y: number;
}
interface Size {
  width: number;
  height: number;
}

export const NO_ZOOM: Zoom = { scale: 1, x: 0, y: 0 };
const MOST = 6;

const clamp = (value: number, most: number) => Math.min(most, Math.max(-most, value));

/** Keeps the picture over its room: no empty space beside it while it is the larger one. */
export function keepInside({ scale, x, y }: Zoom, picture: Size, room: Size): Zoom {
  if (scale <= 1) return NO_ZOOM;
  return {
    scale,
    x: clamp(x, Math.max(0, (picture.width * scale - room.width) / 2)),
    y: clamp(y, Math.max(0, (picture.height * scale - room.height) / 2)),
  };
}

/** Two fingers moved: what lay between them stays between them. Points are measured from the middle of the room. */
export function pinched(
  from: Zoom,
  fingers: { middle: Point; apart: number },
  now: { middle: Point; apart: number },
): Zoom {
  const scale = Math.min(MOST, Math.max(0.8, (from.scale * now.apart) / (fingers.apart || 1)));
  const grown = scale / from.scale;
  return {
    scale,
    x: now.middle.x - (fingers.middle.x - from.x) * grown,
    y: now.middle.y - (fingers.middle.y - from.y) * grown,
  };
}

/**
 * Zoom with two fingers for the picture that `picture` gives, inside `room`; one finger moves it while it is large.
 * With one finger on a picture that isn't zoomed, the browser scrolls to the next one as always.
 */
export function usePictureZoom(
  room: RefObject<HTMLElement | null>,
  picture: () => HTMLElement | null | undefined,
  /** Another one is another picture: it starts without zoom. */
  key: unknown,
  onZoomed: (zoomed: boolean) => void,
): void {
  useEffect(() => {
    const el = room.current;
    if (!el) return;
    // An SVG is there only once its text is, so it is looked up at each touch.
    let img: HTMLElement | null | undefined;
    let zoom = NO_ZOOM;
    let start: { zoom: Zoom; middle: Point; apart: number; fingers: number } | null = null;

    const read = (touches: TouchList) => {
      const box = el.getBoundingClientRect();
      const at = [...touches].slice(0, 2).map((t) => ({
        x: t.clientX - box.left - box.width / 2,
        y: t.clientY - box.top - box.height / 2,
      }));
      const [a, b = a] = at as [Point, Point?];
      return {
        fingers: at.length,
        middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        apart: Math.hypot(a.x - b.x, a.y - b.y),
      };
    };
    const show = (next: Zoom) => {
      zoom = next;
      if (!img) return;
      img.style.transform =
        next === NO_ZOOM ? '' : `translate(${next.x}px, ${next.y}px) scale(${next.scale})`;
    };
    const settle = () => {
      if (!img) return;
      show(
        keepInside(
          zoom,
          { width: img.offsetWidth, height: img.offsetHeight },
          { width: el.clientWidth, height: el.clientHeight },
        ),
      );
      onZoomed(zoom.scale > 1);
    };
    const begin = (e: TouchEvent) => {
      img = picture();
      if (!img) return;
      start = e.touches.length ? { zoom, ...read(e.touches) } : null;
      if (e.touches.length > 1 && e.cancelable) e.preventDefault();
    };
    const move = (e: TouchEvent) => {
      if (!start || (start.fingers < 2 && zoom.scale <= 1) || !e.cancelable) return;
      e.preventDefault();
      const now = read(e.touches);
      if (now.fingers !== start.fingers) return;
      show(
        now.fingers > 1
          ? pinched(start.zoom, start, now)
          : {
              scale: start.zoom.scale,
              x: start.zoom.x + now.middle.x - start.middle.x,
              y: start.zoom.y + now.middle.y - start.middle.y,
            },
      );
    };
    const end = (e: TouchEvent) => {
      settle();
      // The finger that is still down goes on from here.
      start = e.touches.length ? { zoom, ...read(e.touches) } : null;
    };
    const options = { passive: false };
    el.addEventListener('touchstart', begin, options);
    el.addEventListener('touchmove', move, options);
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return () => {
      el.removeEventListener('touchstart', begin);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
      show(NO_ZOOM);
      onZoomed(false);
    };
    // `picture` and `onZoomed` say the same in every drawing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, key]);
}
