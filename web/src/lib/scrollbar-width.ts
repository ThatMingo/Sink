/**
 * Puts the room a scrollbar takes on the page as `--sink-scrollbar-width`, for soft-edges.css. It is 0 where scrollbars
 * lie over the text (trackpad Macs). A small hidden box is measured, and measured again when the computer's setting or
 * the browser's zoom changes it.
 */
export function followScrollbarWidth(): void {
  if (typeof ResizeObserver === 'undefined') return;
  const box = document.createElement('div');
  box.setAttribute('aria-hidden', 'true');
  box.style.cssText =
    'position:fixed;top:0;left:0;width:50px;height:50px;overflow-y:scroll;visibility:hidden;pointer-events:none';
  const inside = document.createElement('div');
  inside.style.height = '1px';
  box.append(inside);
  document.body.append(box);
  const measure = () =>
    document.documentElement.style.setProperty(
      '--sink-scrollbar-width',
      `${box.offsetWidth - box.clientWidth}px`,
    );
  measure();
  new ResizeObserver(measure).observe(inside);
}
