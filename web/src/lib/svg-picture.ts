import { useEffect, useState } from 'react';

/**
 * An address an <img> can show an SVG's text from. Sink's server never sends an SVG as a picture, because one opened as
 * a page of its own could run scripts; inside an <img> no script of it runs. Null without text.
 */
export function useSvgPicture(text: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (text === null || text === undefined) return;
    const made = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
    setUrl(made);
    return () => {
      URL.revokeObjectURL(made);
      setUrl(null);
    };
  }, [text]);
  return url;
}
