import { useCallback, useEffect, useRef, useState } from 'react';
import { ChatPicture } from './ChatPicture';
import { usePicturePreview } from './ImagePreview';
import { SinkIconButton } from './primitives';

export interface RowPicture<Key> {
  key: Key;
  url: string;
  name: string;
  title?: string;
}

/** Pictures of an agent in one row that scrolls sideways. One opens large, with the others beside it. */
export function PictureRow<Key extends string | number>({
  pictures,
  onMissing,
}: {
  pictures: RowPicture<Key>[];
  onMissing: (key: Key) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ start: false, end: false });
  const { open, preview } = usePicturePreview();

  const look = useCallback(() => {
    const el = row.current;
    if (!el) return;
    const start = el.scrollLeft > 1;
    const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setMore((now) => (now.start === start && now.end === end ? now : { start, end }));
  }, []);
  useEffect(() => {
    const sizes = new ResizeObserver(look);
    sizes.observe(row.current!);
    return () => sizes.disconnect();
  }, [look]);
  useEffect(look, [look, pictures.length]);

  const arrow = (way: 'start' | 'end') => (
    <SinkIconButton
      icon={way === 'start' ? 'chevL' : 'chevR'}
      size="R"
      fill="var(--surface-4)"
      color="var(--text-1)"
      className="sink-picture-row-arrow"
      label={way === 'start' ? 'Pictures before' : 'More pictures'}
      // The keyboard goes from picture to picture.
      tabIndex={-1}
      onClick={() => {
        const el = row.current!;
        el.scrollBy({ left: el.clientWidth * (way === 'start' ? -0.8 : 0.8), behavior: 'smooth' });
      }}
    />
  );
  return (
    <div className="sink-picture-row">
      {more.start ? arrow('start') : null}
      <div
        ref={row}
        className="sink-picture-row-scroller"
        data-more-start={more.start ? '' : undefined}
        data-more-end={more.end ? '' : undefined}
        onScroll={look}
      >
        {pictures.map(({ key, ...picture }, i) => (
          <ChatPicture
            key={key}
            {...picture}
            onOpen={() => open(pictures, i)}
            onArrived={look}
            onMissing={() => onMissing(key)}
          />
        ))}
      </div>
      {more.end ? arrow('end') : null}
      {preview}
    </div>
  );
}
