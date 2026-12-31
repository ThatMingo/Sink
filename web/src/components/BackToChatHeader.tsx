import type { ReactNode } from 'react';
import { CLOSE_ROOM } from './panelPadding';
import { SinkButton } from './primitives';

/**
 * The desktop header of a page or chat that belongs to another chat, with the way back to it. It is the Chat's top row:
 * Find and the Tile's x stand at its right end, in line with it.
 */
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
        // As high as Find and the x, which lie 10 from the top; the room on the right is theirs.
        minHeight: 50,
        boxSizing: 'border-box',
        padding: `10px calc(48px + ${CLOSE_ROOM}) 10px 16px`,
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
