import { useEffect, useRef, useState, type ImgHTMLAttributes } from 'react';
import { extOf } from '../lib/file-kinds';
import { useSvgPicture } from '../lib/svg-picture';

type FilePictureProps = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'onError'> & {
  /** The file's address (`api.getFsRawUrl`). */
  src: string;
  /** Its name says whether it is an SVG, which needs a way of its own (`useSvgPicture`). */
  fileName: string;
  onError?: () => void;
};

/** A picture file of a project. */
export function FilePicture({ src, fileName, onError, ...img }: FilePictureProps) {
  const svg = extOf(fileName) === 'svg';
  const [text, setText] = useState<string | null>(null);
  const picture = useSvgPicture(text);
  const failed = useRef(onError);
  failed.current = onError;
  useEffect(() => {
    if (!svg) return;
    let live = true;
    void fetch(src, { credentials: 'same-origin' })
      .then((answer) => (answer.ok ? answer.text() : Promise.reject(new Error('No picture'))))
      .then(
        (found) => {
          if (live) setText(found);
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
