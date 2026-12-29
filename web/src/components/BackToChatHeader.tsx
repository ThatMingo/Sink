import type { ReactNode } from 'react';
import { SinkButton } from './primitives';

/** The desktop header of a page or chat that belongs to another chat, with the way back to it. */
export function BackToChatHeader({
  title,
  onBack,
  children,
}: {
  title: string;
  onBack: () => void;
  children?: ReactNode;
}) {
  return (
    <header
      data-sink-back-to-chat=""
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        flexShrink: 0,
        // The room on the right is the Chat's search button's.
        padding: '10px 48px 10px 16px',
      }}
    >
      <SinkButton kind="secondary" size="S" icon="chevL" label="Back to chat" onClick={onBack} />
      <span
        title={title}
        style={{
          fontSize: 14,
          fontWeight: 700,
          minWidth: 0,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {title}
      </span>
      {children}
    </header>
  );
}
