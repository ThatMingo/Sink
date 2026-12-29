import type { Attachment, Session, SessionDraft } from '@sink/shared';

export type DraftTarget = { kind: 'session'; id: string } | { kind: 'project'; id: string };

export type DraftUpdateInput = SessionDraft | ((prev: SessionDraft) => SessionDraft);

export function draftTargetKey(target: DraftTarget): string {
  return `${target.kind}:${target.id}`;
}

export function createEmptyDraft(): SessionDraft {
  return {
    text: '',
    attachments: [],
    updatedAt: new Date(0).toISOString(),
  };
}

export function resolveDraftUpdate(prev: SessionDraft, input: DraftUpdateInput): SessionDraft {
  return typeof input === 'function' ? input(prev) : input;
}

/** Adds attachments to whatever the draft holds now, never to an older copy of it (SINK-69). */
export function addAttachmentsToDraft(prev: SessionDraft, added: Attachment[]): SessionDraft {
  const known = new Set(prev.attachments.map((a) => a.id));
  return {
    ...prev,
    attachments: [...prev.attachments, ...added.filter((a) => !known.has(a.id))],
    updatedAt: new Date().toISOString(),
  };
}

/** Puts text back into a draft in front of whatever was typed since. */
export function prependToDraft(prev: SessionDraft, content: SessionDraft): SessionDraft {
  const known = new Set(content.attachments.map((a) => a.id));
  return {
    text: [content.text, prev.text].filter((t) => t.length > 0).join('\n'),
    attachments: [...content.attachments, ...prev.attachments.filter((a) => !known.has(a.id))],
    updatedAt: new Date().toISOString(),
  };
}

function isEmptyDraft(draft: SessionDraft): boolean {
  return draft.text.length === 0 && draft.attachments.length === 0;
}

interface DraftEntry {
  target: DraftTarget;
  draft: SessionDraft;
  /** Grows with every local edit, so a finished save knows whether it saved the latest text. */
  editVersion: number;
  savedVersion: number;
  timer: ReturnType<typeof setTimeout> | null;
  saving: boolean;
  sendsInFlight: number;
  saveFailed: boolean;
  /** A message whose sending was never confirmed: what it held, and the id it had. */
  unconfirmed: { content: string; id: string } | null;
}

export interface DraftControllerOptions {
  persist: (target: DraftTarget, draft: SessionDraft) => Promise<unknown>;
  /** Called with the draft to show whenever it changes locally. */
  onChange: (target: DraftTarget, draft: SessionDraft) => void;
  /** The first save of a draft failed (it is tried again), or one that had failed is saved now. */
  onSaveTrouble?: (target: DraftTarget, error: unknown) => void;
  /** True when trying again can't help, because the session or project no longer exists. */
  isGone?: (error: unknown) => boolean;
  debounceMs?: number;
  retryMs?: number;
}

/**
 * Owns every composer draft in this browser tab, one per session and one per project's Blank Chat.
 *
 * - Each draft has its own save, so editing one chat never cancels another chat's save (SINK-68).
 * - Every change names its draft and is applied to that draft's newest text, so a late upload or a
 *   failed send never lands in another chat or on top of newer text (SINK-69).
 * - A server copy never replaces text that isn't saved yet (SINK-72).
 * - A failed save is tried again until it works.
 */
export class DraftController {
  private readonly entries = new Map<string, DraftEntry>();
  private readonly debounceMs: number;
  private readonly retryMs: number;

  constructor(private readonly options: DraftControllerOptions) {
    this.debounceMs = options.debounceMs ?? 450;
    this.retryMs = options.retryMs ?? 3000;
  }

  get(target: DraftTarget): SessionDraft {
    return this.entries.get(draftTargetKey(target))?.draft ?? createEmptyDraft();
  }

  update(target: DraftTarget, input: DraftUpdateInput): SessionDraft {
    const entry = this.ensure(target);
    entry.draft = resolveDraftUpdate(entry.draft, input);
    entry.editVersion += 1;
    this.options.onChange(target, entry.draft);
    this.schedule(entry, this.debounceMs);
    return entry.draft;
  }

  /** Takes a server copy of a draft and returns the draft to show. */
  applyServer(target: DraftTarget, draft: SessionDraft): SessionDraft {
    const entry = this.ensure(target);
    if (this.isUnsaved(entry)) return entry.draft;
    entry.draft = draft;
    return draft;
  }

  hasUnsavedLocalDraft(target: DraftTarget): boolean {
    const entry = this.entries.get(draftTargetKey(target));
    return entry ? this.isUnsaved(entry) : false;
  }

  /** Something typed could not be saved so far: closing the page now could lose it. */
  hasFailedSaves(): boolean {
    return [...this.entries.values()].some((e) => e.saveFailed && this.isUnsaved(e));
  }

  /**
   * The id to send this content with. The same content gets the id it had when its sending was not confirmed, so the
   * server can tell a second try from a second message.
   */
  messageId(target: DraftTarget, content: string, newId: () => string): string {
    const entry = this.ensure(target);
    if (entry.unconfirmed?.content !== content) entry.unconfirmed = { content, id: newId() };
    return entry.unconfirmed.id;
  }

  /** The server answered about the message, yes or no: the same words are a new message from now on. */
  answered(target: DraftTarget): void {
    this.ensure(target).unconfirmed = null;
  }

