import { LiveTurns } from './live-turns.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { type AddedHarness, type ClientEvent, type ServerEvent } from '@sink/shared';
import { AuthService, HOST_REFUSED_TEXT } from './auth.js';
import type { SinkConfig } from './config.js';
import type { HarnessConnector, HarnessConnectors } from './connectors/index.js';
import { isDshConnector } from './connectors/dsh.js';
import { createDshProxy } from './dsh-proxy.js';
import { createPreviewProxy, previewGrant, previewOpenPath } from './preview-proxy.js';
import { OpenFilesWatchManager } from './code-editor.js';
import { ProjectFsWatchManager } from './file-explorer.js';
import { GitWatchManager } from './git-watch.js';
import type { LiteLLMManager } from './litellm.js';
import { createApiRouter } from './routes.js';
import { PhonePush, type PhonePushSender } from './phone-push.js';
import { ProcessRunnerManager } from './process-runner.js';
import type { NetworkWall } from './internet-gateway.js';
import { webAssets } from './web-files.js';
import type { KeptPrograms } from './workspace/kept-programs.js';
import type { ProviderFetch } from './provider-checks.js';
import { ProviderModels } from './provider-models.js';
import { ProviderPlanUsage } from './provider-plan-usage.js';
import { SessionManager, type BroadcastFn } from './session-manager.js';
import { StoreError, type SinkStore } from './store.js';
import type { AgentsBox } from './agents-box.js';
import type { UpdateCheck } from './update-check.js';
import type { WhatsNewNotes } from './whats-new.js';
import { PackageRequests } from './package-requests.js';
import { SettingRequests } from './setting-requests.js';
import type { SystemPackages } from './system-packages.js';
import { TerminalManager } from './terminal.js';

/** The browser shows the sign-in screen when a connection closes with this code. */
const WS_UNAUTHORIZED = 4401;

interface ConnectedWsClient {
  id: string;
  username: string;
  /** The sign-in this connection belongs to. */
  token: string;
  sessionId: string;
  ws: WebSocket;
  isAlive: boolean;
  phoneVisible?: boolean;
  turnPatches: boolean;
}

export interface SinkServerOptions {
  config: SinkConfig;
  store: SinkStore;
  litellm: LiteLLMManager;
  /** With a Workspace box: the Terminals, Run commands and test runs that outlive Sink. */
  kept?: KeptPrograms | null;
  /** The internet gateway's settings (Settings → Network), where Sink runs one. */
  networkWall?: NetworkWall | null;
  /** The agents' box's system packages (Settings → Workspace), where agents have a box of their own. */
  systemPackages?: SystemPackages | null;
  /** How the agents' box is, and its restart; null where agents have no box of their own. */
  agentsBox?: AgentsBox | null;
  /** Whether a newer Sink is released; tests leave it out, so they never ask GitHub. */
  updates?: UpdateCheck;
  /** What changed in Sink; tests leave it out, so no window opens over them. */
  whatsNew?: WhatsNewNotes;
  /** Replaces the fetch the plan-usage checks make (tests, so a test never reaches a real service). */
  planUsageFetch?: ProviderFetch;
  connectors: HarnessConnectors;
  createAcpConnector?: (harness: AddedHarness) => HarnessConnector;
  heartbeatMs?: number;
  sendPhonePush?: PhonePushSender;
}

export interface SinkServer {
  server: http.Server;
  sessionManager: SessionManager;
  broadcast: BroadcastFn;
  hasWebDist: boolean;
  /** Shows dsh's own page behind Sink's login, on a port of its own. */
  dshServer: http.Server | null;
  /** Shows the web app being built in Preview, behind Sink's login, on a port of its own. */
  previewServer: http.Server;
  /** Each provider's checks and last model lists; `start()` checks them at once and own servers every minute. */
  providerModels: ProviderModels;
  /** Closes every browser connection and the HTTP server. Running work isn't touched. */
  close: () => Promise<void>;
}

/** What may wait for one slow browser before its connection is dropped. */
export const MAX_WS_BACKLOG_BYTES = 32 * 1024 * 1024;

