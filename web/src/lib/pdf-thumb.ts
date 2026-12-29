// ============================================================================
// pdfjs-dist, and PDF thumbnails for the Files Panel: the first page, drawn small with
// pdfjs-dist (loaded only when a PDF thumbnail is on screen).
// ============================================================================

type PdfJs = typeof import('pdfjs-dist');

let pdfjs: Promise<PdfJs> | null = null;
export function loadPdfJs(): Promise<PdfJs> {
  pdfjs ??= import('pdfjs-dist').then((m) => {
    m.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url,
    ).toString();
    return m;
  });
  return pdfjs;
}

/** Recently drawn thumbnails, by address and size. */
const cache = new Map<string, Promise<string | null>>();
const CACHE_MAX = 300;

/** At most two PDFs are opened at a time, so a folder of PDFs doesn't stall the page. */
let running = 0;
const waiting: Array<() => void> = [];
async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= 2) await new Promise<void>((resolve) => waiting.push(resolve));
  running += 1;
  try {
    return await work();
  } finally {
    running -= 1;
    waiting.shift()?.();
  }
}

/** A data URL of the first page, at most `size` px on its longer side; null when it can't be drawn. */
export function pdfThumbnail(url: string, size: number): Promise<string | null> {
  const key = `${size}:${url}`;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const made = slot(async () => {
    const lib = await loadPdfJs();
    const task = lib.getDocument({ url, disableAutoFetch: true, disableStream: false });
    try {
      const doc = await task.promise;
      const page = await doc.getPage(1);
      const base = page.getViewport({ scale: 1 });
      const scale = (size * (window.devicePixelRatio || 1)) / Math.max(base.width, base.height);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, viewport }).promise;
      return canvas.toDataURL('image/png');
    } catch {
      return null;
    } finally {
      void task.destroy();
    }
  });
  cache.set(key, made);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
  return made;
}
