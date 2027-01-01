// The branch in front of a forked chat's name in the list of chats, on the computer and on the phone.
import type { Session } from '@sink/shared';
import { forkedFromWords } from '../lib/helper-rows';
import { useSink } from '../state/store';
import { SinkIcon } from './primitives';

/** Pointing at it says which chat this one was forked from. */
export function ForkMark({ session, marginRight }: { session: Session; marginRight?: number }) {
  const words = forkedFromWords(useSink().sessions, session);
  if (!words) return null;
  return (
    <span
      role="img"
      aria-label={words}
      title={words}
      style={{ marginRight, display: 'inline-flex', flexShrink: 0 }}
    >
      <SinkIcon icon="branch" size={12} color="var(--text-3)" />
    </span>
  );
}
