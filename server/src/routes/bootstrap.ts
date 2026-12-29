// What the screen loads first.
// Every address here is behind the sign-in check: routes.ts puts auth.requireApiAuth in front of all of them
// (only sign-in status, sign-in and sign-out are open: PUBLIC_API_PATHS in auth.ts).
import type { Router } from 'express';
import type { BootstrapResponse } from '@sink/shared';
import { asyncRoute, type RouteContext } from './context.js';

export function registerBootstrapRoutes(router: Router, ctx: RouteContext): void {
  const { store, sessionManager } = ctx;

  // ==========================================================================
  // Bootstrap
  // ==========================================================================

  // Only what Sink already knows, so the screen never waits for the agents' box to start.
  router.get(
    '/bootstrap',
    asyncRoute(async (req, res) => {
      const user = req.user!;

      const { layout, layoutWasCorrupt } = store.getLayoutForBootstrap(user.username);
      const payload: BootstrapResponse = {
        user,
        projects: store.listProjects(),
        sessions: store.listSessions(),
        activeTurns: sessionManager.listActiveTurns(),
        harnesses: sessionManager.getHarnessStatuses(),
        capabilities: store.getAllCapabilities(),
        pendingApprovals: sessionManager.listPendingApprovals(),
        settings: store.getSettings(),
        layout,
        ...(layoutWasCorrupt ? { layoutWasCorrupt: true } : {}),
        ...(store.getDataWarnings().length > 0 ? { dataWarnings: store.getDataWarnings() } : {}),
        blankDrafts: store.getBlankDrafts(),
        themes: store.listThemes(),
        ...(ctx.packageRequests ? { packageQuestions: ctx.packageRequests.questions() } : {}),
        ...(ctx.settingRequests ? { settingAsks: ctx.settingRequests.asks() } : {}),
        ...(ctx.agentsBox ? { agentsBox: ctx.agentsBox.status() } : {}),
      };
      res.json(payload);
    }),
  );

  // The slow half: looks at the project folders and asks every harness for its sessions. The screen asks for it once
  // it shows, and gets the lists back here: a change sent over the live connection could come before that is open.
  router.post(
    '/bootstrap/look-again',
    asyncRoute(async (_req, res) => {
      await sessionManager.refreshAllProjectsSessions();
      const lists: Pick<BootstrapResponse, 'projects' | 'sessions'> = {
        projects: store.listProjects(),
        sessions: store.listSessions(),
      };
      res.json(lists);
    }),
  );
}
