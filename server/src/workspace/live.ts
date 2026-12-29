import type { IncomingMessage } from 'node:http';
import { WebSocket, type RawData } from 'ws';
import {
  WORKSPACE_BUILD_HEADER,
  WORKSPACE_CLOSE_REPLACED,
  WORKSPACE_CLOSE_TOO_SLOW,
  WORKSPACE_JSON_MAX_BYTES,
  WORKSPACE_PROTOCOL,
  WORKSPACE_PROTOCOL_HEADER,
  WORKSPACE_STDIN_PIECE_BYTES,
  WORKSPACE_WATCH_MAX_NAMES,
  type WorkspaceErrorKind,
  type WorkspaceProgram,
  type WorkspaceProgramClientMessage,
  type WorkspaceProgramServerMessage,
  type WorkspaceWatchMessage,
} from '@sink/shared';
import type { WorkspaceClient } from './client.js';
import { query } from './client.js';
import {
  WorkspaceCallError,
  badAnswer,
  versionMismatch,
  workspaceDown,
  workspaceText,
} from './errors.js';
import { asErrorBody, asProgramMessage, asWatchMessage } from './shapes.js';

/**
 * The live connections to the workspace service (SINK-ARCHITECTURE.md, sections 5.1 and 5.3): one per running program
 * and one per watched folder. Each reconnects by itself after a drop, waiting 0.5 s, 1 s, 2 s… up to 10 s between
 * tries, for as long as it is wanted: a program keeps running in the Workspace while Core can't reach it. A refusal
 * that can't get better by waiting (wrong token, other version, no such program) ends it, with the reason.
 */

export const RECONNECT_DELAYS_MS = [500, 1000, 2000, 4000, 8000, 10_000];
/** A connection that answers no ping for this long is treated as dropped. */
export const LIVE_PING_MS = 15_000;
/** A connection whose service hasn't greeted this long after it opened is treated as dropped (review M2, finding 8:
 *  one could answer pings for ever without greeting, and Sink waited). */
export const LIVE_GREETING_MS = 15_000;
/** Biggest message Sink reads on a live connection (a piece of output, as base64, and its frame). */
const MAX_MESSAGE_BYTES = 8 * 1024 * 1024;
/** Input kept while reconnecting; more is refused rather than kept without end. */
export const MAX_PENDING_INPUT = 1024 * 1024;

export type LiveState = 'connecting' | 'open' | 'reconnecting' | 'ended';

/** Refusals that waiting won't change: the connection ends. */
const FINAL_KINDS: readonly WorkspaceErrorKind[] = [
  'bad_token',
  'bad_request',
  'not_allowed',
  'not_found',
  'version_mismatch',
];

export interface LiveOptions {
  /** Every change of state; `error` says why it is reconnecting or ended. */
  onState?: (state: LiveState, error?: WorkspaceCallError) => void;
  /** The delays between tries (tests make them short). */
  reconnectDelaysMs?: readonly number[];
  pingMs?: number;
  greetingMs?: number;
}

abstract class LiveConnection {
  state: LiveState = 'connecting';
  /** Why it is reconnecting or ended. */
  error: WorkspaceCallError | null = null;
  protected ws: WebSocket | null = null;
  private tries = 0;
  private timer: NodeJS.Timeout | null = null;
  private pinger: NodeJS.Timeout | null = null;
  private greetingTimer: NodeJS.Timeout | null = null;
  private awaitingPong = false;
  /** Set once the first greeting on a connection came (it is then "open"). */
  protected greeted = false;

  constructor(
    protected readonly client: WorkspaceClient,
    private readonly live: LiveOptions,
  ) {}

  protected abstract address(): string;
  /** One message; throws a `WorkspaceCallError` for a message Sink can't read or a final answer. */
  protected abstract receive(data: unknown): void;
  protected abstract opened(): void;

  protected begin(): void {
    queueMicrotask(() => this.dial());
  }

  /** Stops it for good (the program keeps running in the Workspace). */
  close(): void {
    this.finish(null);
  }

