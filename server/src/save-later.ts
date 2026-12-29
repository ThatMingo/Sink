/**
 * What could not be saved just now, usually because the disk is full, and is tried again until it is (reliability
 * audit, finding 7). For what Sink itself knows and nobody could do over: a finished answer, and whether a chat works.
 * What a person asked for is refused instead, so they can decide.
 */
export class SaveLater {
  private readonly waiting = new Map<string, { save: () => void; saved?: () => void }>();
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly everyMs = 5000) {}

  /** `key` names what is saved: a newer one takes the place of an older one. */
  add(key: string, save: () => void, saved?: () => void): void {
    this.waiting.set(key, { save, saved });
    this.timer ??= setInterval(() => this.tryAll(), this.everyMs);
    this.timer.unref();
  }

  has(key: string): boolean {
    return this.waiting.has(key);
  }

  forget(key: string): void {
    this.waiting.delete(key);
    if (this.waiting.size > 0 || !this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  tryAll(): void {
    for (const [key, one] of [...this.waiting]) {
      try {
        one.save();
      } catch {
        continue; // Still no room: told when it was added, and tried again.
      }
      this.forget(key);
      one.saved?.();
    }
  }
}

/** Why something could not be saved, for the person who reads it; null when the reason is another one. */
export function whyNotSaved(err: unknown): string | null {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  if (code === 'ENOSPC' || code === 'EDQUOT') return "the disk that holds Sink's data is full";
  if (code === 'EROFS' || code === 'EACCES' || code === 'EPERM')
    return 'Sink may not write in its data folder';
  return null;
}
