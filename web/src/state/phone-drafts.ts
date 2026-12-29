import type { CreateSessionRequest, SendMessageRequest, SessionDraft } from '@sink/shared';

export type PendingPhoneSend =
  | { kind: 'new-session'; request: CreateSessionRequest }
  | { kind: 'message'; sessionId: string; request: SendMessageRequest };

export interface PhoneDraft {
  draft: SessionDraft;
  pending?: PendingPhoneSend;
}

export type PhoneDrafts = Record<string, PhoneDraft>;

export function newPhoneMessageId(kind: 'phone2' | 'desk2' = 'phone2'): string {
  // getRandomValues also works when Sink is opened over HTTP through WireGuard.
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  const timestamp = Date.now().toString(16).padStart(12, '0');
  return (
    `${kind}-` +
    timestamp +
    Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  );
}

export function readPhoneDrafts(key: string): PhoneDrafts {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) return saved as PhoneDrafts;
  } catch {
    // The phone can still hold drafts in memory when storage isn't available.
  }
  return {};
}

export function remainingPhoneDraft(
  draft: SessionDraft,
  sent: PendingPhoneSend['request'],
): SessionDraft {
  const attachmentIds = new Set(sent.attachments?.map((attachment) => attachment.id));
  return {
    ...draft,
    // Preserve revisions to the message. Only strip the original text when it is still intact.
    text: draft.text.startsWith(sent.text) ? draft.text.slice(sent.text.length) : draft.text,
    attachments: draft.attachments.filter((attachment) => !attachmentIds.has(attachment.id)),
  };
}
