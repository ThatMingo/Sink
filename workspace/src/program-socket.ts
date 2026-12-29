import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  WORKSPACE_CLOSE_REPLACED,
  WORKSPACE_CLOSE_TOO_SLOW,
  WORKSPACE_PROGRAM_MESSAGE_MAX,
  WORKSPACE_PROTOCOL,
  WORKSPACE_REPLAY_BYTES,
  type WorkspaceProgramClientMessage,
  type WorkspaceProgramServerMessage,
} from '@sink/shared';
import { WorkspaceError } from './http.js';
import type { OutputChunk, ProgramEvent, ProgramRegistry } from './programs/registry.js';
import { endOnError } from './ws-close.js';

/**
 * One live connection (WebSocket) per program (SINK-ARCHITECTURE.md, sections 5.1 and 5.3): `hello` first, then the
 * output from the asked-for byte on, then new output as it comes, and the program's three ends (`exited`, `closed`,
 * `gone`) as they happen, also those that happened before (a reconnect). Input goes the other way. Only one
 * connection per program listens; a new one takes over (Core reconnecting after a drop it hasn't noticed yet).
 */

/** When Core reads more slowly than this much output piles up, the connection is closed and Core reconnects. */
const MAX_UNSENT = 2 * WORKSPACE_REPLAY_BYTES;

export function createProgramSockets(programs: ProgramRegistry, build: string) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: WORKSPACE_PROGRAM_MESSAGE_MAX });

  function send(ws: WebSocket, message: WorkspaceProgramServerMessage): void {
    ws.send(JSON.stringify(message));
  }

  function sendChunk(ws: WebSocket, chunk: OutputChunk): void {
    send(ws, {
      type: 'output',
      stream: chunk.stream,
      at: chunk.at,
      data: chunk.data.toString('base64'),
    });
  }

  /** Checks the request before the connection is opened: the program exists and `from` is a byte it has given. */
  function check(url: URL): { id: string; from: number } {
    const id = url.searchParams.get('id') ?? '';
    const program = programs.get(id);
    const fromRaw = url.searchParams.get('from') ?? '0';
    if (!/^\d+$/.test(fromRaw))
      throw new WorkspaceError('bad_request', '"from" must be a byte number');
    const from = Number(fromRaw);
    if (from > program.outputEnd)
      throw new WorkspaceError(
        'bad_request',
        `"from" is past the end of the output (${program.outputEnd})`,
      );
    return { id, from };
  }

  function open(req: IncomingMessage, socket: Duplex, head: Buffer, url: URL): void {
    const { id, from } = check(url);
    wss.handleUpgrade(req, socket, head, (ws) => attach(ws, id, from));
  }

  function attach(ws: WebSocket, id: string, from: number): void {
    let program;
    try {
      program = programs.get(id);
    } catch {
      ws.close(1011, 'The program was forgotten');
      return;
    }
    const tooSlow = () => {
      if (ws.bufferedAmount > MAX_UNSENT) {
        ws.close(WORKSPACE_CLOSE_TOO_SLOW, 'Reading too slowly: reconnect from the last byte');
        return true;
      }
      return false;
    };
    const sendEnd = (type: 'exited' | 'closed' | 'gone') =>
      send(
        ws,
        type === 'exited' ? { type, exitCode: program.exitCode, signal: program.signal } : { type },
      );
    const listener = (event: ProgramEvent) => {
      if (ws.readyState !== ws.OPEN) return;
      if (event.type === 'output') {
        if (!tooSlow()) sendChunk(ws, event.chunk);
      } else sendEnd(event.type);
    };

    // Hello, the kept output and the listener are set up in one go: no output can slip in between.
    send(ws, { type: 'hello', protocol: WORKSPACE_PROTOCOL, build, program: program.info() });
    const { keptFrom, chunks } = program.outputFrom(from);
    if (from < keptFrom) send(ws, { type: 'lost', from, to: keptFrom });
    for (const chunk of chunks) sendChunk(ws, chunk);
    if (program.exitedAt !== null) sendEnd('exited');
    if (program.closedAt !== null) sendEnd('closed');
    if (program.gone) sendEnd('gone');
    else {
      // The old connection, if any, hands over.
      const old = previous.get(id);
      if (old && old !== ws) old.close(WORKSPACE_CLOSE_REPLACED, 'Another connection took over');
      previous.set(id, ws);
      program.listen(listener);
    }

    // A connection's error (such as a message over the limit) only ends that connection, properly (ws-close.ts).
    endOnError(ws);
    ws.on('message', (raw, isBinary) => {
      let message: WorkspaceProgramClientMessage;
      try {
        if (isBinary) throw new Error('binary');
        message = JSON.parse(String(raw)) as WorkspaceProgramClientMessage;
      } catch {
        ws.close(1003, 'Messages must be JSON text');
        return;
      }
      if (message?.type === 'stdin' && typeof message.data === 'string') {
        if (program.running && !program.child.stdin.writableEnded)
          program.child.stdin.write(Buffer.from(message.data, 'base64'));
      } else if (message?.type === 'stdin_end') {
        if (!program.child.stdin.writableEnded) program.child.stdin.end();
      } else {
        ws.close(1003, 'Unknown message');
      }
    });
    ws.on('close', () => {
      if (program.isListener(listener)) program.listen(null);
      if (previous.get(id) === ws) previous.delete(id);
    });
  }

  const previous = new Map<string, WebSocket>();

  return {
    open,
    close: () => {
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    },
  };
}
