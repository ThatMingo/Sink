import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import type { Attachment } from '@sink/shared';
import { countLines, HoldPlaceContext, sentWords, startOfLongPaste } from '../lib/pasted-text';
import { formatBytes } from '../state/transfers';
import { api } from '../state/api';
import { ImagePreview } from './ImagePreview';
import { copyToClipboard } from './Markdown';
import { SinkIcon, SinkIconButton } from './primitives';
import { ReplyButton } from './ReplyTo';

/** A file in the user's bubble: its icon, name and, for text, how many lines. */
const CHIP: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  padding: '4px 10px',
  border: 'none',
  borderRadius: 'var(--radius-10)',
  background: 'var(--surface-3)',
  color: 'var(--text-2)',
  fontFamily: 'inherit',
  fontSize: 12,
  lineHeight: 'inherit',
};

function lines(count: number): string {
  return `${count} ${count === 1 ? 'line' : 'lines'}`;
}

/**
 * A long pasted text in the bubble: its words exactly as pasted, never read as Markdown, so a log or code keeps its
 * signs and spaces. A very long one shows its start and **Show more**.
 */
function PastedWords({ attachment: att }: { attachment: Attachment }) {
  // A paste over 512 KB comes without its words: they are asked for only on Show more.
  const [text, setText] = useState(att.textContent);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle');
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const holdPlace = useContext(HoldPlaceContext);

  const start = useMemo(() => (text === undefined ? '' : startOfLongPaste(text)), [text]);
  const size = text === undefined ? formatBytes(att.sizeBytes) : lines(countLines(text));

  const show = (next: boolean, words?: string) => {
    const change = () => {
      if (words !== undefined) setText(words);
      setState('idle');
      setOpen(next);
    };
    // More text grows down from where it starts; less text leaves the button under the pointer.
    const anchor = next ? box.current : button.current;
    if (holdPlace && anchor) holdPlace(anchor, change);
    else change();
  };
  const toggle = () => {
    if (open || text !== undefined) return show(!open);
    if (state === 'loading') return;
    setState('loading');
    api.readAttachmentText(att.id).then(
      (words) => show(true, words),
      () => setState('failed'),
    );
  };

  return (
    <div ref={box} data-pasted-text={att.id}>
      {text === undefined ? (
        <span style={CHIP}>
          <SinkIcon icon="copy" size={14} color="var(--text-3)" />
          {att.name}
        </span>
      ) : (
        <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {open ? text : (start ?? text)}
        </div>
      )}
      {start !== null ? (
        <button
          ref={button}
          type="button"
          className="sink-show-more"
          aria-expanded={open}
          onClick={toggle}
        >
          {state === 'loading' ? 'Loading…' : open ? 'Show less' : 'Show more'}
          {open ? null : <span> · {size}</span>}
        </button>
      ) : null}
      {state === 'failed' ? (
        <div role="alert" style={{ fontSize: 13, color: 'var(--text-2)' }}>
          Couldn’t open this pasted text.
        </div>
      ) : null}
    </div>
  );
}

/** The most room a picture takes in a message. */
const PICTURE_HEIGHT = 200;

function SentAttachment({ attachment: att }: { attachment: Attachment }) {
  const [open, setOpen] = useState(false);
  const [arrived, setArrived] = useState(false);
  if (att.kind === 'image' && att.url) {
    return (
      <>
        <button
          type="button"
          title={att.name}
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
            src={att.url}
            alt={att.name}
            // A chat can hold many full-size photos: each is fetched when it comes near the view. Until then it keeps its
            // room, so the messages around it don't jump when it arrives.
            loading="lazy"
            decoding="async"
            onLoad={() => setArrived(true)}
            onError={() => setArrived(true)}
            style={{
              maxWidth: 260,
              maxHeight: PICTURE_HEIGHT,
              minHeight: arrived ? undefined : PICTURE_HEIGHT,
              borderRadius: 'var(--radius-12)',
              objectFit: 'contain',
              display: 'block',
            }}
          />
        </button>
        {open ? <ImagePreview image={att} onClose={() => setOpen(false)} /> : null}
      </>
    );
  }
  return (
    <span style={CHIP}>
      <SinkIcon icon="file" size={14} color="var(--text-3)" />
      <span>{att.name}</span>
      {att.lineCount ? (
        <span style={{ color: 'var(--text-3)' }}>· {lines(att.lineCount)}</span>
      ) : null}
    </span>
  );
}

