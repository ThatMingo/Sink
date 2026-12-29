/**
 * What the Panels on this page want to hear about, such as the files they show. The server knows one wish for each page,
 * so the Panels' wishes are put together here: before, the last Panel to ask took the others' away (the Code Editor no
 * longer heard of its open files once Preview showed a document).
 */
export class SharedWatch<T> {
  private readonly wishes = new Set<{ readonly wish: T }>();
  private sent = '[]';

  /** `tell` gets every wish, oldest first, each time that list is another one. */
  constructor(private readonly tell: (wishes: T[]) => void) {}

  /** Adds a Panel's wish. Returns how to take it back. */
  add(wish: T): () => void {
    const entry = { wish };
    this.wishes.add(entry);
    this.update();
    return () => {
      if (this.wishes.delete(entry)) this.update();
    };
  }

  private update(): void {
    const wishes = [...this.wishes].map((entry) => entry.wish);
    const now = JSON.stringify(wishes);
    if (now === this.sent) return;
    this.sent = now;
    this.tell(wishes);
  }
}
