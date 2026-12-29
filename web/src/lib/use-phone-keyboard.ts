import { useEffect, useRef } from 'react';

// Remove this fallback once Safari 27.3+ handles interactive-widget=resizes-content
// reliably. Older browsers can pan the visible area without resizing the page layout.
export function usePhoneKeyboard() {
  const pageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const page = pageRef.current;
    const viewport = window.visualViewport;
    if (!page || !viewport) return;

    const clear = () => {
      delete page.dataset.keyboardOpen;
      page.style.removeProperty('--phone-keyboard-height');
      page.style.removeProperty('--phone-keyboard-top');
    };

    let frame = 0;
    const sync = () => {
      const field = document.activeElement;
      const editing = page.contains(field) && field?.matches('textarea, input:not([type="file"])');
      if (!editing && !page.hasAttribute('data-keyboard-open')) return;

      // A browser that resizes its layout already keeps the page inside the visible area.
      const top = Math.max(0, viewport.offsetTop);
      const layoutHeight = document.documentElement.clientHeight;
      if (viewport.scale !== 1 || (top < 1 && viewport.height >= layoutHeight - 1)) {
        clear();
        return;
      }

      page.dataset.keyboardOpen = 'true';
      page.style.setProperty('--phone-keyboard-height', `${viewport.height}px`);
      page.style.setProperty('--phone-keyboard-top', `${top}px`);
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(sync);
    };

    viewport.addEventListener('resize', schedule);
    viewport.addEventListener('scroll', schedule);
    page.addEventListener('focusin', schedule);
    page.addEventListener('focusout', schedule);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener('resize', schedule);
      viewport.removeEventListener('scroll', schedule);
      page.removeEventListener('focusin', schedule);
      page.removeEventListener('focusout', schedule);
      clear();
    };
  }, []);

  return pageRef;
}
