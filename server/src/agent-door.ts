// The door agents ask each other through (docs/WORK/ASK-ANY-AGENT-PLAN.md, part 1): a small MCP server in Core, where
// the agents can reach it. It knows who calls by the pass, hands the call to the tools (sessions/helper-chats.ts) and
// answers. It speaks the part of MCP that tools need, over "Streamable HTTP", one plain JSON answer per request.
//
// The handshake versions of MCP (2025-03-26 to 2025-11-25) are spoken here. The version of 2026-07-28 has no handshake;
// its clients fall back to these by its own rules when a server answers 400 without one of its error codes, as here.
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { hidePasses } from './provider-keys.js';
import { coreLink } from './two-boxes.js';

const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];
const DOOR_PATH = '/agents/mcp';
const MAX_BODY_BYTES = 2 * 1024 * 1024;
/**
 * How long a call may wait for a helper before it answers "still working". The shortest time limit found among the
 * harnesses for one tool call is 60 seconds; a harness whose limit Sink can set may be given longer, up to the most.
 */
const DEFAULT_WAIT_MS = 50_000;
/** Under 5 minutes: Claude Code (2.1.356) and Node's own fetch give up on an answer that hasn't begun by then. */
const MAX_WAIT_MS = 240_000;

export interface AgentTool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** What the harness's own permission rules go by: a tool that is not read-only is asked about like any other. */
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; openWorldHint: boolean };
}

export interface AgentToolCall {
  /** The chat that asks, from the pass: never from anything the agent says. */
  sessionId: string;
  name: string;
  args: Record<string, unknown>;
  waitMs: number;
  /** Ends when the caller hung up or its pass was ended: nobody waits for the answer any more. */
  signal: AbortSignal;
}

export interface AgentToolAnswer {
  text: string;
  isError?: boolean;
}

/** What a harness needs to connect one chat to the door. */
export interface AgentDoorPass {
  url: string;
  /** Sent as `Authorization: Bearer <pass>`. */
  pass: string;
  /** What the door says about itself, for a harness that doesn't show its model what an MCP server says (Pi). */
  instructions: string;
  /** Ends the pass; calls that wait are ended. Safe to call more than once. */
  revoke(): void;
}

export interface AgentDoorOptions {
  tools: readonly AgentTool[];
  /** Whether this chat's agent is shown a tool; left out: all of them. Whether a call may go on, `call` decides. */
  shows?(sessionId: string, tool: AgentTool): boolean;
  /** What the server says about itself, asked each time an agent connects. */
  instructions(sessionId: string): string;
  call(call: AgentToolCall): Promise<AgentToolAnswer>;
  onError?: (message: string) => void;
}

interface PassEntry {
  sessionId: string;
  waitMs: number;
  ended: AbortController;
}

