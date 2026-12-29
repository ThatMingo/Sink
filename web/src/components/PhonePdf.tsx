import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { loadPdfJs } from '../lib/pdf-thumb';

/** A PDF inside Sink, page under page, so Sink's own Back stays on screen. iOS's own PDF page has no button. */
export function PhonePdf({ url, onFail }: { url: string; onFail: () => void }) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [shape, setShape] = useState(1.414);
  const failed = useRef(onFail);
  failed.current = onFail;

  useEffect(() => {
    let current = true;
    let stop: (() => void) | null = null;
    void (async () => {
      try {
        const lib = await loadPdfJs();
        if (!current) return;
        const task = lib.getDocument({ url });
        stop = () => void task.destroy();
        const opened = await task.promise;
        const { width, height } = (await opened.getPage(1)).getViewport({ scale: 1 });
        if (!current) return;
        setShape(height / width);
        setDoc(opened);
      } catch {
        if (current) failed.current();
      }
    })();
    return () => {
      current = false;
      stop?.();
    };
  }, [url]);

  if (!doc) return <p role="status">Loading preview…</p>;
  return (
    <div className="sink-phone-pdf">
      {Array.from({ length: doc.numPages }, (_, i) => (
        <PdfPage key={i} doc={doc} number={i + 1} shape={shape} />
      ))}
    </div>
  );
}

/** Drawn only near the screen: iOS gives a page little memory for pictures, and a PDF can have hundreds of pages. */
function PdfPage({ doc, number, shape }: { doc: PDFDocumentProxy; number: number; shape: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ratio, setRatio] = useState(shape);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    let near = false;
    let drawing: RenderTask | null = null;
    const draw = async () => {
      const page = await doc.getPage(number);
      if (!near) return;
      const base = page.getViewport({ scale: 1 });
      setRatio(base.height / base.width);
      const scale = (el.clientWidth * Math.min(3, window.devicePixelRatio || 1)) / base.width;
      const viewport = page.getViewport({ scale });
      el.width = Math.ceil(viewport.width);
      el.height = Math.ceil(viewport.height);
      drawing = page.render({ canvas: el, viewport });
      await drawing.promise;
      el.dataset.drawn = 'true';
    };
    const clear = () => {
      drawing?.cancel();
      drawing = null;
      delete el.dataset.drawn;
      el.width = 0;
      el.height = 0;
    };
    const watcher = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting === near) return;
        near = entry.isIntersecting;
        clear();
        // A page left before it was drawn ends with an error of its own; a broken page stays white.
        if (near) void draw().catch(() => {});
      },
      { root: el.closest('.sink-phone-files-scroll'), rootMargin: '100% 0px' },
    );
    watcher.observe(el);
    return () => {
      near = false;
      watcher.disconnect();
      clear();
    };
  }, [doc, number]);

  return (
    <canvas
      ref={canvas}
      width={0}
      height={0}
      role="img"
      aria-label={`Page ${number} of ${doc.numPages}`}
      style={{ aspectRatio: `1 / ${ratio}` }}
    />
  );
}