  private dial(): void {
    if (this.state === 'ended') return;
    this.greeted = false;
    const ws = new WebSocket(this.client.liveUrl(this.address()), {
      headers: this.client.headers(),
      maxPayload: MAX_MESSAGE_BYTES,
      handshakeTimeout: 15_000,
      followRedirects: false,
      perMessageDeflate: false,
    });
    this.ws = ws;
    ws.on('unexpected-response', (_req, res) => {
      void refusal(res).then((err) => {
        if (this.ws !== ws) return;
        ws.terminate();
        this.dropped(err);
      });
    });
    ws.on('error', (err) => {
      if (this.ws !== ws) return;
      this.dropped(workspaceDown(causeText(err)));
    });
    ws.on('message', (raw: RawData, isBinary) => {
      if (this.ws !== ws) return;
      try {
        if (isBinary) throw badAnswer('a binary message');
        let data: unknown;
        try {
          data = JSON.parse(rawText(raw));
        } catch {
          throw badAnswer('not JSON');
        }
        this.receive(data);
      } catch (err) {
        ws.terminate();
        const error = err instanceof WorkspaceCallError ? err : badAnswer(String(err));
        // A service that sends what Sink can't read won't get better by trying again.
        this.finish(error);
      }
    });
    ws.on('pong', () => {
      this.awaitingPong = false;
    });
    ws.on('close', (code, reason) => {
      if (this.ws !== ws) return;
      if (code === WORKSPACE_CLOSE_REPLACED) {
        this.finish(new WorkspaceCallError('failed', 'Another connection to it took over'));
        return;
      }
      if (code === WORKSPACE_CLOSE_TOO_SLOW) this.tries = 0;
      this.dropped(
        workspaceDown(
          `the connection closed${reason.length ? `: ${rawText(reason)}` : ` (${code})`}`,
        ),
      );
    });
    ws.on('open', () => {
      if (this.ws !== ws) return;
      this.startPings(ws);
      this.greetingTimer = setTimeout(() => {
        this.greetingTimer = null;
        if (this.ws !== ws || this.greeted) return;
        ws.terminate();
        this.dropped(workspaceDown('the service never greeted on the connection'));
      }, this.live.greetingMs ?? LIVE_GREETING_MS);
      this.greetingTimer.unref();
    });
  }

  /** The service greeted with the same protocol: the connection is usable. */
  protected greet(protocol: number, build: string): void {
    if (protocol !== WORKSPACE_PROTOCOL) throw versionMismatch(protocol, build);
    this.stopGreetingWait();
    this.greeted = true;
    this.tries = 0;
    this.error = null;
    this.setState('open');
    this.opened();
  }

  private startPings(ws: WebSocket): void {
    this.stopPings();
    const every = this.live.pingMs ?? LIVE_PING_MS;
    this.pinger = setInterval(() => {
      if (this.awaitingPong) {
        ws.terminate();
        return;
      }
      this.awaitingPong = true;
      ws.ping();
    }, every);
    this.pinger.unref();
  }

  private stopPings(): void {
    if (this.pinger) clearInterval(this.pinger);
    this.pinger = null;
    this.awaitingPong = false;
    this.stopGreetingWait();
  }

  private stopGreetingWait(): void {
    if (this.greetingTimer) clearTimeout(this.greetingTimer);
    this.greetingTimer = null;
  }

  private dropped(error: WorkspaceCallError): void {
    if (this.state === 'ended') return;
    this.stopPings();
    this.ws = null;
    if (FINAL_KINDS.includes(error.kind)) {
      this.finish(error);
      return;
    }
    const delays = this.live.reconnectDelaysMs ?? RECONNECT_DELAYS_MS;
    const delay = delays[Math.min(this.tries, delays.length - 1)] ?? 10_000;
    this.tries += 1;
    this.error = error;
    this.setState('reconnecting', error);
    // Kept running like an open connection would be: a program that is wanted keeps Sink waiting for it.
    this.timer = setTimeout(() => {
      this.timer = null;
      this.dial();
    }, delay);
  }

  /** Ends it: with an error, the reason; without, a wanted end. */
  protected finish(error: WorkspaceCallError | null): void {
    if (this.state === 'ended') return;
    this.stopPings();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      if (ws.readyState === WebSocket.OPEN) ws.close(1000);
      else ws.terminate();
    }
    this.error = error;
    this.setState('ended', error ?? undefined);
    this.ended(error);
  }

  protected ended(_error: WorkspaceCallError | null): void {}

  private setState(state: LiveState, error?: WorkspaceCallError): void {
    this.state = state;
    this.live.onState?.(state, error);
  }

  protected send(message: WorkspaceProgramClientMessage): boolean {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN || !this.greeted) return false;
    ws.send(JSON.stringify(message));
    return true;
  }
}

// ---- A program's input and output -----------------------------------------------------------------------------------

