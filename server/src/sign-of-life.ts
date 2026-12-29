import type http from 'node:http';
import type { HarnessFormat } from '@sink/shared';

/** After this much silence the harness gets a sign of life: before the 5 minutes at which most of them give up. */
export const QUIET_MS = 4 * 60_000;
/** A model that is silent for longer than this gets no more signs of life: the harness then decides, as always. */
const LONGEST_SILENCE_MS = 30 * 60_000;
/** A comment line of a streamed answer (the SSE standard): every reader skips it, so nothing is added to the answer. */
const COMMENT = ': the model is still working\n\n';

/**
 * Tells a harness that a local model is still at work while it is silent (fault 4 of the audit of 2026-12-27). Some
 * harnesses can't be told to wait longer: Pi only in its settings file, which is the owner's; dsh and added agents not
 * at all. So Sink sends an empty comment line, the way the standard for streamed answers means it, and only after 4
 * minutes of silence. A model that answers sooner is passed on exactly as before.
 *
 * Before the model's first word this also means that Sink says "200" for it. Should it fail after that, the error comes
 * inside the answer (`failLate`), the way each format gives an error in the middle of one.
 */
export class SignOfLife {
  private timer: NodeJS.Timeout | null = null;
  private quietSince = Date.now();
  /** The last bytes sent: a comment may only stand between two events, never inside one. */
  private tail = '\n\n';
  /** Whether Sink said "200" before the provider said anything. */
  early = false;

  constructor(
    private readonly res: http.ServerResponse,
    private readonly face: HarnessFormat,
    private readonly quietMs = QUIET_MS,
  ) {
    this.wait();
  }

  private wait(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.speak(), this.quietMs);
    this.timer.unref();
  }

  private speak(): void {
    if (this.res.destroyed || this.res.writableEnded) return;
    if (Date.now() - this.quietSince > LONGEST_SILENCE_MS) return;
    if (!this.res.headersSent) {
      this.early = true;
      this.res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache',
      });
    }
    if (/(\r\n|\n|\r)\1$/.test(this.tail)) this.res.write(COMMENT);
    this.wait();
  }

  /** The model said something: the silence starts again after it. */
  heard(bytes: Uint8Array): void {
    if (!bytes.length || !this.timer) return;
    this.quietSince = Date.now();
    this.tail = (this.tail + Buffer.from(bytes.subarray(-4)).toString('latin1')).slice(-4);
    this.wait();
  }

  /**
   * An error after Sink's own "200": as an event of the format, which the harness shows as the error it is. `error` is
   * the provider's own, `otherwise` the format's shape for one that isn't in it.
   */
  failLate(error: string, otherwise = error): void {
    this.stop();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(error) as Record<string, unknown> | null;
    } catch {
      // Not JSON: a plain text or a page.
    }
    if (!parsed?.error) parsed = JSON.parse(otherwise) as Record<string, unknown>;
    // The Responses API has its own shape for it (`type` and `message`); chat completions reads `error`.
    const { message } = parsed.error as { message?: unknown };
    const event = this.face === 'openai' ? { type: 'error', message, ...parsed } : parsed;
    const name = this.face === 'anthropic' ? 'event: error\n' : '';
    this.res.end(`${name}data: ${JSON.stringify(event)}\n\n`);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
