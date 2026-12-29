import type { ClientEvent, ServerEvent } from '@sink/shared';

export type WsConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

export interface SinkWsClientOptions {
  onEvent: (event: ServerEvent) => void;
  onStateChange?: (state: WsConnectionState) => void;
  onReconnect?: () => void;
  onUnauthorized?: () => void;
  /** Asked when a connection is refused: true when the owner is still signed in. */
  checkSignedIn?: () => Promise<boolean>;
}

const MIN_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 15000;
const PING_INTERVAL_MS = 25000;

export class SinkWsClient {
  private ws: WebSocket | null = null;
  private state: WsConnectionState = 'disconnected';
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private attempt = 0;
  private hasConnectedOnce = false;
  private intentionallyClosed = false;
  private pendingSends: ClientEvent[] = [];
  /** The session on screen; told to the server again on every new connection (SINK-51). */
  private subscribedSessionId: string | null | undefined = undefined;
  /** The project watched by File Explorer while shown in full; re-sent on reconnect. */
  private watchedFsProjectId: string | null | undefined = undefined;
  /** Open files watched by Code Editor; re-sent on reconnect. */
  private watchedFiles: Extract<ClientEvent, { type: 'watch_files' }>['files'] | undefined =
    undefined;
  /** The project watched by Git Panel; re-sent on reconnect. */
  private watchedGitProjectId: string | null | undefined = undefined;
  private readonly opts: SinkWsClientOptions;

  constructor(opts: SinkWsClientOptions) {
    this.opts = opts;
  }

  connect(): void {
    this.intentionallyClosed = false;
    this.clearReconnectTimer();
    this.openSocket();
  }

  disconnect(): void {
    this.intentionallyClosed = true;
    this.clearReconnectTimer();
    this.clearPingTimer();
    this.pendingSends = [];
    this.subscribedSessionId = undefined;
    this.watchedFsProjectId = undefined;
    this.watchedFiles = undefined;
    this.watchedGitProjectId = undefined;
    if (this.ws) {
      try {
        this.ws.close(1000, 'Client disconnect');
      } catch {
        // Ignore close errors
      }
      this.ws = null;
    }
    this.setState('disconnected');
  }

  send(event: ClientEvent): void {
    if (event.type === 'subscribe_session') this.subscribedSessionId = event.sessionId;
    if (event.type === 'watch_fs') this.watchedFsProjectId = event.projectId;
    if (event.type === 'watch_files') this.watchedFiles = event.files;
    if (event.type === 'watch_git') {
      this.watchedGitProjectId = event.projectId;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify(event));
      } catch {
        // Ignore transient send error
      }
      return;
    }
    // A subscription is sent again when the connection opens, so it isn't queued.
    if (
      event.type !== 'ping' &&
      event.type !== 'subscribe_session' &&
      event.type !== 'watch_fs' &&
      event.type !== 'watch_files' &&
      event.type !== 'watch_git'
    ) {
      this.pendingSends.push(event);
    }
  }

  private setState(next: WsConnectionState): void {
    if (this.state === next) return;
    this.state = next;
    this.opts.onStateChange?.(next);
  }

  private getWsUrl(): string {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/ws?turns=changes`;
  }

  private openSocket(): void {
    if (this.intentionallyClosed) return;
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore
      }
      this.ws = null;
    }

    this.setState(this.hasConnectedOnce ? 'reconnecting' : 'connecting');

    let socket: WebSocket;
    try {
      socket = new WebSocket(this.getWsUrl());
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.ws = socket;

    let opened = false;
    socket.onopen = () => {
      if (this.ws !== socket) return;
      opened = true;
      const wasReconnect = this.hasConnectedOnce;
      this.hasConnectedOnce = true;
      this.attempt = 0;
      this.setState('connected');
      this.startPingTimer();

      if (this.subscribedSessionId !== undefined) {
        this.send({ type: 'subscribe_session', sessionId: this.subscribedSessionId });
      }
      if (this.watchedFsProjectId !== undefined) {
        this.send({ type: 'watch_fs', projectId: this.watchedFsProjectId });
      }
      if (this.watchedFiles !== undefined) {
        this.send({ type: 'watch_files', files: this.watchedFiles });
      }
      if (this.watchedGitProjectId !== undefined) {
        this.send({ type: 'watch_git', projectId: this.watchedGitProjectId });
      }
      const queued = this.pendingSends.splice(0, this.pendingSends.length);
      for (const msg of queued) {
        this.send(msg);
      }

      if (wasReconnect) {
        this.opts.onReconnect?.();
      }
    };

    socket.onmessage = (msg) => {
      if (this.ws !== socket) return;
      if (typeof msg.data !== 'string') return;
      try {
        const parsed = JSON.parse(msg.data) as ServerEvent;
        if (parsed && typeof parsed === 'object' && 'type' in parsed) {
          this.opts.onEvent(parsed);
        }
      } catch {
        // Ignore malformed frame
      }
    };

    socket.onerror = () => {
      // onclose will handle reconnection
    };

    socket.onclose = (ev) => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.clearPingTimer();

      if (this.intentionallyClosed) {
        this.setState('disconnected');
        return;
      }

      // Auth rejected by server
      if (ev.code === 4401 || ev.code === 1008) {
        this.intentionallyClosed = true;
        this.setState('disconnected');
        this.opts.onUnauthorized?.();
        return;
      }

      this.setState('reconnecting');
      this.scheduleReconnect();
      if (!opened) void this.leaveIfSignedOut();
    };
  }

  /** A refused connection looks like a lost one, so the server is asked which it was. */
  private async leaveIfSignedOut(): Promise<void> {
    if (!this.opts.checkSignedIn) return;
    const signedIn = await this.opts.checkSignedIn().catch(() => true);
    if (signedIn || this.intentionallyClosed) return;
    this.disconnect();
    this.opts.onUnauthorized?.();
  }

  private scheduleReconnect(): void {
    if (this.intentionallyClosed) return;
    this.clearReconnectTimer();
    const base = Math.min(MAX_BACKOFF_MS, MIN_BACKOFF_MS * Math.pow(2, this.attempt));
    const jitter = Math.round(base * 0.15 * Math.random());
    const delay = base + jitter;
    this.attempt += 1;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delay);
  }

  private startPingTimer(): void {
    this.clearPingTimer();
    this.pingTimer = setInterval(() => {
      this.send({ type: 'ping' });
    }, PING_INTERVAL_MS);
  }

  private clearPingTimer(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}