/** Copies the message as it was sent, signs and all; pictures and files aren't words, so they stay out. */
function CopyMessage({
  text,
  pasted,
  phone,
}: {
  text: string;
  pasted: Attachment[];
  phone: boolean;
}) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const words = (): string | Promise<string> => {
    const known = pasted.flatMap((att) => att.textContent ?? []);
    if (known.length === pasted.length) return sentWords(text, known);
    // A paste over 512 KB comes without its words.
    return Promise.all(pasted.map((att) => att.textContent ?? api.readAttachmentText(att.id))).then(
      (all) => sentWords(text, all),
    );
  };
  const copy = async () => {
    const ok = await copyToClipboard(words());
    setState(ok ? 'copied' : 'failed');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState('idle'), 1600);
  };

  return (
    <SinkIconButton
      icon={state === 'copied' ? 'check' : state === 'failed' ? 'warning' : 'copy'}
      size="M"
      minSize={phone ? 'B' : undefined}
      tone="quiet"
      label={state === 'copied' ? 'Copied' : state === 'failed' ? 'Couldn’t copy' : 'Copy message'}
      onClick={() => void copy()}
    />
  );
}

/**
 * What the user sent, on the right of the transcript: the bubble with its pictures and files, the typed words, and the
 * long pasted texts after them, in the order the agent reads them. A message steered into a turn shows the same way.
 */
export function SentMessage({
  attachments,
  text,
  phone,
  from,
  actions,
  children,
}: {
  attachments: Attachment[];
  /** The typed words exactly as sent, for **Copy**. */
  text: string;
  phone: boolean;
  /** Who wrote it, when not the owner. */
  from?: string;
  /** More buttons under it, beside Reply and Copy. */
  actions?: ReactNode;
  /** The words of the message as they show; nothing when it has only attachments. */
  children?: ReactNode;
}) {
  const pasted = attachments.filter((att) => att.kind === 'pasted_text');
  const files = attachments.filter((att) => att.kind !== 'pasted_text');

  return (
    <>
      {from ? (
        <span
          style={{ alignSelf: 'flex-end', marginBottom: -14, fontSize: 12, color: 'var(--text-3)' }}
        >
          {from}
        </span>
      ) : null}
      <div
        style={{
          alignSelf: 'flex-end',
          maxWidth: 'var(--width-bubble, 85%)',
          padding: '12px 20px',
          background: 'var(--surface-4)',
          borderRadius: 'var(--radius-20)',
          fontSize: 'var(--chat-font-size, 14px)',
          lineHeight: 1.5,
          color: 'var(--text-1)',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          wordBreak: 'break-word',
        }}
      >
        {files.length > 0 ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {files.map((att) => (
              <SentAttachment key={att.id} attachment={att} />
            ))}
          </div>
        ) : null}
        {children}
        {pasted.map((att) => (
          <PastedWords key={att.id} attachment={att} />
        ))}
      </div>
      {text || pasted.length > 0 || actions ? (
        <div
          style={{
            alignSelf: 'flex-end',
            display: 'flex',
            gap: 2,
            marginTop: -14,
            marginBottom: -8,
          }}
        >
          <ReplyButton text={text || (pasted[0]?.textContent ?? '')} phone={phone} />
          {actions}
          {text || pasted.length > 0 ? (
            <CopyMessage text={text} pasted={pasted} phone={phone} />
          ) : null}
        </div>
      ) : null}
    </>
  );
}
