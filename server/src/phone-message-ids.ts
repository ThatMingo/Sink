import type { Session } from '@sink/shared';

export const PHONE_MESSAGE_ID_LIMIT = 256;

/** The id a screen gives a message it sends, so that sending it again never sends it twice: a phone's, a computer's. */
export const isMessageId = (id: string): boolean => /^(phone2?|desk2)-[a-f0-9]{32}$/.test(id);

/** A phone keeps its drafts itself, so its message leaves the draft on the server as it is. */
export const isPhoneMessageId = (id: string | undefined): boolean =>
  id?.startsWith('phone') ?? false;

export function phoneMessageTimestamp(id: string): number | undefined {
  const time = /^(?:phone2|desk2)-([a-f0-9]{12})/.exec(id)?.[1];
  return time ? Number.parseInt(time, 16) : undefined;
}

export function trimPhoneMessageIds(session: Session): void {
  const ids = session.phoneMessageIds;
  if (!ids || ids.length <= PHONE_MESSAGE_ID_LIMIT) return;

  // Keep the rejection boundary even after the individual IDs are gone.
  for (const id of ids.slice(0, -PHONE_MESSAGE_ID_LIMIT)) {
    const timestamp = phoneMessageTimestamp(id);
    if (timestamp === undefined) session.phoneLegacyIdsTrimmed = true;
    else session.phoneMessageIdFloor = Math.max(session.phoneMessageIdFloor ?? 0, timestamp);
  }
  session.phoneMessageIds = ids.slice(-PHONE_MESSAGE_ID_LIMIT);
}
