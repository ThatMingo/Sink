import { useState } from 'react';
import { ImagePreview } from './ImagePreview';

/** The most room a picture takes in a chat. */
const PICTURE_HEIGHT = 200;

/** A small picture in a chat that opens large. Fetched only when it comes near the view. */
export function ChatPicture({
  url,
  name,
  onMissing,
}: {
  url: string;
  name: string;
  /** It can't be shown; the caller then shows something else in its place. */
  onMissing?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [arrived, setArrived] = useState(false);
  return (
    <>
      <button
        type="button"
        title={name}
        onClick={() => setOpen(true)}
        style={{
          display: 'block',
          padding: 0,
          border: 'none',
          borderRadius: 'var(--radius-12)',
          background: 'none',
          cursor: 'pointer',
        }}
      >
        <img
          src={url}
          alt={name}
          // A chat can hold many full-size photos: each is fetched when it comes near the view. Until then it keeps its
          // room, so the messages around it don't jump when it arrives.
          loading="lazy"
          decoding="async"
          onLoad={() => setArrived(true)}
          onError={() => {
            setArrived(true);
            onMissing?.();
          }}
          style={{
            maxWidth: 'min(260px, 100%)',
            maxHeight: PICTURE_HEIGHT,
            minHeight: arrived ? undefined : PICTURE_HEIGHT,
            borderRadius: 'var(--radius-12)',
            objectFit: 'contain',
            display: 'block',
          }}
        />
      </button>
      {open ? <ImagePreview image={{ name, url }} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
