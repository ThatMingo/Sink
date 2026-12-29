// Every web address under /api. Each group lives in its own file in routes/, registered here in the order the
// addresses are checked (the first match wins).
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import { compressJson } from './compress-json.js';
import { redactSecrets } from './config.js';
import { StoreError } from './store.js';
import { isWorkspaceAway } from './workspace/errors.js';
import { failedForAwayBox } from './workspace/host.js';
import { AGENTS_BOX_AWAY } from '@sink/shared';
import { ProviderSettingsError } from './provider-settings.js';
import {
  asyncRoute,
  createRouteContext,
  paramStr,
  type RouteDependencies,
} from './routes/context.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerBootstrapRoutes } from './routes/bootstrap.js';
import { registerProjectRoutes } from './routes/projects.js';
import { registerFileRoutes } from './routes/files.js';
import { registerCodeEditorRoutes } from './routes/code-editor.js';
import { registerGitRoutes } from './routes/git.js';
import { registerSessionRoutes } from './routes/sessions.js';
import { registerHarnessRoutes } from './routes/harnesses.js';
import { registerSettingsRoutes } from './routes/settings.js';
import { registerProviderRoutes } from './routes/providers.js';
import { registerProcessRoutes } from './routes/processes.js';
import { whyNotSaved } from './save-later.js';
import { registerSystemRoutes } from './routes/system.js';
import { registerNetworkRoutes } from './routes/network.js';
import { registerPackageRoutes } from './routes/packages.js';

export {
  buildAttachmentResponseHeaders,
  getClientIp,
  type RouteDependencies,
} from './routes/context.js';

export function createApiRouter(deps: RouteDependencies): Router {
  const ctx = createRouteContext(deps);
  const { auth, config, store, uploads, filesRoots, filesRootOf, getFsRootOrThrow } = ctx;
  const router = express.Router();

  // Protect all /api/* routes except /api/health, /api/auth/status, /api/auth/login, /api/auth/logout
  router.use(compressJson);
  router.use(auth.requireApiAuth);

  // SINK-WEB.md section 9: resumable uploads (tus), and finishing a batch of them.
  router.all(/^\/uploads(\/[^/]+)?$/, (req, res, next) => {
    // tus reads the full address; this router only sees the part after /api.
    req.url = req.originalUrl;
    uploads.handle(req, res).catch(next);
  });
  router.post(
    '/upload-batches/:batchId/finish',
    asyncRoute(async (req, res) => {
      const body = (req.body ?? {}) as {
        projectId?: unknown;
        targetDir?: unknown;
        emptyDirs?: unknown;
      };
      const projectId = typeof body.projectId === 'string' ? body.projectId : '';
      // A project, or a Files Panel root (Projects, Storage): the same places a drop can go (audit finding 15).
      getFsRootOrThrow(projectId);
      const targetDir = typeof body.targetDir === 'string' ? body.targetDir : '';
      const emptyDirs = Array.isArray(body.emptyDirs)
        ? body.emptyDirs.filter((d): d is string => typeof d === 'string' && d.length > 0)
        : [];
      // Never make folders inside Sink's private files, as for the files of the same drop.
      const filesRoot = filesRootOf(projectId);
      if (filesRoot) {
        await filesRoots.assertNotPrivate(
          filesRoot,
          targetDir,
          ...emptyDirs.map((dir) => `${targetDir}/${dir}`),
        );
      }
      res.json({
        folders: await uploads.finishBatch(
          paramStr(req.params.batchId),
          projectId,
          targetDir,
          emptyDirs,
        ),
      });
    }),
  );

  // Every group of addresses, in the order they are checked.
  registerHealthRoutes(router, ctx);
  registerAuthRoutes(router, ctx);
  registerBootstrapRoutes(router, ctx);
  registerProjectRoutes(router, ctx);
  registerFileRoutes(router, ctx);
  registerCodeEditorRoutes(router, ctx);
  registerGitRoutes(router, ctx);
  registerSessionRoutes(router, ctx);
  registerHarnessRoutes(router, ctx);
  registerSettingsRoutes(router, ctx);
  registerProviderRoutes(router, ctx);
  registerProcessRoutes(router, ctx);
  registerSystemRoutes(router, ctx);
  registerNetworkRoutes(router, ctx);
  registerPackageRoutes(router, ctx);

  // Unknown API route -> 404 JSON
  router.use((_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  // Centralized error handler (never leaks secrets)
  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    // The agents' box is away: the screen shows that already, and loads again once it is back.
    const status = err instanceof StoreError ? err.statusCode : isWorkspaceAway(err) ? 503 : 0;
    if (status === 503 && failedForAwayBox(err)) {
      const error = err instanceof Error ? err.message : String(err);
      res.status(503).json({ error: redactSecrets(error, config), code: AGENTS_BOX_AWAY });
      return;
    }
    if (err instanceof StoreError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    if (err instanceof ProviderSettingsError) {
      res
        .status(err.status)
        .json({ error: err.message, ...(err.code ? { code: err.code } : {}), ...err.extra });
      return;
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeMsg = redactSecrets(rawMsg, config);
    store.recordError('api', safeMsg);
    const why = whyNotSaved(err);
    if (why) {
      res.status(507).json({ error: `Sink couldn't save this, because ${why}.` });
      return;
    }
    res.status(500).json({ error: 'Internal server error' });
  });

  return router;
}
