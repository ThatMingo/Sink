// Which sent message is being edited in the message box of each chat (CHAT.md, "Composer"). It outlives a reload of the
// page or a closed app, as the draft does: without it, the old words in the box would go out as a new message.
import { useSyncExternalStore } from 'react';
import type { Attachment } from '@sink/shared';

export interface Editing {
  turnId: string;
  /** What stood in the message box before; it comes back. */
  before: { text: string; attachments: Attachment[] };
}

const KEY = 'sink-editing';
const listeners = new Set<() => void>();
let all: Record<string, Editing> = {};
try {
  all = (JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}) as Record<string, Editing>;
} catch {
  // Nothing kept.
}

export const editingIn = (sessionId: string | undefined): Editing | null =>
  (sessionId && all[sessionId]) || null;

export function setEditing(sessionId: string, editing: Editing | null): void {
  const { [sessionId]: _old, ...others } = all;
  all = editing ? { ...others, [sessionId]: editing } : others;
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Too big for the browser: it lasts until the page is loaded again.
  }
  listeners.forEach((l) => l());
}

export const useEditing = (sessionId: string | undefined): Editing | null =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => editingIn(sessionId),
  );
