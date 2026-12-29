import type { WebSocket } from 'ws';

/** How long a connection that went wrong gets to finish its closing handshake before it is cut. */
const CLOSE_GRACE_MS = 5000;

/**
 * A live connection's error (such as a message over the limit) ends only that connection: without a listener, the
 * error would end the whole service and every program with it (review M2 recheck, "a large Chat image").
 *
 * The connection is closed properly, not cut: the WebSocket library has already sent the reason (1009, "too big")
 * and waits for the other side's answer. Cutting it at once, while the other side was still sending, reset the
 * connection, and a Mac then drops what had already arrived, so Core saw an abrupt end (1006) instead of the reason
 * (review M2, third check). A connection that doesn't finish closing in 5 seconds is cut.
 */
export function endOnError(ws: WebSocket): void {
  ws.on('error', () => {
    const timer = setTimeout(() => ws.terminate(), CLOSE_GRACE_MS);
    timer.unref();
    ws.once('close', () => clearTimeout(timer));
  });
}
