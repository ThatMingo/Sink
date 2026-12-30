// Usage, Storage, Diagnostics, and whether a newer Sink is released.
// Every address here is behind the sign-in check: routes.ts puts auth.requireApiAuth in front of all of them
// (only sign-in status, sign-in and sign-out are open: PUBLIC_API_PATHS in auth.ts).
import type { Router } from 'express';
import { buildStorageReport, deleteStorageItem } from '../storage.js';
import { StoreError } from '../store.js';
import {
  type HarnessId,
  type PlanLimitsCheck,
  type ProviderPlanCheck,
  type UpdateStatus,
  type WhatsNew,
  showsHarness,
} from '@sink/shared';
import { buildUsageSummary, type UsageSignIn } from '../usage.js';
import { asyncRoute, type RouteContext } from './context.js';

export function registerSystemRoutes(router: Router, ctx: RouteContext): void {
  const { config, store, sessionManager, broadcast, worktreeStore, providerPlanUsage } = ctx;

  // ==========================================================================
  // Usage (Step 6 — passive harness data, and what providers' services say of their plans)
  // ==========================================================================

  // Each harness that has a sign-in of its own: whose plan it is, and who is signed in now.
  const signIns = (): UsageSignIn[] =>
    sessionManager.getHarnessStatuses().flatMap((h) => {
      const signIn = sessionManager.connectors[h.id]?.signIn;
      // The plan of a harness that isn't installed shows again once it is.
      if (!signIn || !showsHarness(h)) return [];
      return [
        {
          harnessId: h.id,
          service: signIn.service ?? sessionManager.harnessName(h.id),
          account: sessionManager.signIns.account(h.id),
        },
      ];
    });
  const summary = (checked?: {
    harnesses: Partial<Record<HarnessId, PlanLimitsCheck>>;
    providers: Record<string, ProviderPlanCheck>;
  }) =>
    buildUsageSummary({
      store,
      harnesses: sessionManager.getHarnessStatuses(),
      reported: sessionManager.reportedLimits,
      tokens: sessionManager.tokenUsage,
      planUsage: providerPlanUsage,
      signIns: signIns(),
      ...(checked ? { checked: checked.harnesses, checkedProviders: checked.providers } : {}),
    });

  router.get(
    '/usage',
    asyncRoute(async (_req, res) => {
      res.json(summary());
    }),
  );

  // The Usage Panel opened, or its Refresh was pressed: running chats and the providers' services are asked where
  // their plans' limits stand (LAYOUT.md "Usage"; never on a timer, and no chat is started for it).
  router.post(
    '/usage/refresh',
    asyncRoute(async (_req, res) => {
      const [harnesses, providers] = await Promise.all([
        sessionManager.planLimits.ask(),
        providerPlanUsage.ask(),
      ]);
      res.json(summary({ harnesses, providers }));
    }),
  );

  // ==========================================================================
  // Settings → Storage (SETTINGS.md "Storage"): sizes only while the section asks
  // ==========================================================================

  router.get(
    '/updates',
    asyncRoute(async (_req, res) => {
      const none: UpdateStatus = { version: config.sinkVersion, canCheck: false, newer: null };
      res.json((await ctx.updates?.status()) ?? none);
    }),
  );

  router.get('/whats-new', (_req, res) => {
    const none: WhatsNew = { version: config.sinkVersion, notes: [], unseen: 0 };
    res.json(ctx.whatsNew?.status() ?? none);
  });

  router.post('/whats-new/seen', (_req, res) => {
    ctx.whatsNew?.markSeen();
    res.json({ ok: true });
  });

  router.get(
    '/storage',
    asyncRoute(async (_req, res) => {
      res.json(await buildStorageReport({ config, store, sessionManager, worktreeStore }));
    }),
  );

  router.post(
    '/storage/delete',
    asyncRoute(async (req, res) => {
      const body = (req.body ?? {}) as { id?: unknown };
      const id = typeof body.id === 'string' ? body.id : '';
      if (!id) throw new StoreError('Choose what to delete', 400);
      const result = await deleteStorageItem({ config, store, sessionManager, worktreeStore }, id);
      for (const session of result.updatedSessions) broadcast({ type: 'session_updated', session });
      for (const sessionId of result.removedSessionIds) {
        broadcast({ type: 'session_deleted', sessionId, projectId: id.split(':')[1] ?? '' });
      }
      if (id.startsWith('worktree:')) {
        const projectId = id.split(':')[1];
        if (projectId && projectId !== 'removed') broadcast({ type: 'git_changed', projectId });
      }
      if (result.problem) throw new StoreError(result.problem, 500);
      res.json({
        ok: true,
        report: await buildStorageReport({ config, store, sessionManager, worktreeStore }),
      });
    }),
  );

  // ==========================================================================
  // Diagnostics
  // ==========================================================================

  router.get(
    '/diagnostics',
    asyncRoute((_req, res) => {
      res.json(sessionManager.getDiagnosticsReport());
    }),
  );
}