const hashOf = (pass: string) => crypto.createHash('sha256').update(pass).digest('hex');
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export class AgentDoor {
  private server: http.Server | null = null;
  private starting: Promise<string> | null = null;
  /** Passes by their hash: a pass is never kept in the clear. */
  private readonly passes = new Map<string, PassEntry>();

  constructor(private readonly opts: AgentDoorOptions) {}

  /** Starts listening, once, only where the agents are (as the model gateway does). Gives the door's address. */
  private address(): Promise<string> {
    if (this.starting) return this.starting;
    const server = http.createServer((req, res) => void this.handle(req, res));
    server.headersTimeout = 30_000;
    // Only for receiving the request: an answer may take as long as it waits for a helper.
    server.requestTimeout = 60_000;
    // The door never keeps Sink running by itself.
    server.unref();
    this.server = server;
    const { listen, name } = coreLink();
    const starting = new Promise<string>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, listen, () => {
        server.off('error', reject);
        resolve(`http://${name}:${(server.address() as AddressInfo).port}${DOOR_PATH}`);
      });
    });
    this.starting = starting;
    starting.catch(() => {
      if (this.starting !== starting) return;
      this.starting = null;
      this.server = null;
    });
    return starting;
  }

  /**
   * A pass for one chat, for as long as the harness program (or its part for that chat) runs. Kept in memory only, as
   * its hash. It has the shape of the gateway's passes, so the same rule keeps it out of logs and errors.
   *
   * `keep`: the pass a running program already has. A program that goes on with another chat (Pi) can't be given a new
   * one, so from now on its pass is that chat's.
   */
  async issue(
    sessionId: string,
    waitMs = DEFAULT_WAIT_MS,
    keep?: AgentDoorPass,
  ): Promise<AgentDoorPass> {
    const kept = keep && this.passes.get(hashOf(keep.pass));
    if (keep && kept) {
      kept.sessionId = sessionId;
      return keep;
    }
    const url = await this.address();
    const pass = `sink-pass-${crypto.randomBytes(32).toString('base64url')}`;
    const hash = hashOf(pass);
    const entry: PassEntry = {
      sessionId,
      waitMs: Math.min(Math.max(0, waitMs), MAX_WAIT_MS),
      ended: new AbortController(),
    };
    this.passes.set(hash, entry);
    return {
      url,
      pass,
      instructions: this.opts.instructions(sessionId),
      revoke: () => {
        this.passes.delete(hash);
        entry.ended.abort();
      },
    };
  }

  /** How many passes work now (tests). */
  get passCount(): number {
    return this.passes.size;
  }

  async close(): Promise<void> {
    for (const entry of this.passes.values()) entry.ended.abort();
    this.passes.clear();
    const server = this.server;
    this.server = null;
    this.starting = null;
    if (!server) return;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const gone = new AbortController();
    res.on('close', () => gone.abort());
    try {
      await this.answer(req, res, gone.signal);
    } catch (err) {
      this.opts.onError?.(hidePasses(err instanceof Error ? err.message : String(err)));
      if (!res.headersSent) sendError(res, 500, null, -32603, 'Sink could not answer this.');
      else res.destroy();
    }
  }

  private async answer(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    gone: AbortSignal,
  ): Promise<void> {
    // MCP: refuse a browser page that found this address. Agents never send an Origin.
    if (req.headers.origin !== undefined)
      return sendError(res, 403, null, -32000, 'Not for web pages.');
    const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
    const entry = bearer ? this.passes.get(hashOf(bearer)) : undefined;
    if (!entry) return sendError(res, 401, null, -32000, 'This pass is not valid (any more).');
    if ((req.url ?? '').split('?')[0] !== DOOR_PATH)
      return sendError(res, 404, null, -32000, 'Nothing here.');
    if (req.method !== 'POST') {
      res.setHeader('allow', 'POST');
      return sendError(res, 405, null, -32000, 'Only POST.');
    }

    const body = await readBody(req, MAX_BODY_BYTES);
    if (body === null) {
      res.setHeader('connection', 'close');
      return sendError(res, 413, null, -32000, 'This request is too big.');
    }
    let message: unknown;
    try {
      message = JSON.parse(body);
    } catch {
      return sendError(res, 400, null, -32700, 'This is not JSON.');
    }
    if (!isRecord(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string')
      return sendError(res, 400, null, -32600, 'One JSON-RPC request at a time, please.');
    const version = req.headers['mcp-protocol-version'];
    if (
      message.method !== 'initialize' &&
      version !== undefined &&
      !PROTOCOL_VERSIONS.includes(String(version))
    )
      return sendError(
        res,
        400,
        null,
        -32000,
        `Unsupported protocol version. Supported: ${PROTOCOL_VERSIONS.join(', ')}`,
      );
    // A notification ("initialized", "cancelled"): nothing to do or to answer.
    if (message.id === undefined) return void res.writeHead(202).end();
    const { id } = message;
    if (typeof id !== 'string' && typeof id !== 'number')
      return sendError(res, 400, null, -32600, 'The id must be a string or a number.');
    const params = isRecord(message.params) ? message.params : {};

    switch (message.method) {
      case 'initialize':
        return sendResult(res, id, {
          protocolVersion: PROTOCOL_VERSIONS.includes(String(params.protocolVersion))
            ? params.protocolVersion
            : PROTOCOL_VERSIONS[0],
          capabilities: { tools: {} },
          serverInfo: { name: 'sink', title: 'Sink', version: '1' },
          instructions: this.opts.instructions(entry.sessionId),
        });
      case 'ping':
        return sendResult(res, id, {});
      case 'tools/list':
        return sendResult(res, id, {
          tools: this.opts.tools.filter((t) => this.opts.shows?.(entry.sessionId, t) ?? true),
        });
      case 'tools/call': {
        const tool = this.opts.tools.find((t) => t.name === params.name);
        if (!tool) return sendError(res, 200, id, -32602, 'There is no such tool.');
        if (params.arguments !== undefined && !isRecord(params.arguments))
          return sendError(res, 200, id, -32602, 'The arguments must be an object.');
        const answer = await this.opts.call({
          sessionId: entry.sessionId,
          name: tool.name,
          args: params.arguments ?? {},
          waitMs: entry.waitMs,
          signal: AbortSignal.any([gone, entry.ended.signal]),
        });
        if (gone.aborted) return;
        return sendResult(res, id, {
          content: [{ type: 'text', text: answer.text }],
          ...(answer.isError ? { isError: true } : {}),
        });
      }
      default:
        return sendError(res, 200, id, -32601, 'Sink does not know this method.');
    }
  }
}

function send(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

function sendResult(res: http.ServerResponse, id: string | number, result: unknown): void {
  send(res, 200, { jsonrpc: '2.0', id, result });
}

function sendError(
  res: http.ServerResponse,
  status: number,
  id: string | number | null,
  code: number,
  message: string,
): void {
  send(res, status, { jsonrpc: '2.0', id, error: { code, message } });
}

/** The request's text, or null when it is bigger than `maxBytes`. */
export async function readBody(
  req: http.IncomingMessage,
  maxBytes: number,
): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}
