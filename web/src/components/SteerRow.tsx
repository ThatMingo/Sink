import type { WorkBlockSteerItem } from '@sink/shared';
import { SentMessage } from './SentMessage';

/**
 * A message the user steered into the turn: the user's bubble, at the place it was sent.
 * It keeps the transcript's room around a user's message (20 with the reply's 8 gap), so the text
 * around it never touches it (owner, 2026-12-06).
 */
export function SteerRow({ item, phone }: { item: WorkBlockSteerItem; phone: boolean }) {
  return (
    <div
      data-steer-message={item.id}
      style={{
        display: 'flex',
        flexDirection: 'column',
        // The same as around a turn's own message: SentMessage places Reply and Copy by it.
        gap: 20,
        marginBlock: 'var(--space-12)',
      }}
    >
      <SentMessage attachments={item.attachments} text={item.text} phone={phone}>
        {item.text ? <div style={{ whiteSpace: 'pre-wrap' }}>{item.text}</div> : null}
      </SentMessage>
    </div>
  );
}
