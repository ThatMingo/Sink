// What the web address groups share: the server's parts (RouteDependencies), the helpers made once per router
// (createRouteContext), and small helpers for reading requests.
import fs from 'node:fs';
import path from 'node:path';
import { FILES_ROOT_PREFIX } from '@sink/shared';
import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import type { AgentsBox } from '../agents-box.js';
import type { AuthenticatedRequest, AuthService } from '../auth.js';
import type { SinkConfig } from '../config.js';
import { createFilesRoots } from '../files-roots.js';
import { WorktreeMetadataStore } from '../git-worktrees.js';
import { AgentGit } from '../agent-git.js';
import { workspaceThere } from '../workspace/host.js';
import { setCommitter } from '../agents/committer.js';
import { AgentRemotes, fits, type AgentRemote } from '../agent-remotes.js';
import { linkPushedBranch, listGitRemotes } from '../git-panel.js';
import { GitHubAppFile, gitHubConfiguration, githubRepository, GitHubService } from '../github.js';
import type { NetworkWall } from '../internet-gateway.js';
import type { LiteLLMManager } from '../litellm.js';
import type { PhonePush } from '../phone-push.js';
import type { ProcessRunnerManager } from '../process-runner.js';
import type { ProviderModels } from '../provider-models.js';
import type { BroadcastFn, SessionManager } from '../session-manager.js';
import { MAX_ATTACHMENT_BYTES, type SinkStore, StoreError } from '../store.js';
import type { PackageRequests } from '../package-requests.js';
import type { SettingRequests } from '../setting-requests.js';
import type { SystemPackages } from '../system-packages.js';
import type { TerminalManager } from '../terminal.js';
import type { UpdateCheck } from '../update-check.js';
import type { WhatsNewNotes } from '../whats-new.js';
import type { ProviderPlanUsage } from '../provider-plan-usage.js';
import { TransferRegistry } from '../transfers.js';
import { isMessageId } from '../phone-message-ids.js';
import { ChatImports } from '../chat-imports.js';
import { createUploadManager } from '../uploads.js';

export interface RouteDependencies {
  config: SinkConfig;
  auth: AuthService;
  store: SinkStore;
  litellm: LiteLLMManager;
  sessionManager: SessionManager;
  terminalManager?: TerminalManager;
  processRunner?: ProcessRunnerManager;
  networkWall?: NetworkWall | null;
  systemPackages?: SystemPackages | null;
  packageRequests?: PackageRequests | null;
  settingRequests?: SettingRequests | null;
  agentsBox?: AgentsBox | null;
  updates?: UpdateCheck;
  whatsNew?: WhatsNewNotes;
  broadcast: BroadcastFn;
  /** Ends sign-ins: their cookies, open connections and phone alerts. Returns how many were live. */
  endLogins: (ids: string[]) => number;
  phonePush: PhonePush;
  /** Each provider's checks and last model lists (Settings → Providers, the model picker). */
  providerModels: ProviderModels;
  /** What providers' services say of their plans (the Usage Panel; asked only when it opens or Refresh). */
  providerPlanUsage: ProviderPlanUsage;
  /** Starts dsh's own page when needed and answers where it's shown. `secure`: Sink's page came over HTTPS. */
  openDsh: (host: string, secure: boolean) => Promise<string>;
  /** The address Preview's frame loads for a page on Sink's own machine. `secure`: Sink's page came over HTTPS. */
  openPreview: (host: string, secure: boolean, port: number, pagePath: string) => string;
}

export type AsyncHandler = (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
) => Promise<void> | void;

export function readPhoneMessageId(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !isMessageId(value)) {
    throw new StoreError('Invalid message ID', 400);
  }
  return value;
}

export function asyncRoute(fn: AsyncHandler) {
  return (req: Request, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req as AuthenticatedRequest, res, next)).catch(next);
  };
}