  /**
   * Empties the draft while its content is on the way to the server. Call `sendSucceeded` or
   * `sendFailed` with the same target when the request ends.
   */
  beginSend(target: DraftTarget): void {
    const entry = this.ensure(target);
    entry.sendsInFlight += 1;
    entry.draft = createEmptyDraft();
    entry.editVersion += 1;
    this.clearTimer(entry);
    this.options.onChange(target, entry.draft);
  }

  /**
   * The message was taken. What was typed since stays; in a Blank Chat it moves to the new session.
   */
  sendSucceeded(target: DraftTarget, movedTo?: DraftTarget): void {
    const entry = this.ensure(target);
    entry.sendsInFlight = Math.max(0, entry.sendsInFlight - 1);
    if (movedTo && !isEmptyDraft(entry.draft)) {
      const typedSince = entry.draft;
      entry.draft = createEmptyDraft();
      this.options.onChange(target, entry.draft);
      this.update(movedTo, (prev) => prependToDraft(prev, typedSince));
    }
    // Saved again even when empty: an earlier save may have reached the server after the message.
    entry.editVersion += 1;
    this.schedule(entry, 0);
  }

  /** Nothing was sent: the message goes back in front of whatever was typed since. */
  sendFailed(target: DraftTarget, content: SessionDraft): void {
    const entry = this.ensure(target);
    entry.sendsInFlight = Math.max(0, entry.sendsInFlight - 1);
    this.update(target, (prev) => prependToDraft(prev, content));
  }

  /** Saves everything that isn't saved yet, right now (the page is going away). */
  flush(persist: DraftControllerOptions['persist'] = this.options.persist): void {
    for (const entry of this.entries.values()) {
      if (entry.sendsInFlight > 0 || entry.editVersion === entry.savedVersion) continue;
      this.clearTimer(entry);
      const version = entry.editVersion;
      void Promise.resolve(persist(entry.target, entry.draft)).then(
        () => {
          entry.savedVersion = Math.max(entry.savedVersion, version);
        },
        () => this.schedule(entry, this.retryMs),
      );
    }
  }

  /** The session or project is gone. */
  forget(target: DraftTarget): void {
    const key = draftTargetKey(target);
    const entry = this.entries.get(key);
    if (!entry) return;
    this.clearTimer(entry);
    this.entries.delete(key);
  }

  /** Signed out: nothing is kept in memory for the next user of this tab. */
  reset(): void {
    for (const entry of this.entries.values()) this.clearTimer(entry);
    this.entries.clear();
  }

  private ensure(target: DraftTarget): DraftEntry {
    const key = draftTargetKey(target);
    let entry = this.entries.get(key);
    if (!entry) {
      entry = {
        target,
        draft: createEmptyDraft(),
        editVersion: 0,
        savedVersion: 0,
        timer: null,
        saving: false,
        sendsInFlight: 0,
        saveFailed: false,
        unconfirmed: null,
      };
      this.entries.set(key, entry);
    }
    return entry;
  }

  private setSaveFailed(entry: DraftEntry, error: unknown): void {
    if (entry.saveFailed === Boolean(error)) return;
    entry.saveFailed = Boolean(error);
    this.options.onSaveTrouble?.(entry.target, error);
  }

  private isUnsaved(entry: DraftEntry): boolean {
    return entry.sendsInFlight > 0 || entry.editVersion !== entry.savedVersion;
  }

  private clearTimer(entry: DraftEntry): void {
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = null;
  }

  private schedule(entry: DraftEntry, delayMs: number): void {
    this.clearTimer(entry);
    // A draft is never saved while its message is being sent, nor twice at the same time.
    if (entry.sendsInFlight > 0 || entry.saving) return;
    entry.timer = setTimeout(() => {
      entry.timer = null;
      void this.save(entry);
    }, delayMs);
  }

  private async save(entry: DraftEntry): Promise<void> {
    const version = entry.editVersion;
    entry.saving = true;
    let failed = false;
    try {
      await this.options.persist(entry.target, entry.draft);
      entry.savedVersion = Math.max(entry.savedVersion, version);
      this.setSaveFailed(entry, null);
    } catch (err) {
      failed = true;
      if (this.options.isGone?.(err)) {
        this.forget(entry.target);
      } else {
        this.setSaveFailed(entry, err);
      }
    } finally {
      entry.saving = false;
    }
    if (this.entries.get(draftTargetKey(entry.target)) !== entry) return;
    if (entry.editVersion !== entry.savedVersion) {
      this.schedule(entry, failed ? this.retryMs : this.debounceMs);
    }
  }
}

/**
 * Takes a server copy of a session. An older copy than the one already shown changes nothing, and
 * the composer's unsaved text stays (SINK-72).
 */
export function mergeIncomingSession(
  existing: Session | undefined,
  incoming: Session,
  drafts: DraftController,
): Session {
  if (
    existing &&
    existing.rev !== undefined &&
    incoming.rev !== undefined &&
    incoming.rev < existing.rev
  ) {
    return existing;
  }
  const draft = drafts.applyServer({ kind: 'session', id: incoming.id }, incoming.draft);
  return draft === incoming.draft ? incoming : { ...incoming, draft };
}

export function mergeIncomingSessionList(
  existing: Session[],
  incoming: Session[],
  drafts: DraftController,
): Session[] {
  const byId = new Map(existing.map((s) => [s.id, s]));
  return incoming.map((s) => mergeIncomingSession(byId.get(s.id), s, drafts));
}