/** A page from another site can't open Sink's live connection with the owner's cookie. */
export function isSameOriginUpgrade(
  req: Pick<http.IncomingMessage, 'headers'>,
  trustProxy: boolean,
): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // Not a browser page.
  const forwarded = trustProxy ? req.headers['x-forwarded-host'] : undefined;
  const host =
    (typeof forwarded === 'string' && forwarded.split(',')[0].trim()) || req.headers.host;
  try {
    return new URL(origin).host.toLowerCase() === host?.toLowerCase();
  } catch {
    return false;
  }
}

/** Builds the whole server around the given harness connectors, so tests can pass fakes. */
export function createSinkServer(options: SinkServerOptions): SinkServer {
  const { config, store, litellm, connectors } = options;
  const wsClients = new Map<string, ConnectedWsClient>();
  const phonePush = new PhonePush({
    dataDir: config.dataDir,
    contact: config.webPushContact,
    cookieTtlMs: config.cookieTtlMs,
    users: config.users,
    report: (message) => store.recordError('phone notifications', message),
    send: options.sendPhonePush,
    // A phone whose sign-in ended (Log out, Sign out other devices, a new password) gets no alerts.
    isLoginLive: (loginId) => auth.logins.isLive(loginId),
  });
  const auth = new AuthService(
    config,
    (sessionId, token) => {
      for (const client of wsClients.values()) {
        if (client.sessionId === sessionId) client.token = token;
      }
    },
    (message) => store.recordError('sign-in', message),
  );
  // Audit finding 10: a short password is the easiest way in.
  for (const [username, password] of Object.entries(config.users)) {
    if (password.length < 16) {
      const message = `The password for "${username}" is shorter than 16 characters. Set a longer SINK_PASS.`;
      store.recordError('sign-in', message);
      console.warn(`[sink] ${message}`);
    }
  }

  const providerModels = new ProviderModels({
    dataDir: config.dataDir,
    providers: () => store.getSettings().providers,
    keyFor: (provider) => store.providers.getKey(provider.id),
    numbersKeyFor: (provider) => store.providers.getNumbersKey(provider.id),
    onError: (message) => store.recordError('providers', message),
  });
  litellm.useHarnessProviders(() => providerModels.harnessProviders());
  // Asks the same providers, with the same key rules, what their services say of their plans (CHAT.md "Usage").
  const providerPlanUsage = new ProviderPlanUsage({
    dataDir: config.dataDir,
    providers: () => store.getSettings().providers,
    keyFor: (provider) => store.providers.getKey(provider.id),
    ...(options.planUsageFetch ? { fetchImpl: options.planUsageFetch } : {}),
  });

  const closeUnauthorized = (client: ConnectedWsClient): void => {
    wsClients.delete(client.id);
    sessionManager.removeClient(client.id);
    client.ws.close(WS_UNAUTHORIZED, 'Signed out');
  };

  const liveTurns = new LiveTurns();
  const broadcast: BroadcastFn = (event: ServerEvent, targetUsername?: string) => {
    phonePush.notify(
      event,
      (loginId) =>
        Array.from(wsClients.values()).some(
          (client) =>
            client.sessionId === loginId &&
            client.phoneVisible &&
            client.ws.readyState === WebSocket.OPEN &&
            auth.verifySessionToken(client.token),
        ),
      targetUsername,
    );
    const message = liveTurns.event(event, (id) => sessionManager.activeTurns.get(id)?.turn);
    // A turn can be hundreds of MB. Only encode it if a browser can receive it.
    let serialized: string | undefined;
    let legacy: string | undefined;
    for (const client of wsClients.values()) {
      if (targetUsername && client.username !== targetUsername) continue;
      if (!auth.verifySessionToken(client.token)) {
        closeUnauthorized(client);
        continue;
      }
      if (client.ws.readyState === WebSocket.OPEN) {
        // SINK-55: a browser that can't keep up reconnects and loads the current state instead.
        if (client.ws.bufferedAmount > MAX_WS_BACKLOG_BYTES) {
          client.ws.terminate();
          continue;
        }
        try {
          // An already open tab may reconnect across an upgrade.
          if (!client.turnPatches && message.type === 'turn_patch') {
            legacy ??= JSON.stringify(event);
            sendBroadcast(client.ws, legacy);
          } else {
            serialized ??= JSON.stringify(message);
            sendBroadcast(client.ws, serialized);
          }
        } catch {
          client.ws.terminate();
        }
      }
    }
    if (event.type === 'settings_updated' || event.type === 'themes_updated')
      sessionManager.settingRequests?.settingsChanged();
  };

  const sessionManager = new SessionManager({
    config,
    store,
    litellm,
    connectors,
    createAcpConnector: options.createAcpConnector,
    broadcast,
  });
  litellm.useSignIns(() => sessionManager.signIns.active());

  // Ends sign-ins everywhere: the cookie stops working, open connections close, phone alerts stop.
  const endLogins = (ids: string[]): number => {
    const ended = new Set(auth.endLogins(ids));
    for (const id of ended) phonePush.remove(id);
    for (const client of wsClients.values()) {
      if (ended.has(client.sessionId)) closeUnauthorized(client);
    }
    return ended.size;
  };

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy ? 1 : false);

  // Audit finding 14: only answer at Sink's own addresses.
  app.use((req, res, next) => {
    if (!auth.isAllowedHost(req)) {
      res.status(421).type('text/plain').send(HOST_REFUSED_TEXT);
      return;
    }
    next();
  });

  // Audit finding 9: no other page, such as one shown in Preview, may show Sink in a frame.
  app.use((_req, res, next) => {
    res.setHeader('Content-Security-Policy', "frame-ancestors 'self'");
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    next();
  });

  app.use(express.json({ limit: '5mb' }));

  // Another page, such as dsh's on the next port, can't change anything with the owner's cookie.
  app.use('/api', (req, res, next) => {
    const changes = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    if (changes && !isSameOriginUpgrade(req, config.trustProxy)) {
      res.status(403).json({ error: 'Not allowed from another page' });
      return;
    }
    next();
  });

  const dsh = isDshConnector(connectors.dsh) ? connectors.dsh : null;
  let sinkOrigin: string | null = null;
  const dshServer = dsh
    ? createDshProxy({
        auth,
        targetPort: () => dsh.webUiPort(),
        sinkOrigin: () => sinkOrigin,
        trustProxy: config.trustProxy,
      })
    : null;

  const listeningPort = (s: http.Server | null, fallback: number): number => {
    const address = s?.address();
    return address && typeof address === 'object' ? address.port : fallback;
  };
  const previewServer = createPreviewProxy({
    auth,
    secret: config.sessionSecret,
    sinkOrigin: () => sinkOrigin,
    trustProxy: config.trustProxy,
    blockedPorts: () => [
      config.port,
      listeningPort(server, config.port),
      config.dshPort,
      listeningPort(dshServer, config.dshPort),
      config.previewPort,
      listeningPort(previewServer, config.previewPort),
    ],
  });

  const sendToTerminals = (clientIds: ReadonlySet<string>, event: ServerEvent) => {
    const payload = JSON.stringify(event);
    for (const cid of clientIds) {
      const client = wsClients.get(cid);
      if (!client || client.ws.readyState !== WebSocket.OPEN) continue;
      if (client.ws.bufferedAmount > MAX_WS_BACKLOG_BYTES) {
        client.ws.terminate();
        continue;
      }
      try {
        client.ws.send(payload);
      } catch {
        // ignore
      }
    }
  };
  const terminalManager = new TerminalManager({
    kept: options.kept,
    getIdleMinutes: () => store.getSettings().modules.terminal.shellIdleMinutes,
    getOutputLimitLines: () => store.getSettings().modules.terminal.outputLimitLines,
    onShellsUpdated: (shells) => {
      broadcast({ type: 'terminal_shells_updated', shells });
    },
    onStopProblem: (message) => {
      broadcast({ type: 'error', message });
    },
    onOutput: (shellId, data, subscribedClients) =>
      sendToTerminals(subscribedClients, { type: 'terminal_output', shellId, data }),
    onResized: (shellId, cols, rows, subscribedClients) =>
      sendToTerminals(subscribedClients, { type: 'terminal_resized', shellId, cols, rows }),
    onExited: (shellId, state, exitCode, idleClosedMinutes) => {
      broadcast({
        type: 'terminal_exited',
        shellId,
        state,
        exitCode,
        ...(idleClosedMinutes !== undefined ? { idleClosedMinutes } : {}),
      });
    },
  });

  const processRunner = new ProcessRunnerManager({
    kept: options.kept,
    dataDir: config.dataDir,
    onDataProblem: store.reportDataProblem,
    onRunUpdated: (executions) => {
      broadcast({ type: 'run_updated', executions });
    },
    onRunOutput: (runId, chunk) => {
      broadcast({ type: 'run_output', runId, chunk });
    },
    onTestUpdated: (execution) => {
      broadcast({ type: 'test_updated', execution });
    },
    onTestOutput: (projectId, runId, chunk) => {
      broadcast({ type: 'test_output', projectId, runId, chunk });
    },
    onStopProblem: (message) => {
      broadcast({ type: 'error', message });
    },
  });

  const packageRequests = options.systemPackages
    ? new PackageRequests({
        sm: sessionManager,
        packages: options.systemPackages,
        onQuestions: (questions) => broadcast({ type: 'package_questions_updated', questions }),
      })
    : null;
  sessionManager.packageRequests = packageRequests;
  const settingRequests = packageRequests
    ? new SettingRequests({
        sm: sessionManager,
        marks: packageRequests.marks,
        onChange: (asks) => broadcast({ type: 'setting_asks_updated', ...asks }),
      })
    : null;
  sessionManager.settingRequests = settingRequests;
  if (dsh) dsh.openAgentGit = () => sessionManager.agentGit!.issue(null);

  if (options.agentsBox) {
    options.agentsBox.onChange = (status) => broadcast({ type: 'agents_box_updated', status });
    options.agentsBox.onOtherBox = () => void sessionManager.refreshHarnessStatuses(false);
    options.agentsBox.onAnswer = () => void sessionManager.refreshWaitingHarnesses();
  }

  terminalManager.pickUp();
  processRunner.pickUp();

  // Mount REST API
  app.use(
    '/api',
    createApiRouter({
      config,
      auth,
      store,
      litellm,
      sessionManager,
      terminalManager,
      processRunner,
      networkWall: options.networkWall,
      systemPackages: options.systemPackages,
      packageRequests,
      settingRequests,
      agentsBox: options.agentsBox,
      updates: options.updates,
      whatsNew: options.whatsNew,
      broadcast,
      endLogins,
      phonePush,
      providerModels,
      providerPlanUsage,
      openPreview: (host, secure, port, pagePath) => {
        if (!previewServer.listening) {
          throw new StoreError(
            `Preview's port ${config.previewPort} is not open. Check SINK_PREVIEW_PORT.`,
            503,
          );
        }
        const hostname = new URL(`http://${host}`).hostname;
        const scheme = secure ? 'https' : 'http';
        sinkOrigin = `${scheme}://${host}`;
        const shownPort =
          config.previewPublicPort ?? listeningPort(previewServer, config.previewPort);
        // Sink's grant for this port: a page shown in Preview can't make one (review M2, finding 5).
        const grant = previewGrant(config.sessionSecret, port);
        return `${scheme}://${hostname}:${shownPort}${previewOpenPath(port, pagePath, grant)}`;
      },
      openDsh: async (host, secure) => {
        if (!dsh) throw new StoreError('dsh is not available', 404);
        const hostname = new URL(`http://${host}`).hostname;
        const address = dshServer!.address();
        const port =
          config.dshPublicPort ??
          (address && typeof address === 'object' ? address.port : config.dshPort);
        const authority = `${hostname}:${port}`;
        const scheme = secure ? 'https' : 'http';
        sinkOrigin = `${scheme}://${host}`;
        try {
          return `${scheme}://${authority}${await dsh.openWebUi(authority)}`;
        } catch (err) {
          const msg = store.redact(err instanceof Error ? err.message : String(err));
          store.recordError('dsh', msg);
          throw new StoreError(msg, 502);
        } finally {
          broadcast({
            type: 'harness_status_updated',
            harnesses: sessionManager.getHarnessStatuses(),
          });
        }
      },
    }),
  );

  // Serve built static frontend assets cleanly when present (SPA renders LoginScreen when unauthenticated)
  const webDistDir = config.webDistDir;
  const indexHtmlPath = path.join(webDistDir, 'index.html');
  const hasWebDist = fs.existsSync(indexHtmlPath);

  if (hasWebDist) {
    app.use('/assets', webAssets(path.join(webDistDir, 'assets')));
    app.use(
      express.static(webDistDir, {
        index: false,
        maxAge: '1h',
      }),
    );

    // SPA fallback for client routes (never shadows /api or /ws)
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path === '/ws') {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtmlPath);
    });
  } else {
    app.get('/', (_req, res) => {
      res
        .status(200)
        .type('text/plain')
        .send('Sink Web API server is running. Build web/dist to serve the UI.');
    });
  }

  const fsWatchManager = new ProjectFsWatchManager({
    resolveProjectPath: (projectId) => store.getProject(projectId)?.path ?? null,
    onChanged: (projectId, paths) => {
      broadcast({ type: 'fs_changed', projectId, paths });
    },
  });

  const openFilesWatchManager = new OpenFilesWatchManager({
    resolveProjectPath: (projectId) => store.getProject(projectId)?.path ?? null,
    onFileChanged: (projectId, relPath, exists, mtimeMs) => {
      broadcast({
        type: 'open_file_changed',
        projectId,
        path: relPath,
        exists,
        ...(mtimeMs !== undefined ? { mtimeMs } : {}),
      });
    },
  });

  const gitWatchManager = new GitWatchManager({
    resolveProjectPath: (projectId) => store.getProject(projectId)?.path ?? null,
    onGitChanged: (projectId) => {
      broadcast({ type: 'git_changed', projectId });
    },
  });

  const server = http.createServer(app);
  // A big drop on File Explorer (hundreds of MB over a slow link) takes longer than Node's
  // default 5 minutes for a whole request.
  server.requestTimeout = 2 * 60 * 60 * 1000;
  const wss = new WebSocketServer({ noServer: true });

  // Protect ALL /ws upgrades strictly with session cookie authentication
  server.on('upgrade', (req, socket, head) => {
    const urlPath = (req.url || '/').split('?')[0];
    if (urlPath !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    if (!auth.isAllowedHost(req) || !isSameOriginUpgrade(req, config.trustProxy)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const token = auth.getSessionToken(req);
    const session = auth.verifySession(token);
    if (!session || !token) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, session.user.username, token, session.id);
    });
  });

  wss.on(
    'connection',
    (
      ws: WebSocket,
      req: http.IncomingMessage,
      username: string,
      token: string,
      sessionId: string,
    ) => {
      const clientId = crypto.randomUUID();
      const client: ConnectedWsClient = {
        id: clientId,
        username,
        token,
        sessionId,
        ws,
        isAlive: true,
        turnPatches: new URLSearchParams(req.url?.split('?')[1]).get('turns') === 'changes',
      };
      wsClients.set(clientId, client);

      const welcome: ServerEvent = {
        type: 'connected',
        serverTime: new Date().toISOString(),
      };
      ws.send(JSON.stringify(welcome));

      ws.on('pong', () => {
        client.isAlive = true;
      });

      ws.on('message', (raw) => {
        if (!auth.verifySessionToken(client.token)) {
          closeUnauthorized(client);
          return;
        }
        try {
          const text = typeof raw === 'string' ? raw : raw.toString('utf8');
          const msg = JSON.parse(text) as ClientEvent;
          if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;

          switch (msg.type) {
            case 'ping':
              client.isAlive = true;
              break;
            case 'subscribe_session':
              sessionManager.setClientSubscription(
                clientId,
                typeof msg.sessionId === 'string' ? msg.sessionId : null,
              );
              break;
            case 'mark_session_read':
              if (typeof msg.sessionId === 'string' && msg.sessionId) {
                sessionManager.markSessionRead(msg.sessionId, msg.lastReadTurnId);
              }
              break;
            case 'mark_phone_session_read':
              if (typeof msg.sessionId === 'string' && typeof msg.lastReadTurnId === 'string') {
                sessionManager.markPhoneSessionRead(msg.sessionId, msg.lastReadTurnId);
              }
              break;
            case 'phone_notification_visibility':
              client.phoneVisible = msg.visible === true;
              break;
            case 'watch_fs':
              fsWatchManager.setClientWatch(
                clientId,
                typeof msg.projectId === 'string' && msg.projectId ? msg.projectId : null,
              );
              break;
            case 'watch_files':
              openFilesWatchManager.setClientFiles(
                clientId,
                (Array.isArray(msg.files) ? msg.files : [])
                  .filter((f) => typeof f?.projectId === 'string' && Array.isArray(f.paths))
                  .map((f) => ({
                    projectId: f.projectId,
                    paths: f.paths.filter((p) => typeof p === 'string'),
                  })),
              );
              break;
            case 'watch_git':
              gitWatchManager.setClientWatch(
                clientId,
                typeof msg.projectId === 'string' && msg.projectId ? msg.projectId : null,
              );
              break;
            case 'terminal_attach':
              if (typeof msg.shellId === 'string' && msg.shellId) {
                const steps = terminalManager.attachClient(clientId, msg.shellId);
                if (steps && ws.readyState === WebSocket.OPEN) {
                  try {
                    ws.send(
                      JSON.stringify({
                        type: 'terminal_replay',
                        shellId: msg.shellId,
                        steps,
                      } satisfies ServerEvent),
                    );
                  } catch {
                    // ignore
                  }
                }
              }
              break;
            case 'terminal_detach':
              if (typeof msg.shellId === 'string' && msg.shellId) {
                terminalManager.detachClient(clientId, msg.shellId);
              }
              break;
            case 'terminal_input':
              if (typeof msg.shellId === 'string' && typeof msg.data === 'string') {
                terminalManager.writeInput(msg.shellId, msg.data);
              }
              break;
            case 'terminal_resize':
              if (
                typeof msg.shellId === 'string' &&
                typeof msg.cols === 'number' &&
                typeof msg.rows === 'number'
              ) {
                terminalManager.resize(msg.shellId, msg.cols, msg.rows);
              }
              break;
          }
        } catch {
          // Ignore malformed client frames
        }
      });

      const cleanup = () => {
        wsClients.delete(clientId);
        sessionManager.removeClient(clientId);
        fsWatchManager.removeClient(clientId);
        openFilesWatchManager.removeClient(clientId);
        gitWatchManager.removeClient(clientId);
        terminalManager.removeClient(clientId);
      };

      ws.on('close', cleanup);
      ws.on('error', cleanup);
    },
  );

  // WebSocket heartbeat to reap dead connections
  const heartbeatInterval = setInterval(() => {
    for (const [id, client] of wsClients.entries()) {
      // SINK-50: a connection never outlives its sign-in.
      if (!auth.verifySessionToken(client.token)) {
        closeUnauthorized(client);
        continue;
      }
      if (!client.isAlive) {
        wsClients.delete(id);
        sessionManager.removeClient(id);
        client.ws.terminate();
        continue;
      }
      client.isAlive = false;
      try {
        client.ws.ping();
      } catch {
        wsClients.delete(id);
        sessionManager.removeClient(id);
        client.ws.terminate();
      }
    }
  }, options.heartbeatMs ?? 30_000);
  heartbeatInterval.unref();

  return {
    server,
    sessionManager,
    broadcast,
    providerModels,
    hasWebDist,
    dshServer,
    previewServer,
    close: async () => {
      clearInterval(heartbeatInterval);
      auth.logins.flush();
      fsWatchManager.closeAll();
      openFilesWatchManager.closeAll();
      gitWatchManager.closeAll();
      terminalManager.dispose();
      processRunner.dispose();
      for (const client of wsClients.values()) {
        try {
          client.ws.close(1001, 'Server shutting down');
        } catch {
          // ignore
        }
      }
      wsClients.clear();
      dshServer?.close();
      previewServer.close();
      await sessionManager.helperChats.door.close();
      await sessionManager.agentGit?.close();
      await new Promise<void>((resolve) => {
        wss.close(() => {
          server.close(() => resolve());
          server.closeIdleConnections();
        });
      });
    },
  };
}

// A failed write may be the last update. Force reconnect even if no
// subsequent message comes along to reveal the missing revision.
export function sendBroadcast(ws: Pick<WebSocket, 'send' | 'terminate'>, data: string) {
  ws.send(data, (error) => {
    if (error) ws.terminate();
  });
}