/**
 * Extracts the client IP for login rate limiting (SINK-58).
 * Never trusts caller-supplied X-Forwarded-For unless `trustProxy` is explicitly enabled.
 */
/** "45 seconds", "3 minutes": how long a wait is, in plain words. */
export function describeWait(seconds: number): string {
  if (seconds < 60) return seconds === 1 ? '1 second' : `${seconds} seconds`;
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1 ? '1 minute' : `${minutes} minutes`;
}

export function getClientIp(
  req: Pick<Request, 'headers' | 'ip' | 'socket'>,
  trustProxy = false,
): string {
  if (trustProxy) {
    if (req.ip) return req.ip;
  }
  return req.socket?.remoteAddress || 'unknown';
}

const SAFE_INLINE_ATTACHMENT_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'text/plain',
]);

/**
 * Formats an RFC 5987 / RFC 6266 safe Content-Disposition header value that never
 * throws ERR_INVALID_CHAR on Unicode filenames (SINK-65) and forces non-allowlisted
 * (e.g. HTML, SVG, JS) uploads to download as attachments (SINK-46).
 */
export function buildAttachmentResponseHeaders(
  filename: string,
  rawMimeType: string | undefined,
): {
  contentType: string;
  contentDisposition: string;
  contentSecurityPolicy: string;
} {
  const baseMime = (rawMimeType || 'application/octet-stream').split(';')[0].trim().toLowerCase();
  const isSafeInline = SAFE_INLINE_ATTACHMENT_MIMES.has(baseMime);
  const contentType = isSafeInline
    ? baseMime === 'text/plain'
      ? 'text/plain; charset=utf-8'
      : baseMime
    : 'application/octet-stream';
  const dispositionType = isSafeInline ? 'inline' : 'attachment';

  const cleanedName = (filename || 'attachment').replace(/[\r\n\0]/g, '_');
  const asciiFallback =
    cleanedName
      .replace(/[^\x20-\x7e]/g, '_')
      .replace(/["\\]/g, '_')
      .trim() || 'attachment';
  const encodedStar = encodeURIComponent(cleanedName).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

  return {
    contentType,
    contentDisposition: `${dispositionType}; filename="${asciiFallback}"; filename*=UTF-8''${encodedStar}`,
    contentSecurityPolicy: "default-src 'none'; sandbox; frame-ancestors 'self'",
  };
}

export function parseBoolParam(val: unknown): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    return val.toLowerCase() === 'true' || val === '1';
  }
  return false;
}

export function paramStr(val: string | string[] | undefined): string {
  if (Array.isArray(val)) return val[0] ?? '';
  return val ?? '';
}

