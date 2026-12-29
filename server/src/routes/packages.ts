// Settings → Workspace: the system packages the agents' box keeps installed (system-packages.ts),
// the questions `sink-install` asks outside a chat, and Restart Workspace
// (agents-box.ts).
// Behind the sign-in check like everything here, and never on the network the agents are on (two-boxes.ts).
import type { SystemPackagesStatus } from '@sink/shared';
import type { Router } from 'express';
import { StoreError } from '../store.js';
import { asyncRoute, type RouteContext } from './context.js';

/** Without an agents' box of their own (a Mac without Docker) there is nothing Sink could install in. */
const UNMANAGED: SystemPackagesStatus = {
  managed: false,
  problem: null,
  packages: [],
  byHand: [],
};

export function registerPackageRoutes(
  router: Router,
  { systemPackages, packageRequests, agentsBox }: RouteContext,
): void {
  router.get(
    '/system-packages',
    asyncRoute(async (_req, res) => {
      res.json((await systemPackages?.status()) ?? UNMANAGED);
    }),
  );

  for (const action of ['add', 'remove', 'retry'] as const)
    router.post(
      `/system-packages/${action}`,
      asyncRoute(async (req, res) => {
        if (!systemPackages) throw new StoreError('Sink has no agents’ box of its own here', 404);
        systemPackages[action]((req.body as { name?: unknown } | null)?.name);
        res.json(await systemPackages.status());
      }),
    );

  // A program asked for in the Terminal (package-requests.ts). One asked for in a chat is answered as an approval there.
  router.post('/package-questions/:id', (req, res) => {
    const allow = (req.body as { allow?: unknown } | null)?.allow;
    if (typeof allow !== 'boolean') throw new StoreError('allow must be true or false', 400);
    if (!packageRequests?.answer(req.params.id, allow))
      throw new StoreError('This question is answered already', 409);
    res.json({ ok: true });
  });

  router.post('/workspace/restart', (_req, res) => {
    if (!agentsBox) throw new StoreError('Sink has no agents’ box of its own here', 404);
    agentsBox.restart();
    res.json(agentsBox.status());
  });
}
