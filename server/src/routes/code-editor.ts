// Code Editor: read, save and search files.
// Every address here is behind the sign-in check: routes.ts puts auth.requireApiAuth in front of all of them
// (only sign-in status, sign-in and sign-out are open: PUBLIC_API_PATHS in auth.ts).
import type { Router } from 'express';
import { readProjectFile, searchInProjectFiles, writeProjectFile } from '../code-editor.js';
import { asyncRoute, paramStr, parseBoolParam, type RouteContext } from './context.js';

export function registerCodeEditorRoutes(router: Router, ctx: RouteContext): void {
  const { store, broadcast, getProjectOrThrow } = ctx;

  // ---- Code Editor endpoints ----
  router.get(
    '/projects/:id/fs/file',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const relPath = typeof req.query.path === 'string' ? req.query.path : '';
      const includeGitDiff = parseBoolParam(req.query.diff);
      const result = await readProjectFile(project.path, relPath, { includeGitDiff });
      res.json(result);
    }),
  );

  router.put(
    '/projects/:id/fs/file',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as Record<string, unknown>;
      const result = await writeProjectFile(project.path, {
        path: typeof body.path === 'string' ? body.path : '',
        content: typeof body.content === 'string' ? body.content : '',
        encoding: typeof body.encoding === 'string' ? (body.encoding as never) : undefined,
        eol: typeof body.eol === 'string' ? (body.eol as never) : undefined,
        expectedMtimeMs:
          typeof body.expectedMtimeMs === 'number' ? body.expectedMtimeMs : undefined,
        force: body.force === true,
      });
      if (result.conflict) {
        res.status(409).json(result);
        return;
      }
      broadcast({ type: 'fs_changed', projectId: project.id, paths: [result.path] });
      res.json(result);
    }),
  );

  router.get(
    '/projects/:id/fs/search',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      const result = await searchInProjectFiles(project.path, q, {
        matchCase: parseBoolParam(req.query.matchCase),
        wholeWord: parseBoolParam(req.query.wholeWord),
        regex: parseBoolParam(req.query.regex),
        showHidden:
          req.query.showHidden !== undefined
            ? parseBoolParam(req.query.showHidden)
            : store.getSettings().modules.fileExplorer.showHiddenFiles,
      });
      res.json(result);
    }),
  );
}
