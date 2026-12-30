import type { Session } from '@sink/shared';

/** A file's name, without its ending, for a session that is saved to the user's device. */
export function sessionFileName(
  session: Pick<Session, 'customLabel' | 'title'> | undefined,
): string {
  return (
    (session?.customLabel || session?.title || 'session')
      .normalize('NFC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .slice(0, 60)
      .replace(/^-+|-+$/g, '') || 'session'
  );
}