export interface ProgramConnectionOptions extends LiveOptions {
  /** The first byte of output wanted (default 0: all that is kept). */
  from?: number;
  onOutput: (stream: 'stdout' | 'stderr', data: Buffer, at: number) => void;
  /** Output that is no longer kept (more than 4 MB came while Sink was away): bytes `from` to `to`. */
  onLost?: (from: number, to: number) => void;
  /**
   * The program itself ended (Node's `exit`). Output may still come, from what it started. Each of the three ends
   * comes once, in order: `onExited`, `onClosed`, `onGone`.
   */
  onExited: (exitCode: number | null, signal: string | null) => void;
  /** All its output came. Unless `untilGone`, the connection then ends by itself. */
  onClosed: () => void;
  /** Nothing of it runs any more (after `onClosed`). The connection then ends by itself. */
  onGone?: () => void;
  /** Keep the connection until nothing of the program runs, not only until its output closed (Run and Test). */
  untilGone?: boolean;
  /** The program as the service described it, on every (re)connect. */
  onProgram?: (program: WorkspaceProgram) => void;
}

/** base64 of the biggest piece of output Sink reads in one message. */
const MAX_OUTPUT_TEXT = Math.floor((MAX_MESSAGE_BYTES - 1024) / 4) * 4;

export class ProgramConnection extends LiveConnection {
  /** The next byte of output expected: everything before it was given to `onOutput` (or reported lost). */
  position: number;
  exited = false;
  closed = false;
  gone = false;
  private pendingInput: Buffer[] = [];
  private pendingBytes = 0;
  private inputEnded = false;
  private inputEndSent = false;

  constructor(
    client: WorkspaceClient,
    readonly id: string,
    private readonly opts: ProgramConnectionOptions,
  ) {
    super(client, opts);
    this.position = opts.from ?? 0;
    this.begin();
  }

  protected address(): string {
    return `/v1/programs/connect?${query({ id: this.id, from: String(this.position) })}`;
  }

  protected receive(data: unknown): void {
    const message: WorkspaceProgramServerMessage = asProgramMessage(data, MAX_OUTPUT_TEXT);
    if (!this.greeted) {
      if (message.type !== 'hello') throw badAnswer('no greeting first');
      if (message.program.id !== this.id) throw badAnswer('the greeting is for another program');
      this.greet(message.protocol, message.build);
      this.opts.onProgram?.(message.program);
      return;
    }
    switch (message.type) {
      case 'hello':
        throw badAnswer('a second greeting');
      case 'lost':
        if (message.to > this.position) {
          this.opts.onLost?.(this.position, message.to);
          this.position = message.to;
        }
        return;
      case 'output': {
        let bytes = Buffer.from(message.data, 'base64');
        let at = message.at;
        if (at > this.position) {
          // A gap the service didn't name: said as lost, never hidden.
          this.opts.onLost?.(this.position, at);
          this.position = at;
        }
        if (at + bytes.length <= this.position) return; // Already had it (a reconnect sends from where it was asked).
        if (at < this.position) {
          bytes = bytes.subarray(this.position - at);
          at = this.position;
        }
        this.position = at + bytes.length;
        this.opts.onOutput(message.stream, bytes, at);
        return;
      }
      case 'exited':
        if (this.exited) return;
        this.exited = true;
        this.opts.onExited(message.exitCode, message.signal);
        return;
      case 'closed':
        if (this.closed) return;
        if (!this.exited) throw badAnswer('the output closed before the program ended');
        this.closed = true;
        this.opts.onClosed();
        if (!this.opts.untilGone) this.finish(null);
        return;
      case 'gone':
        if (this.gone) return;
        if (!this.closed) throw badAnswer('the program was gone before its output closed');
        this.gone = true;
        this.opts.onGone?.();
        this.finish(null);
        return;
    }
  }

  protected opened(): void {
    // Input typed while away goes now, in order.
    for (const chunk of this.pendingInput.splice(0)) this.sendInput(chunk);
    this.pendingBytes = 0;
    if (this.inputEnded && !this.inputEndSent) this.inputEndSent = this.send({ type: 'stdin_end' });
  }

  /** Input for the program. While reconnecting it waits (up to 1 MB), then goes in order. */
  write(data: Buffer | string): void {
    if (this.state === 'ended' || this.inputEnded) return;
    const bytes = typeof data === 'string' ? Buffer.from(data) : data;
    if (this.pendingInput.length === 0 && this.sendInput(bytes)) return;
    if (this.pendingBytes + bytes.length > MAX_PENDING_INPUT)
      throw new WorkspaceCallError(
        'too_big',
        'The Workspace is not reachable and too much input is waiting for it',
      );
    this.pendingInput.push(bytes);
    this.pendingBytes += bytes.length;
  }

