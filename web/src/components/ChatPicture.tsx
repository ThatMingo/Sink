import { useState } from 'react';
import { FilePicture } from './FilePicture';

/** A small picture in a chat. All are equally tall, so the button is as wide as its picture. */
export function ChatPicture({
  url,
  name,
  title = name,
  onOpen,
  onArrived,
  onMissing,
}: {
  url: string;
  /** Its ending says whether it is an SVG, which is drawn in a way of its own. */
  name: string;
  title?: string;
  onOpen: () => void;
  onArrived?: () => void;
  /** It can't be shown; the caller then shows something else in its place. */
  onMissing?: () => void;
}) {
  const [waits, setWaits] = useState(true);
  return (
    <button
      type="button"
      className="sink-chat-picture"
      data-waits={waits ? '' : undefined}
      title={title}
      onClick={onOpen}
    >
      <FilePicture
        src={url}
        fileName={name}
        alt={name}
        // A chat can hold many full-size photos: each is fetched when it comes near the view.
        loading="lazy"
        decoding="async"
        onLoad={() => {
          setWaits(false);
          onArrived?.();
        }}
        onError={() => {
          setWaits(false);
          onMissing?.();
        }}
      />
    </button>
  );
}
