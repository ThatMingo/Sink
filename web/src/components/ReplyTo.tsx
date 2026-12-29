// Reply (CHAT.md): quotes a message, or the words marked in the chat, in the message box.
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { quoteText, startForQuote } from '../lib/quote';
import { askAgentSnippetTopic } from '../state/workspace-events';
import { SinkButton, SinkIconButton } from './primitives';

/** Whether this chat takes a new message: a read-only one has nothing to reply with. */
export const CanReplyContext = createContext(false);

/** **Reply** under a message. A long message is quoted by its start. */
export function ReplyButton({ text, phone }: { text: string; phone: boolean }) {
  if (!useContext(CanReplyContext) || !text.trim()) return null;
  return (
    <SinkIconButton
      icon="reply"
      size="M"
      minSize={phone ? 'B' : undefined}
      tone="quiet"
      label="Reply"
      onClick={() => askAgentSnippetTopic.emit({ text: quoteText(startForQuote(text)) })}
    />
  );
}

interface Marked {
  text: string;
  /** Where the button goes on the page; on the phone only how far down the chat, at the right. */
  place: { left: number; top: number } | { phoneTop: number };
}

const GAP = 8;
const HALF_WIDTH = 48;
const PHONE_BUTTON = 44;
/** The phone's own menu (Copy, Look Up, …) sits within this of the marked words, over or under them. */
const PHONE_MENU_REACH = 72;

/** The words marked inside the transcript, and where their Reply button goes; null when it has no place. */
function readMarked(box: HTMLElement, phone: boolean): Marked | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!box.contains(range.commonAncestorContainer)) return null;
  const text = selection.toString();
  if (!text.trim()) return null;
  const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
  return phone ? phonePlace(box, rects, text) : desktopPlace(box, rects, text);
}

/**
 * iOS draws its own menu beside the marked words, over everything on the page. A page can't move it or ask where it is,
 * so the button keeps away from the words: right above the message box, or under the title bar when the words are down
 * there themselves.
 */
function phonePlace(box: HTMLElement, rects: DOMRect[], text: string): Marked | null {
  const chat = box.closest('.sink-phone-chat');
  const messageBox = chat?.querySelector('.sink-phone-message-box');
  if (!chat || !messageBox) return null;
  const bars = chat.querySelectorAll('.sink-phone-title-bar, .sink-phone-find');
  const ceiling = Math.max(...Array.from(bars, (bar) => bar.getBoundingClientRect().bottom), 0);
  // A waiting question or an open list stands on the message box.
  const dock = chat.querySelector('[data-sink-composer-dock="open"] .sink-phone-dock-frame');
  const floor = (dock ?? messageBox).getBoundingClientRect().top;
  const seen = rects.filter((r) => r.bottom > ceiling && r.top < floor);
  if (seen.length === 0) return null;
  const wordsTop = Math.min(...seen.map((r) => r.top));
  const wordsBottom = Math.max(...seen.map((r) => r.bottom));
  const low = floor - 12 - PHONE_BUTTON;
  const high = ceiling + GAP;
  const roomLow = low - wordsBottom;
  const roomHigh = wordsTop - (high + PHONE_BUTTON);
  // With little room (keyboard open, or a long marking) neither place is surely free: the one further away.
  const top = roomLow >= PHONE_MENU_REACH || roomLow >= roomHigh ? low : high;
  return { text, place: { phoneTop: top - chat.getBoundingClientRect().top } };
}

function desktopPlace(box: HTMLElement, rects: DOMRect[], text: string): Marked | null {
  const view = box.getBoundingClientRect();
  const height = 30;
  const messageBox = document.querySelector('[data-sink-composer-input]');
  const boxTop = messageBox?.getBoundingClientRect().top ?? Infinity;
  const floor = Math.min(view.bottom, boxTop > view.top ? boxTop : Infinity) - GAP;
  const seen = rects.filter((r) => r.bottom > view.top && r.top < floor);
  if (seen.length === 0) return null;
  const above = Math.min(...seen.map((r) => r.top)) - height - GAP;
  const below = Math.max(...seen.map((r) => r.bottom)) + GAP;
  const top = above >= view.top ? above : below + height <= floor ? below : view.top + GAP;
  const middle = (Math.min(...seen.map((r) => r.left)) + Math.max(...seen.map((r) => r.right))) / 2;
  const left = Math.min(view.right - HALF_WIDTH, Math.max(view.left + HALF_WIDTH, middle));
  return { text, place: { left, top } };
}

function placeStyle(place: Marked['place']): CSSProperties {
  // At the right, so **Jump to latest** in the middle of the same row stays free.
  if ('phoneTop' in place)
    return {
      position: 'absolute',
      right: 'var(--phone-transcript-side)',
      top: place.phoneTop,
      zIndex: 6,
    };
  return { position: 'fixed', ...place, transform: 'translateX(-50%)', zIndex: 40 };
}

/** **Reply** for the words the user marked in the chat: quotes exactly those. */
export function MarkedReply({
  boxRef,
  phone,
}: {
  boxRef: RefObject<HTMLElement | null>;
  phone: boolean;
}) {
  const canReply = useContext(CanReplyContext);
  const [marked, setMarked] = useState<Marked | null>(null);
  // Pressing the button may clear the marking (iOS): what it said when pressed still counts.
  const pressing = useRef(false);

  useEffect(() => {
    if (!canReply) {
      setMarked(null);
      return;
    }
    let dragging = false;
    let timer: number | undefined;
    const read = () => {
      if (pressing.current || dragging) return;
      const box = boxRef.current;
      setMarked(box ? readMarked(box, phone) : null);
    };
    const soon = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(read, 120);
    };
    // With a mouse, only once the button is let go; a finger drags the phone's own handles, which say nothing here.
    const down = (e: PointerEvent) => {
      dragging = e.pointerType === 'mouse';
    };
    const up = () => {
      dragging = false;
      soon();
    };
    document.addEventListener('selectionchange', soon);
    document.addEventListener('pointerdown', down);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
    document.addEventListener('scroll', read, { capture: true, passive: true });
    window.addEventListener('resize', read);
    // The phone's keyboard, or a message box that grows.
    const sizes = new ResizeObserver(soon);
    const chat = phone ? boxRef.current?.closest('.sink-phone-chat') : null;
    const messageBox = chat?.querySelector('.sink-phone-message-box');
    if (chat) sizes.observe(chat);
    if (messageBox) sizes.observe(messageBox);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('selectionchange', soon);
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      document.removeEventListener('scroll', read, { capture: true });
      window.removeEventListener('resize', read);
      sizes.disconnect();
    };
  }, [boxRef, canReply, phone]);

  if (!marked) return null;
  const release = () => {
    pressing.current = false;
  };
  return createPortal(
    <div style={{ ...placeStyle(marked.place), userSelect: 'none', WebkitUserSelect: 'none' }}>
      <SinkButton
        kind="secondary"
        surface="popup"
        size={phone ? 'B' : 'S'}
        icon="reply"
        label="Reply"
        data-reply-marked=""
        onPointerDown={() => {
          pressing.current = true;
        }}
        onPointerCancel={release}
        onPointerLeave={release}
        // Keeps the words marked while the button is pressed.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          release();
          askAgentSnippetTopic.emit({ text: quoteText(marked.text) });
          window.getSelection()?.removeAllRanges();
          setMarked(null);
        }}
      />
    </div>,
    // On the phone inside the chat, under its title bar and lists.
    (phone && boxRef.current?.closest('.sink-phone-chat')) || document.body,
  );
}
