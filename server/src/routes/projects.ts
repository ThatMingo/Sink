// Projects: list, add, change, remove, search.
// Every address here is behind the sign-in check: routes.ts puts auth.requireApiAuth in front of all of them
// (only sign-in status, sign-in and sign-out are open: PUBLIC_API_PATHS in auth.ts).
import type { ImportChatsRequest, ImportChatsResponse } from '@sink/shared';
import type { Router } from 'express';
import { StoreError } from '../store.js';
import { asyncRoute, paramStr, parseBoolParam, type RouteContext } from './context.js';

export function registerProjectRoutes(router: Router, ctx: RouteContext): void {
  const { store, sessionManager, broadcast, chatImports } = ctx;

  // ==========================================================================
  // Projects (Note: /browse and /reorder MUST come before /:id)
  // ==========================================================================

  router.get(
    '/projects',
    asyncRoute(async (_req, res) => {
      await store.refreshProjectFolders();
      res.json({ projects: store.listProjects() });
    }),
  );

  router.get(
    '/projects/browse',
    asyncRoute(async (req, res) => {
      const target = typeof req.query.path === 'string' ? req.query.path : undefined;
      const result = await store.browseFolders(target);
      res.json(result);
    }),
  );

  router.patch(
    '/projects/reorder',
    asyncRoute((req, res) => {
      const projectIds = (req.body as { projectIds?: unknown })?.projectIds;
      if (!Array.isArray(projectIds) || !projectIds.every((id) => typeof id === 'string')) {
        throw new StoreError('projectIds must be an array of strings', 400);
      }
      const projects = store.reorderProjects(projectIds);
      broadcast({ type: 'projects_updated', projects });
      res.json({ projects });
    }),
  );

  router.post(
    '/projects',
    asyncRoute(async (req, res) => {
      const body = (req.body ?? {}) as {
        mode?: 'new' | 'open';
        name?: string;
        relativePath?: string;
        parentPath?: string;
        path?: string;
      };

      const mode =
        body.mode ??
        (typeof body.name === 'string' && body.name.trim()
          ? 'new'
          : typeof body.path === 'string' || typeof body.relativePath === 'string'
            ? 'open'
            : undefined);

      if (mode === 'new') {
        if (typeof body.name !== 'string' || !body.name.trim()) {
          throw new StoreError('Project name is required', 400);
        }
        const parent = body.relativePath ?? body.parentPath;
        const project = await store.createNewProject(body.name, parent);
        const projects = store.listProjects();
        broadcast({ type: 'projects_updated', projects });
        void sessionManager.refreshProjectSessions(project.id);
        res.status(201).json({ project, projects });
        return;
      }

      if (mode === 'open') {
        const folderPath = body.relativePath ?? body.path ?? '';
        const { project, alreadyExisted } = await store.openExistingProject(folderPath);
        const projects = store.listProjects();
        broadcast({ type: 'projects_updated', projects });
        // Discover past external sessions for this folder without spawning long-lived processes
        await Promise.race([
          sessionManager.refreshProjectSessions(project.id),
          new Promise<void>((resolve) => setTimeout(resolve, 2500)),
        ]);
        res.status(alreadyExisted ? 200 : 201).json({ project, projects, alreadyExisted });
        return;
      }

      throw new StoreError('Invalid project creation request (expected mode "new" or "open")', 400);
    }),
  );

  // The files came up before, through the uploads (their `importId`).
  router.post(
    '/projects/:id/import-chats',
    asyncRoute(async (req, res) => {
      const { harnessId, importId } = (req.body ?? {}) as Partial<ImportChatsRequest>;
      if (typeof harnessId !== 'string' || !sessionManager.hasHarness(harnessId))
        throw new StoreError('Choose a harness', 400);
      if (typeof importId !== 'string') throw new StoreError('Invalid import', 400);
      const chats = await chatImports.use(importId, (files) =>
        sessionManager.importChats(paramStr(req.params.id), harnessId, files),
      );
      const answer: ImportChatsResponse = { chats };
      res.json(answer);
    }),
  );

  router.patch(
    '/projects/:id/icon',
    asyncRoute((req, res) => {
      const icon = (req.body as { icon?: unknown } | undefined)?.icon;
      if (icon !== null && typeof icon !== 'string')
        throw new StoreError('icon must be an image or null', 400);
      const project = store.setProjectIcon(paramStr(req.params.id), icon);
      broadcast({ type: 'projects_updated', projects: store.listProjects() });
      res.json({ project });
    }),
  );

  router.patch(
    '/projects/:id/dsh',
    asyncRoute((req, res) => {
      const opened = req.body?.opened;
      if (typeof opened !== 'boolean') throw new StoreError('opened must be true or false', 400);
      const project = store.setProjectDshOpened(paramStr(req.params.id), opened);
      broadcast({ type: 'projects_updated', projects: store.listProjects() });
      res.json({ project });
    }),
  );

  router.delete(
    '/projects/:id',
    asyncRoute(async (req, res) => {
      const projectId = paramStr(req.params.id);
      const deleteSinkData =
        req.query.deleteSinkData !== undefined
          ? parseBoolParam(req.query.deleteSinkData)
          : parseBoolParam((req.body as { deleteSinkData?: unknown })?.deleteSinkData);

      const projects = await sessionManager.removeProject(projectId, deleteSinkData);
      ctx.agentRemotes.remove(projectId);
      // Only after the project is off the list: a removal that was refused stops nothing.
      ctx.terminalManager?.closeProjectShells(projectId);
      ctx.processRunner?.removeProject(projectId);
      res.json({ ok: true, projects });
    }),
  );

  router.get(
    '/projects/:id/files',
    asyncRoute(async (req, res) => {
      const query = typeof req.query.q === 'string' ? req.query.q : '';
      const result = await store.searchProjectFiles(paramStr(req.params.id), query);
      res.json(result);
    }),
  );
}
