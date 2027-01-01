import { useEffect, useRef, useState } from 'react';
import { dimsWindow } from '../lib/loaded-theme';
import { createPortal } from 'react-dom';
import { FilePicture } from './FilePicture';
import { SinkIconButton } from './primitives';

/**
 * A picture of a chat, large, over the whole page: one attached, sent, or from an agent. It is drawn outside
 * the Panel that opens it, because a Panel's own box would cut it off or put it under the sidebar.
 */
export function ImagePreview({
  image,
  onClose,
}: {
  image: { name: string; url?: string };
  onClose: () => void;
}) {
  const [failed, setFailed] = useState(false);
  // Read while drawing: once on the page, the Close button has the focus.
  const [opener] = useState(() => document.activeElement);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    // Before anyone else hears it: the same Escape must not also close a popup below or stop the agent.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, [opener]);

  // The phone's own styles and safe size belong to its page, so the picture opens in there.
  const phonePage = document.querySelector('.sink-phone-page');
  return createPortal(
    <div
      ref={dimsWindow}
      className="sink-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={image.name}
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: 'var(--surface-3)',
          borderRadius: 'var(--radius-picture-frame)',
          padding: 12,
          maxWidth: '90vw',
          maxHeight: '90vh',
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <span
            style={{
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              fontSize: 13,
              fontWeight: 600,
              color: 'var(--text-1)',
            }}
          >
            {image.name}
          </span>
          <SinkIconButton
            icon="x"
            className={phonePage ? 'sink-phone-close' : undefined}
            size={phonePage ? 'B' : 'S'}
            tone={phonePage ? undefined : 'quiet'}
            label="Close preview"
            autoFocus
            onClick={onClose}
          />
        </div>
        {image.url && !failed ? (
          <FilePicture
            src={image.url}
            fileName={image.name}
            alt={image.name}
            onError={() => setFailed(true)}
            style={{
              minHeight: 0,
              // An SVG often has no size of its own.
              width: /\.svg$/i.test(image.name) ? '70vmin' : undefined,
              maxWidth: '100%',
              maxHeight: '78vh',
              borderRadius: 'var(--radius-12)',
              objectFit: 'contain',
            }}
          />
        ) : (
          <span role="alert" style={{ padding: 8, fontSize: 13, color: 'var(--text-2)' }}>
            Couldn’t open this picture.
          </span>
        )}
      </div>
    </div>,
    phonePage ?? document.body,
  );
}