  /**
   * Sends input in pieces the service accepts (review M2 recheck: a Chat image of 1 MB or more, sent as one
   * message, went over the service's limit). All pieces go at once, in order, or none: false when not connected.
   */
  private sendInput(bytes: Buffer): boolean {
    if (bytes.length === 0) return this.send({ type: 'stdin', data: '' });
    for (let at = 0; at < bytes.length; at += WORKSPACE_STDIN_PIECE_BYTES) {
      const piece = bytes.subarray(at, at + WORKSPACE_STDIN_PIECE_BYTES);
      // Only the first can find the connection closed: the rest are sent in the same moment.
      if (!this.send({ type: 'stdin', data: piece.toString('base64') })) return false;
    }
    return true;
  }

  /** The end of input (the program reads end-of-file). */
  end(): void {
    if (this.state === 'ended' || this.inputEnded) return;
    this.inputEnded = true;
    if (this.pendingInput.length === 0) this.inputEndSent = this.send({ type: 'stdin_end' });
  }
}

// ---- A folder's changes ---------------------------------------------------------------------------------------------

export interface WatchOptions extends LiveOptions {
  recursive?: boolean;
  /**
   * Names that changed, relative to the folder. An empty name: something changed, not known what (after a
   * reconnect, or a burst too big to name).
   */
  onChanges: (names: string[]) => void;
  /** The folder can no longer be watched (removed, or never was there). The watch has ended. */
  onGone?: (message: string) => void;
}

export class WatchConnection extends LiveConnection {
  private everOpened = false;

  constructor(
    client: WorkspaceClient,
    readonly path: string,
    private readonly opts: WatchOptions,
  ) {
    super(client, opts);
    this.begin();
  }

  protected address(): string {
    return `/v1/fs/watch?${query({ path: this.path, ...(this.opts.recursive ? { recursive: '1' } : {}) })}`;
  }

  protected receive(data: unknown): void {
    const message: WorkspaceWatchMessage = asWatchMessage(data, WORKSPACE_WATCH_MAX_NAMES);
    if (!this.greeted) {
      if (message.type !== 'ready') throw badAnswer('no greeting first');
      this.greet(message.protocol, message.build);
      return;
    }
    if (message.type === 'ready') throw badAnswer('a second greeting');
    if (message.type === 'changes') {
      if (message.names.length) this.opts.onChanges(message.names);
      return;
    }
    this.finish(new WorkspaceCallError('not_found', workspaceText(message.message)));
  }

  protected opened(): void {
    // Whatever changed while away is unknown.
    if (this.everOpened) this.opts.onChanges(['']);
    this.everOpened = true;
  }

  protected ended(error: WorkspaceCallError | null): void {
    if (error?.kind === 'not_found') this.opts.onGone?.(error.message);
  }
}

// ---- Helpers ------------------------------------------------------------------------------------------------------

function rawText(raw: RawData | Buffer): string {
  if (Array.isArray(raw)) return Buffer.concat(raw).toString('utf8');
  if (raw instanceof ArrayBuffer) return Buffer.from(raw).toString('utf8');
  return raw.toString('utf8');
}

function causeText(err: Error & { code?: string }): string {
  return err.code ?? err.message;
}

/** A refused live connection: what the service said, read with a size limit. */
function refusal(res: IncomingMessage): Promise<WorkspaceCallError> {
  return new Promise((resolve) => {
    const protocol = res.headers[WORKSPACE_PROTOCOL_HEADER];
    if (protocol !== String(WORKSPACE_PROTOCOL)) {
      res.destroy();
      const n =
        typeof protocol === 'string' && /^\d{1,9}$/.test(protocol) ? Number(protocol) : null;
      const build = res.headers[WORKSPACE_BUILD_HEADER];
      resolve(versionMismatch(n, typeof build === 'string' ? build : undefined));
      return;
    }
    const chunks: Buffer[] = [];
    let total = 0;
    const settle = () => {
      let body: ReturnType<typeof asErrorBody>;
      try {
        body = asErrorBody(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        body = null;
      }
      if (!body)
        resolve(
          new WorkspaceCallError('failed', `The Workspace answered ${res.statusCode ?? '?'}`),
        );
      else if (body.kind === 'version_mismatch')
        resolve(versionMismatch(body.protocol ?? null, body.build));
      else resolve(new WorkspaceCallError(body.kind, workspaceText(body.message)));
    };
    res.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > WORKSPACE_JSON_MAX_BYTES) {
        res.destroy();
        return;
      }
      chunks.push(chunk);
    });
    res.on('end', settle);
    res.on('close', settle);
    res.on('error', settle);
  });
}
