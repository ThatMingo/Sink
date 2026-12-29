import { api } from '../state/api';
import { isSinkMachineAddress } from './preview-utils';

/**
 * Opens a web link in a new browser tab. A link to Sink's own machine ("localhost", such as a dev server a Run
 * command started) means the server Sink runs on, not the browser's computer, so it opens through Sink's Preview
 * port, behind Sink's login (PREVIEW.md "Web pages", TERMINAL.md "Output").
 */
export function openWebLink(url: string): void {
  if (!isSinkMachineAddress(url)) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  // The tab opens at once, while the click still counts, and gets its address when Sink answers.
  const tab = window.open('about:blank', '_blank');
  if (!tab) return;
  tab.opener = null;
  api.openPreview(url).then(
    (r) => {
      tab.location.href = r.url;
    },
    (err: unknown) => {
      tab.document.body.textContent = err instanceof Error ? err.message : String(err);
    },
  );
}

/** Links to Sink's own machine anywhere in Sink's page (Chat, Run and Test output) open through Sink. */
export function installWebLinkHandler(): void {
  document.addEventListener(
    'click',
    (event) => {
      if (event.defaultPrevented || event.button !== 0) return;
      const link = (event.target as Element | null)?.closest?.('a[href]');
      if (!(link instanceof HTMLAnchorElement)) return;
      // Sink's own pages and files (a PDF, a download) are no dev server, also when Sink itself is at localhost.
      if (link.origin === window.location.origin) return;
      if (!isSinkMachineAddress(link.href)) return;
      event.preventDefault();
      openWebLink(link.href);
    },
    true,
  );
}
