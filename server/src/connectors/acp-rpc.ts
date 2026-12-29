import { launchAgentProgram, type AgentProcess } from '../agents/launch.js';
import { StringDecoder } from 'node:string_decoder';
import { withoutTerminalCodes } from '../plain-text.js';

// ============================================================================
// ACP v1 over stdio: one JSON-RPC 2.0 message per line
// (https://agentclientprotocol.com/protocol/v1). Written by hand: no SDK.
// ============================================================================

export const ACP_PROTOCOL_VERSION = 1;
/** JSON-RPC: the method isn't known to this side. */
export const METHOD_NOT_FOUND = -32601;
/** ACP: the agent wants the owner to sign in first. */
export const AUTH_REQUIRED = -32000;

/**
 * Splits a start command into its program and arguments, with quotes and backslashes as in a shell.
 * Nothing is run through a shell, so there is no expansion, pipe or redirect.
 */
export function splitCommand(command: string): string[] {
  const words: string[] = [];
  let word = '';
  let started = false;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) {
      if (ch === quote) quote = null;
      else if (
        ch === '\\' &&
        quote === '"' &&
        (command[i + 1] === '"' || command[i + 1] === '\\')
      ) {
        word += command[++i];
      } else word += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
    } else if (ch === '\\' && i + 1 < command.length) {
      word += command[++i];
      started = true;
    } else if (/\s/.test(ch)) {
      if (started) words.push(word);
      word = '';
      started = false;
    } else {
      word += ch;
      started = true;
    }
  }
  if (quote) throw new Error('The start command has a quote that is never closed.');
  if (started) words.push(word);
  if (words.length === 0 || !words[0]) throw new Error('The start command is empty.');
  return words;
}

type Json = Record<string, unknown>;
type RpcId = string | number;

export class AcpError extends Error {
  constructor(
    message: string,
    readonly code: number,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

export interface AcpClientOptions {
  command: string[];
  cwd: string;
  env: Record<string, string>;
  onNotification: (method: string, params: Json) => void;
  /** Answers a request from the agent; a thrown AcpError becomes its error answer. */
  onRequest: (method: string, params: Json) => Promise<unknown>;
  onExit: () => void;
  onLog?: (message: string) => void;
  /** Model gateway passes that end when the program itself ends (launch.ts). */
  passes?: readonly { revoke(): void }[];
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout | null;
}

const MAX_LINE_CHARS = 64 * 1024 * 1024;

export class AcpClient {
  private readonly child: AgentProcess;
  private readonly pending = new Map<RpcId, PendingRequest>();
  private nextId = 1;
  private buffer = '';
  private stderrTail = '';
  private closed = false;

  constructor(private readonly opts: AcpClientOptions) {
    this.child = launchAgentProgram(opts.command[0], opts.command.slice(1), {
      cwd: opts.cwd,
      env: opts.env,
      passes: opts.passes,
    });
    const decoder = new StringDecoder('utf8');
    this.child.stdout.on('data', (chunk: Buffer) => this.onData(decoder.write(chunk)));
    this.child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-4000);
    });
    this.child.stdin.on('error', () => undefined);
    this.child.on('error', (err) => this.ended(`could not be started: ${err.message}`));
    this.child.on('close', (code, signal) =>
      this.ended(
        `stopped (${this.child.lostReason ?? signal ?? `exit code ${code ?? 'unknown'}`})`,
      ),
    );
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  get alive(): boolean {
    return !this.closed;
  }

  request<T = Json>(method: string, params: Json, timeoutMs?: number): Promise<T> {
    if (this.closed) return Promise.reject(new Error('The harness is not running.'));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = timeoutMs
        ? setTimeout(() => {
            this.pending.delete(id);
            reject(new Error(`The harness did not answer ${method}.`));
          }, timeoutMs)
        : null;
      timer?.unref();
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.write({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method: string, params: Json): void {
    if (!this.closed) this.write({ jsonrpc: '2.0', method, params });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    const exited = new Promise<void>((resolve) => this.child.once('close', () => resolve()));
    this.ended('closed');
    this.child.stdin.end();
    this.child.kill('SIGTERM');
    const killTimer = setTimeout(() => this.child.kill('SIGKILL'), 3000);
    killTimer.unref();
    if (this.child.pid !== undefined && this.child.exitCode === null && !this.child.signalCode) {
      await exited;
    }
    clearTimeout(killTimer);
  }

  private write(message: Json): void {
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private onData(text: string): void {
    this.buffer += text;
    let newline: number;
    while ((newline = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (line) this.onLine(line);
    }
    if (this.buffer.length > MAX_LINE_CHARS) {
      this.opts.onLog?.('ACP message over the size limit; closing the process.');
      void this.close();
    }
  }

  private onLine(line: string): void {
    let msg: Json;
    try {
      msg = JSON.parse(line) as Json;
    } catch {
      this.opts.onLog?.('Ignored a line on stdout that is not an ACP message.');
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    if (typeof msg.method === 'string') {
      const params = (msg.params ?? {}) as Json;
      if (msg.id === undefined || msg.id === null) {
        this.opts.onNotification(msg.method, params);
        return;
      }
      const id = msg.id as RpcId;
      this.opts.onRequest(msg.method, params).then(
        (result) => !this.closed && this.write({ jsonrpc: '2.0', id, result }),
        (err: unknown) => {
          if (this.closed) return;
          const code = err instanceof AcpError ? err.code : -32603;
          const message = err instanceof Error ? err.message : String(err);
          this.write({ jsonrpc: '2.0', id, error: { code, message } });
        },
      );
      return;
    }
    const waiting = this.pending.get(msg.id as RpcId);
    if (!waiting) return;
    this.pending.delete(msg.id as RpcId);
    if (waiting.timer) clearTimeout(waiting.timer);
    const error = msg.error as { code?: number; message?: string; data?: unknown } | undefined;
    if (error) {
      waiting.reject(
        new AcpError(
          error.message || 'The harness reported an error.',
          error.code ?? 0,
          error.data,
        ),
      );
    } else {
      waiting.resolve(msg.result ?? {});
    }
  }

  private ended(why: string): void {
    if (this.closed) return;
    this.closed = true;
    const tail = withoutTerminalCodes(this.stderrTail).trim().split('\n').slice(-5).join('\n');
    const err = new Error(`The harness ${why}.${tail ? `\n${tail}` : ''}`);
    for (const waiting of this.pending.values()) {
      if (waiting.timer) clearTimeout(waiting.timer);
      waiting.reject(err);
    }
    this.pending.clear();
    this.opts.onExit();
  }
}
