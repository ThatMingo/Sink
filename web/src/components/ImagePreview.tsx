import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { dimsWindow } from '../lib/loaded-theme';
import { usePictureZoom } from '../lib/picture-zoom';
import { savePicture } from '../lib/save-picture';
import { FilePicture } from './FilePicture';
import { SinkIconButton } from './primitives';

export interface PreviewPicture {
  name: string;
  url?: string;
}

/** Opens pictures of a chat large; `preview` is to be drawn anywhere. */
export function usePicturePreview(): {
  open: (pictures: PreviewPicture[], at: number) => void;
  preview: ReactNode;
} {
  const [shown, setShown] = useState<{ pictures: PreviewPicture[]; at: number } | null>(null);
  const open = useCallback(
    (pictures: PreviewPicture[], at: number) => setShown({ pictures, at }),
    [],
  );
  return {
    open,
    preview: shown ? (
      <ImagePreview pictures={shown.pictures} start={shown.at} onClose={() => setShown(null)} />
    ) : null,
  };
}

/** One picture, as large as its room. */
function Slide({ picture, current }: { picture: PreviewPicture; current: boolean }) {
  const [failed, setFailed] = useState(false);
  const [ratio, setRatio] = useState<number | null>(null);
  return picture.url && !failed ? (
    <FilePicture
      src={picture.url}
      fileName={picture.name}
      alt={picture.name}
      aria-hidden={current ? undefined : true}
      draggable={false}
      onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => {
        if (naturalWidth && naturalHeight) setRatio(naturalWidth / naturalHeight);
      }}
      onError={() => setFailed(true)}
      style={ratio === null ? undefined : ({ '--picture-ratio': ratio } as CSSProperties)}
    />
  ) : (
    <span role={current ? 'alert' : undefined} style={{ fontSize: 13, color: 'var(--text-2)' }}>
      Couldn’t open this picture.
    </span>
  );
}

/**
 * Pictures of a chat, large, over the whole page: attached, sent, or from an agent. It is drawn outside the Panel that
 * opens it, because a Panel's own box would cut it off or put it under the sidebar.
 */
function ImagePreview({
  pictures,
  start,
  onClose,
}: {
  pictures: PreviewPicture[];
  start: number;
  onClose: () => void;
}) {
  const [at, setAt] = useState(start);
  const [zoomed, setZoomed] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const track = useRef<HTMLDivElement>(null);
  const current = pictures[at]!;
  const last = pictures.length - 1;

  const go = useRef<(to: number) => void>(() => {});
  const shownAt = useRef(start);
  const show = (to: number) => {
    if (to < 0 || to > last || to === shownAt.current) return;
    shownAt.current = to;
    setAt(to);
    setNote(null);
  };
  go.current = (to) => {
    show(to);
    const el = track.current;
    if (el) el.scrollLeft = shownAt.current * el.clientWidth;
  };

  // The same picture stays when the window gets another size, also before the first drawing.
  useLayoutEffect(() => {
    const el = track.current!;
    const stay = () => {
      el.scrollLeft = shownAt.current * el.clientWidth;
    };
    stay();
    const sizes = new ResizeObserver(stay);
    sizes.observe(el);
    return () => sizes.disconnect();
  }, []);

  // Read while drawing: once on the page, the Close button has the focus.
  const [opener] = useState(() => document.activeElement);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    // Before anyone else hears it: the same Escape must not also close a popup below or stop the agent.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape') close.current();
      else if (e.key === 'ArrowLeft') go.current(shownAt.current - 1);
      else if (e.key === 'ArrowRight') go.current(shownAt.current + 1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, [opener]);

  // The phone's own styles and safe size belong to its page, so the picture opens in there.
  const phonePage = document.querySelector('.sink-phone-page');
  usePictureZoom(
    track,
    () => (phonePage ? track.current?.children[at]?.querySelector('img') : null),
    at,
    setZoomed,
  );

  return createPortal(
    <div
      ref={dimsWindow}
      className="sink-overlay sink-picture-view"
      // On a computer pictures lie on black in every theme, as in any viewer.
      data-theme={phonePage ? undefined : 'dark'}
      role="dialog"
      aria-modal="true"
      aria-label={current.name}
      onClick={(e) => {
        e.stopPropagation();
        if (!(e.target as Element).closest('button, img')) onClose();
      }}
    >
      <header>
        <span className="sink-picture-view-name">{current.name}</span>
        <span className="sink-picture-view-count">
          {last > 0 ? `${at + 1} of ${pictures.length}` : null}
        </span>
        {phonePage && current.url ? (
          <SinkIconButton
            icon="download"
            className="sink-phone-close"
            size="B"
            label="Save or share"
            onClick={() => void savePicture(current.url!, current.name).then(setNote)}
          />
        ) : null}
        <SinkIconButton
          icon="x"
          className={phonePage ? 'sink-phone-close' : undefined}
          // Round, as the arrows: it can be seen on any picture.
          {...(phonePage
            ? { size: 'B' }
            : { size: 'RL', iconSize: 22, fill: 'var(--surface-4)', color: 'var(--text-1)' })}
          label="Close preview"
          autoFocus
          onClick={onClose}
        />
      </header>
      <div className="sink-picture-view-stage">
        <div
          ref={track}
          className="sink-picture-view-track"
          data-zoomed={zoomed ? '' : undefined}
          onScroll={({ currentTarget: el }) => {
            if (el.clientWidth) show(Math.round(el.scrollLeft / el.clientWidth));
          }}
        >
          {pictures.map((picture, i) => (
            <div key={i} className="sink-picture-view-slide">
              {/* The ones beside it are there before they are asked for; all others would only cost. */}
              {Math.abs(i - at) <= 1 ? <Slide picture={picture} current={i === at} /> : null}
            </div>
          ))}
        </div>
        {!phonePage && at > 0 ? (
          <SinkIconButton
            icon="chevL"
            size="R"
            fill="var(--surface-4)"
            color="var(--text-1)"
            className="sink-picture-view-arrow"
            data-way="back"
            label="Previous picture"
            onClick={() => go.current(at - 1)}
          />
        ) : null}
        {!phonePage && at < last ? (
          <SinkIconButton
            icon="chevR"
            size="R"
            fill="var(--surface-4)"
            color="var(--text-1)"
            className="sink-picture-view-arrow"
            data-way="on"
            label="Next picture"
            onClick={() => go.current(at + 1)}
          />
        ) : null}
      </div>
      {note ? (
        <div role="status" className="sink-picture-view-note">
          {note}
        </div>
      ) : null}
    </div>,
    phonePage ?? document.body,
  );
}
