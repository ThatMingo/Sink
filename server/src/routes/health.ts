// Whether this Sink can do its work, for Docker's health check (compose.playground.yaml, Dockerfile).
// Open without signing in (PUBLIC_API_PATHS in auth.ts), so it says only yes or no: why not is in Sink's log.
import type { Router } from 'express';
import { healthy } from '../workspace/host.js';
import { asyncRoute, type RouteContext } from './context.js';

export function registerHealthRoutes(router: Router, _ctx: RouteContext): void {
  // In two boxes this is Core's own health only; the Workspace box has its own check (workspace/host.ts, `healthy`).
  // In one box: healthy only while the Workspace service answers Sink, within 3 s. It runs only in its own control group where
  // Sink needs one (`SINK_WORKSPACE_CONTAINMENT=required` in the image), so an old compose file, a Docker older than
  // 29 or a Linux without usable control groups v2 makes the container unhealthy instead of a web page that can't
  // start anything (finding 17 of the Stop and M3 review); so does a Workspace that started and then froze (GPT's
  // re-check).
  router.get(
    '/health',
    asyncRoute(async (_req, res) => {
      const ok = await healthy();
      res.setHeader('Cache-Control', 'no-store');
      res.status(ok ? 200 : 503).json(ok ? { ok: true } : { ok: false, workspace: 'not running' });
    }),
  );
}
