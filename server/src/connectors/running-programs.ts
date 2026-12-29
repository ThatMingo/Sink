import type { ProgramNews } from './types.js';

/**
 * The harness programs a connector runs, by id. It says so whenever one is added or removed, however that happened
 * (started, closed, idle, crashed), so every screen knows at once which chats' harness is on.
 */
export class RunningPrograms<T> extends Map<string, T> {
  /** Where the news goes (`HarnessConnector.listenProgramNews`). */
  onChange: ((news: ProgramNews) => void) | null = null;

  override set(id: string, program: T): this {
    super.set(id, program);
    this.changed();
    return this;
  }

  override delete(id: string): boolean {
    const removed = super.delete(id);
    if (removed) this.changed();
    return removed;
  }

  override clear(): void {
    const had = this.size > 0;
    super.clear();
    if (had) this.changed();
  }

  /** Also for a program that now works for another chat. */
  changed(): void {
    this.onChange?.({ type: 'programs_changed' });
  }
}
