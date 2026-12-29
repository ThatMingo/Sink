// Settings → Network: which addresses the internet gateway lets agents reach (internet-gateway.ts).
// Behind the sign-in check like everything here, and never on the network the agents are on (two-boxes.ts).
import type { NetworkStatus } from '@sink/shared';
import type { Router } from 'express';
import { StoreError } from '../store.js';
import { asyncRoute, type RouteContext } from './context.js';

/** Without an internet gateway of Sink's own (a Mac without Docker), agents have the computer's normal network. */
const UNMANAGED: NetworkStatus = {
  managed: false,
  running: false,
  problem: null,
  allowed: [],
  hostAddresses: [],
};

export function registerNetworkRoutes(router: Router, { networkWall }: RouteContext): void {
  router.get(
    '/network',
    asyncRoute((_req, res) => {
      res.json(networkWall?.status() ?? UNMANAGED);
    }),
  );

  router.put(
    '/network',
    asyncRoute(async (req, res) => {
      if (!networkWall) throw new StoreError('Sink has no internet gateway here', 404);
      res.json(await networkWall.setAllowed((req.body as { allowed?: unknown } | null)?.allowed));
    }),
  );
}