/** What every group of web addresses works with: the server's parts, and the helpers made once per router. */
export function createRouteContext(deps: RouteDependencies) {
  const { config, store, broadcast } = deps;
  const github = new GitHubService(
    path.join(config.dataDir, 'github-logins'),
    gitHubConfiguration(),
    fetch,
    new GitHubAppFile(config.dataDir, (message) => store.recordError('github', message)),
  );

  // One at a time and in order, so the newest login decides.
  let naming = Promise.resolve();
  github.onLogins = () => {
    naming = naming
      .then(() => github.committer(Object.keys(config.users)))
      .then(async (who) => {
        if (await workspaceThere()) await setCommitter(config.dataDir, who);
      })
      .catch((err: unknown) => {
        const why = err instanceof Error ? err.message : String(err);
        store.recordError(
          'github',
          store.redact(`Commits don't have your GitHub name by themselves yet: ${why}`),
        );
      });
  };
  github.onLogins();

  const agentRemotes = new AgentRemotes(config.dataDir, (message) =>
    store.recordError('github', message),
  );
  const agentGit = new AgentGit({
    projectOf: (sessionId) => store.getSession(sessionId)?.projectId ?? null,
    agentRemotes: async (projectId, repository) => {
      const found: AgentRemote[] = [];
      for (const entry of agentRemotes.list(projectId ?? undefined)) {
        const project = entry.repository === repository && store.getProject(entry.projectId);
        if (!project) continue;
        const remotes = await listGitRemotes(project.path);
        if (remotes.some((remote) => fits(entry, remote))) found.push(entry);
      }
      return found;
    },
    remoteName: async (projectId, repository) => {
      const project = store.getProject(projectId);
      const remotes = project ? await listGitRemotes(project.path) : [];
      const of = (url: string) => githubRepository(url) === repository;
      return remotes.find((r) => of(r.fetchUrl) || of(r.pushUrl))?.name ?? null;
    },
    token: (username) => github.tokenForGit(username),
    onNewBranch: async (remote, branch, commit) => {
      const project = store.getProject(remote.projectId);
      if (project && (await linkPushedBranch(project.path, remote.name, branch, commit)))
        broadcast({ type: 'git_changed', projectId: project.id });
    },
    onError: (message) => store.recordError('agent-git', store.redact(message)),
  });
  deps.sessionManager.agentGit = agentGit;

  const transfers = new TransferRegistry();
  const filesRoots = createFilesRoots({
    projectsDir: config.projectsDir,
    dataDir: config.dataDir,
    storageDir: config.filesStorageDir,
  });
  const filesRootOf = (projectId: string) =>
    projectId.startsWith(FILES_ROOT_PREFIX)
      ? filesRoots.get(projectId.slice(FILES_ROOT_PREFIX.length))
      : undefined;

  const upload = multer({
    storage: multer.memoryStorage(),
    // Browsers send file names as UTF-8.
    defParamCharset: 'utf8',
    limits: {
      fileSize: MAX_ATTACHMENT_BYTES,
      files: 1,
    },
  });

  // Files dropped on File Explorer: any number, any size, streamed to disk (never held in memory),
  // then moved into the project (FILE-EXPLORER.md "Dropping files from Finder").
  const dropTempDir = path.join(config.dataDir, 'tmp', 'drops');
  // Left over from a drop cut short by a restart.
  fs.rmSync(dropTempDir, { recursive: true, force: true });
  const fsUpload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => {
        fs.mkdir(dropTempDir, { recursive: true }, (err) => cb(err ?? null, dropTempDir));
      },
    }),
    defParamCharset: 'utf8',
    limits: { fieldSize: 16 * 1024 * 1024 },
  });

  // SINK-WEB.md section 9: resumable uploads (tus). Pieces wait in the data folder until a file is whole.
  const chatImports = new ChatImports(path.join(config.dataDir, 'tmp', 'chat-imports'));
  const uploads = createUploadManager({
    chatImports,
    directory: path.join(config.dataDir, 'tmp', 'uploads'),
    getProject: (id) => filesRoots.asProject(id) ?? store.getProject(id) ?? undefined,
    isPrivate: async (id, rel) => {
      const root = filesRootOf(id);
      return root ? filesRoots.isPrivate(root, rel) : false;
    },
    onPlaced: (projectId, paths) => broadcast({ type: 'fs_changed', projectId, paths }),
  });

  const getProjectOrThrow = (projectId: string) => {
    const project = store.getProject(projectId);
    if (!project) throw new StoreError('Project not found', 404);
    return project;
  };
  // The Files Panel uses the same routes with "files:projects" or "files:storage" for the project id.
  const getFsRootOrThrow = (projectId: string) =>
    filesRoots.asProject(projectId) ?? getProjectOrThrow(projectId);

  const worktreeStore = new WorktreeMetadataStore(config.dataDir, store.reportDataProblem);

  return {
    ...deps,
    github,
    agentRemotes,
    transfers,
    filesRoots,
    filesRootOf,
    upload,
    fsUpload,
    uploads,
    chatImports,
    getProjectOrThrow,
    getFsRootOrThrow,
    worktreeStore,
  };
}

export type RouteContext = ReturnType<typeof createRouteContext>;
