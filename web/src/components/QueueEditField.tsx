import { useLayoutEffect, useRef } from 'react';
import type { EnterBehaviorSetting } from '@sink/shared';
import { isSendKey } from '../lib/send-key';

/**
 * The field that changes a waiting message, in its place in the list: several lines, as the message box. The key that
 * sends in the message box saves here; Escape leaves the message as it was.
 */
export function QueueEditField({
  text,
  enterBehavior,
  onChange,
  onSave,
  onCancel,
}: {
  text: string;
  enterBehavior: EnterBehaviorSetting;
  onChange: (text: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(200, el.scrollHeight)}px`;
  }, [text]);
  return (
    <textarea
      ref={field}
      rows={1}
      autoFocus
      aria-label="Edit queued message"
      value={text}
      onFocus={(e) => e.target.setSelectionRange(text.length, text.length)}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onSave}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onCancel();
        else if (isSendKey(e, enterBehavior)) {
          e.preventDefault();
          onSave();
        }
      }}
      style={{
        flex: 1,
        minWidth: 0,
        border: 'none',
        outline: 'none',
        resize: 'none',
        padding: 0,
        margin: 0,
        background: 'transparent',
        color: 'var(--text-1)',
        fontFamily: 'var(--font-sans)',
        fontSize: 14,
        lineHeight: 1.4,
        overflowY: 'auto',
      }}
    />
  );
}
