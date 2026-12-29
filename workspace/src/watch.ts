import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  WORKSPACE_PROTOCOL,
  WORKSPACE_WATCH_GATHER_MS,
  WORKSPACE_WATCH_MAX_NAMES,
  type WorkspaceWatchMessage,
} from '@sink/shared';
import { WorkspaceError, fromSystemError, queryFlag, queryValue } from './http.js';
import { checkPath, type Roots } from './paths.js';
import { endOnError } from './ws-close.js';

/**
 * Watching a folder over a live connection (M2): the Files Panel, the Code Editor and the Git Panel follow changes
 * made by agents. Node's own watcher (`fs.watch`, recursive where the system allows it), as Sink used directly
 * until now.
 */
export function createWatchSockets(roots: Roots, build: string) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });

  function send(ws: WebSocket, message: WorkspaceWatchMessage): void {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
  }

  function open(req: IncomingMessage, socket: Duplex, head: Buffer, url: URL): void {
    const raw = queryValue(url, 'path');
    const recursive = queryFlag(url, 'recursive');
    const { abs } = checkPath(roots, raw, { follow: true });
    let st: fs.Stats;
    try {
      st = fs.statSync(abs);
    } catch (err) {
      throw fromSystemError(err, raw);
    }
    if (!st.isDirectory()) throw new WorkspaceError('bad_request', `${raw}: not a folder`);
    // The watcher starts only once the connection is open, so a handshake that fails leaves nothing behind.
    wss.handleUpgrade(req, socket, head, (ws) => {
      // An error (such as a message over the limit) ends this connection only, never the service (ws-close.ts).
      endOnError(ws);
      let watcher: fs.FSWatcher;
      try {
        watcher = startWatcher(abs, recursive);
      } catch (err) {
        send(ws, { type: 'gone', message: fromSystemError(err, raw).message });
        ws.close(1000, 'The folder can not be watched');
        return;
      }
      attach(ws, watcher);
    });
  }

  function startWatcher(abs: string, recursive: boolean): fs.FSWatcher {
    try {
      return fs.watch(abs, { recursive });
    } catch (err) {
      // A system without recursive watching: the folder itself only, as Sink did before.
      if (!recursive) throw err;
      return fs.watch(abs);
    }
  }

  function attach(ws: WebSocket, watcher: fs.FSWatcher): void {
    const pending = new Set<string>();
    let timer: NodeJS.Timeout | null = null;
    const flush = () => {
      timer = null;
      const names = pending.size > WORKSPACE_WATCH_MAX_NAMES ? [''] : [...pending];
      pending.clear();
      if (names.length) send(ws, { type: 'changes', names });
    };
    watcher.on('change', (_event, filename) => {
      pending.add(filename ? String(filename).split('\\').join('/') : '');
      timer ??= setTimeout(flush, WORKSPACE_WATCH_GATHER_MS);
    });
    watcher.on('error', (err) => {
      send(ws, { type: 'gone', message: err.message });
      ws.close(1000, 'The folder can no longer be watched');
    });
    send(ws, { type: 'ready', protocol: WORKSPACE_PROTOCOL, build });
    // Core sends nothing on this connection.
    ws.on('message', () => ws.close(1003, 'Nothing to send here'));
    ws.on('close', () => {
      if (timer) clearTimeout(timer);
      watcher.close();
    });
  }

  return {
    open,
    close: () => {
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    },
  };
}
