import { useEffect, useMemo, useRef, useState, type ImgHTMLAttributes } from 'react';
import { extOf } from '../lib/file-kinds';
import { svgPicture } from '../lib/svg-picture';

type FilePictureProps = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'onError'> & {
  /** The file's address (`api.getFsRawUrl`). */
  src: string;
  /** Its name says whether it is an SVG, which needs a way of its own (`svgPicture`). */
  fileName: string;
  onError?: () => void;
};

/** A picture file of a project. */
export function FilePicture({ src, fileName, onError, ...img }: FilePictureProps) {
  const svg = extOf(fileName) === 'svg';
  const [read, setRead] = useState<{ src: string; text: string } | null>(null);
  // Only what was read for this file: another one's picture never stands under its name.
  const text = svg && read?.src === src ? read.text : null;
  const picture = useMemo(() => (text === null ? null : svgPicture(text)), [text]);
  const failed = useRef(onError);
  failed.current = onError;
  useEffect(() => {
    if (!svg) return;
    let live = true;
    void fetch(src, { credentials: 'same-origin' })
      .then((answer) => (answer.ok ? answer.text() : Promise.reject(new Error('No picture'))))
      .then(
        (found) => {
          if (live) setRead({ src, text: found });
        },
        () => {
          if (live) failed.current?.();
        },
      );
    return () => {
      live = false;
    };
  }, [svg, src]);
  if (svg && !picture) return null;
  return <img {...img} src={picture ?? src} onError={onError} />;
}
