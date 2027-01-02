import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { Duplex } from 'node:stream';
import {
  WORKSPACE_BUILD_HEADER,
  WORKSPACE_ERROR_STATUS,
  WORKSPACE_PROTOCOL,
  WORKSPACE_PROTOCOL_HEADER,
  WORKSPACE_TOKEN_HEADER,
  WORKSPACE_TOKEN_MIN_LENGTH,
  type WorkspaceHello,
} from '@sink/shared';
import { findPictures, readPicture } from './pictures.js';
import {
  copyPath,
  deletePath,
  listFolder,
  makeFolder,
  readFile,
  realPath,
  renamePath,
  statPath,
  writeFile,
} from './files.js';
import { forwardRequest, forwardUpgrade, isForward } from './forward.js';
import { WorkspaceError, constantTimeEqual, fromSystemError, sendError, sendJson } from './http.js';
import type { Roots } from './paths.js';
import {
  forgetProgram,
  runnablePaths,
  listFamilies,
  listPrograms,
  runProgram,
  signalProgram,
  startProgram,
  abandonStart,
  stopFamilyProcess,
  stopProgram,
} from './program-routes.js';
import { createProgramSockets } from './program-socket.js';
import { systemPackages, type PackagesPlace } from './packages.js';
import type { Containment } from './programs/containment.js';
import { ProgramRegistry, type ProgramLeftRunning } from './programs/registry.js';
import { diskSpace, diskUsage, ports, processes } from './system.js';
import { createWatchSockets } from './watch.js';
import { ZipProgress, zipFiles, zipProgress } from './zip.js';

export interface WorkspaceServiceOptions {
  /** The workspace token. Every request must carry it (SINK-ARCHITECTURE.md, section 5.2). */
  token: string;
  roots: Roots;
  /** The build id (the image's commit), shown to Core with the protocol number. */
  build: string;
  /** How long an ended program stays listed (tests make it short). */
  keepEndedMs?: number;
  /** Where programs and everything they start are kept (programs/containment.ts). */
  containment: Containment;
  /** Where the box's helper writes about the system packages (packages.ts). Null: no helper here. */
  packages?: PackagesPlace | null;
}

export interface WorkspaceService {
  server: http.Server;
  programs: ProgramRegistry;
  /**
   * Stops every program (politely, then by force after `graceMs`), then closes the server. Answers with the programs
   * that were still running at the end (none after a clean stop).
   */
  shutdown(graceMs: number): Promise<ProgramLeftRunning[]>;
}

type Handler = (req: http.IncomingMessage, res: http.ServerResponse, url: URL) => Promise<void>;

/**
 * The workspace service's web side: plain requests (each one can be tried with curl) and one live connection per
 * program; and forwarding to a port inside the Workspace, for Preview and dsh.
 */
