// Apart from store.ts, so the files store.ts is made of can use it too.

/** An answer for the person who asked: plain words, and the HTTP status that goes with them. */
export class StoreError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'StoreError';
    this.statusCode = statusCode;
  }
}