export function createWorkspaceService(opts: WorkspaceServiceOptions): WorkspaceService {
  if (opts.token.length < WORKSPACE_TOKEN_MIN_LENGTH)
    throw new Error(
      `The workspace token must be at least ${WORKSPACE_TOKEN_MIN_LENGTH} characters`,
    );
  const { roots } = opts;
  const instance = randomUUID();
  const programs = new ProgramRegistry(opts.containment, opts.keepEndedMs);
  const sockets = createProgramSockets(programs, opts.build);
  const zips = new ZipProgress();
  const watches = createWatchSockets(roots, opts.build);

  const routes: Record<string, Handler> = {
    'GET /v1/hello': async (_req, res) => {
      const answer: WorkspaceHello = {
        protocol: WORKSPACE_PROTOCOL,
        build: opts.build,
        roots: [...roots.given],
        contained: programs.contained,
        instance,
      };
      sendJson(res, 200, answer);
    },
    'GET /v1/fs/stat': async (_req, res, url) => statPath(roots, url, res),
    'GET /v1/fs/list': async (_req, res, url) => listFolder(roots, url, res),
    'GET /v1/fs/read': async (req, res, url) => readFile(roots, url, req, res),
    'HEAD /v1/fs/read': async (req, res, url) => readFile(roots, url, req, res),
    'PUT /v1/fs/write': async (req, res, url) => writeFile(roots, url, req, res),
    'POST /v1/fs/rename': async (req, res) => renamePath(roots, req, res),
    'POST /v1/fs/copy': async (req, res) => copyPath(roots, req, res),
    'POST /v1/fs/delete': async (req, res) => deletePath(roots, req, res),
    'POST /v1/fs/mkdir': async (req, res) => makeFolder(roots, req, res),
    'POST /v1/fs/realpath': async (req, res) => realPath(roots, req, res),
    'POST /v1/fs/pictures': async (req, res) => findPictures(req, res),
    'GET /v1/fs/picture': async (req, res, url) => readPicture(url, req, res),
    'GET /v1/fs/du': async (_req, res, url) => diskUsage(roots, url, res),
    'GET /v1/disk': async (_req, res, url) => diskSpace(roots, url, res),
    'GET /v1/processes': async (_req, res) => processes(res),
    'GET /v1/ports': async (_req, res) => ports(res),
    'GET /v1/packages': async (_req, res) => systemPackages(opts.packages ?? null, res),
    'GET /v1/programs': async (_req, res) => listPrograms(programs, res),
    'POST /v1/programs': async (req, res) => startProgram(roots, programs, req, res),
    'POST /v1/programs/signal': async (req, res) => signalProgram(programs, req, res),
    'POST /v1/programs/stop': async (req, res) => stopProgram(programs, req, res),
    'POST /v1/programs/forget': async (req, res) => forgetProgram(programs, req, res),
    'POST /v1/programs/abandon': async (req, res) => abandonStart(programs, req, res),
    'GET /v1/programs/families': async (_req, res) => listFamilies(programs, res),
    'POST /v1/programs/stop-process': async (req, res) => stopFamilyProcess(programs, req, res),
    'POST /v1/programs/runnable': async (req, res) => runnablePaths(req, res),
    'POST /v1/run': async (req, res) => runProgram(roots, programs, req, res),
    'POST /v1/fs/zip': async (req, res) => zipFiles(roots, zips, req, res),
    'GET /v1/fs/zip-progress': async (_req, res, url) => zipProgress(zips, url, res),
  };

  const server = http.createServer((req, res) => {
    res.setHeader(WORKSPACE_PROTOCOL_HEADER, String(WORKSPACE_PROTOCOL));
    res.setHeader(WORKSPACE_BUILD_HEADER, opts.build);
    void handle(req, res).catch((err: unknown) => {
      const error = fromSystemError(err, 'Workspace service');
      if (error.kind === 'bad_token' && !res.headersSent)
        res.setHeader('www-authenticate', 'Bearer');
      sendError(res, error);
    });
  });

  /**
   * The token, then the protocol number: the same for plain requests and live connections. Forwarded addresses
   * carry the token in their own header, so the browser's `Authorization` stays the program's.
   */
  function checkCaller(req: http.IncomingMessage, forwarded = false): void {
    const auth = String(req.headers.authorization ?? '');
    const given = forwarded
      ? String(req.headers[WORKSPACE_TOKEN_HEADER] ?? '')
      : auth.startsWith('Bearer ')
        ? auth.slice('Bearer '.length)
        : '';
    if (!given || !constantTimeEqual(given, opts.token))
      throw new WorkspaceError('bad_token', 'Wrong or missing workspace token');
    const protocol = req.headers[WORKSPACE_PROTOCOL_HEADER];
    if (protocol !== String(WORKSPACE_PROTOCOL)) {
      throw new WorkspaceError(
        'version_mismatch',
        `The Workspace speaks protocol ${WORKSPACE_PROTOCOL}; this request asked for ${protocol ? String(protocol) : 'none'}`,
        { protocol: WORKSPACE_PROTOCOL, build: opts.build },
      );
    }
  }

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://workspace');
    // For Docker's health check: says only that the service is up, so it needs no token.
    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, { ok: true });
      return;
    }
    if (isForward(url.pathname)) {
      checkCaller(req, true);
      forwardRequest(req, res);
      return;
    }
    checkCaller(req);
    const route = routes[`${req.method} ${url.pathname}`];
    if (!route) {
      const known = Object.keys(routes).some((key) => key.endsWith(` ${url.pathname}`));
      throw new WorkspaceError(
        known ? 'bad_request' : 'not_found',
        `No ${req.method} ${url.pathname}`,
      );
    }
    await route(req, res, url);
  }

  /**
   * Every connection that left plain HTTP (a live connection, or one forwarded to a program's port for Preview or
   * dsh): the server no longer closes them itself, so a shutdown ends them here. An open Preview page held the
   * shutdown open until the browser closed it (review M2 recheck).
   */
  const upgraded = new Set<Duplex>();
  // A live connection to a program. A refusal is a plain HTTP answer with the same error body.
  server.on('upgrade', (req: http.IncomingMessage, socket: Duplex, head: Buffer) => {
    upgraded.add(socket);
    socket.once('close', () => upgraded.delete(socket));
    try {
      const url = new URL(req.url ?? '/', 'http://workspace');
      if (isForward(url.pathname)) {
        checkCaller(req, true);
        forwardUpgrade(req, socket, head, (err) => refuseUpgrade(socket, err, opts.build));
        return;
      }
      checkCaller(req);
      if (url.pathname === '/v1/programs/connect') sockets.open(req, socket, head, url);
      else if (url.pathname === '/v1/fs/watch') watches.open(req, socket, head, url);
      else throw new WorkspaceError('not_found', `No live connection at ${url.pathname}`);
    } catch (err) {
      refuseUpgrade(socket, fromSystemError(err, 'Workspace service'), opts.build);
    }
  });

  // Uploads stream through as they arrive from the browser, so a whole request may take long. Waiting for the
  // headers still has a limit, and a connection that goes quiet is closed (live connections excepted: the
  // WebSocket library turns that off for them).
  server.requestTimeout = 0;
  server.headersTimeout = 60_000;
  server.timeout = 10 * 60_000;

  return {
    server,
    programs,
    async shutdown(graceMs) {
      // Answers once every program and everything it started ended, or its forced stop had its time.
      await programs.stopAll(graceMs);
      const left = await programs.leftRunning();
      sockets.close();
      watches.close();
      programs.close();
      for (const socket of upgraded) socket.destroy();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      return left;
    },
  };
}

function refuseUpgrade(socket: Duplex, err: WorkspaceError, build: string): void {
  const body = JSON.stringify({ error: { kind: err.kind, message: err.message, ...err.extra } });
  const status = WORKSPACE_ERROR_STATUS[err.kind];
  socket.end(
    `HTTP/1.1 ${status} ${http.STATUS_CODES[status] ?? ''}\r\n` +
      `${WORKSPACE_PROTOCOL_HEADER}: ${WORKSPACE_PROTOCOL}\r\n` +
      `${WORKSPACE_BUILD_HEADER}: ${build}\r\n` +
      'content-type: application/json; charset=utf-8\r\n' +
      `content-length: ${Buffer.byteLength(body)}\r\n` +
      'connection: close\r\n\r\n' +
      body,
  );
}
