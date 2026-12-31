// File Explorer and Files: folders, files, uploads into a project, downloads and transfers.
// Every address here is behind the sign-in check: routes.ts puts auth.requireApiAuth in front of all of them
// (only sign-in status, sign-in and sign-out are open: PUBLIC_API_PATHS in auth.ts).
import type { Request, Response, Router } from 'express';
import { pipeline } from 'node:stream/promises';
import fs from 'node:fs';
import path from 'node:path';
import {
  type FileTreeEntry,
  type NamedFilesResponse,
  WORKSPACE_ZIP_MAX_ITEMS,
  isTransferId,
  isZipSkipName,
  selectionZipNameFor,
  selectionZipTops,
  zipNameFor,
} from '@sink/shared';
import {
  copyProjectEntries,
  createProjectEntry,
  deleteProjectEntries,
  findProjectFiles,
  getVisibleGitMarks,
  listProjectDirectory,
  moveProjectEntries,
  readProjectDirectory,
  renameProjectEntry,
  saveUploadedProjectFiles,
} from '../file-explorer.js';
import { findNamedFiles } from '../named-files.js';
import { ProjectFiles, type InProject } from '../project-files.js';
import { StoreError } from '../store.js';
import { streamFile, streamZip, type ZipRoot } from '../transfers.js';
import type { WorkspaceReadResult } from '../workspace/client.js';
import { asyncRoute, paramStr, parseBoolParam, type RouteContext } from './context.js';

export function registerFileRoutes(router: Router, ctx: RouteContext): void {
  const {
    store,
    broadcast,
    transfers,
    filesRoots,
    filesRootOf,
    fsUpload,
    uploads,
    getFsRootOrThrow,
  } = ctx;

  // ---- File Explorer endpoints ----

  router.get(
    '/files/places',
    asyncRoute(async (_req, res) => {
      res.json({ places: await filesRoots.places() });
    }),
  );

  // Sink's private files can't be listed, read or changed through the Files Panel (SINK-WEB.md "Files Panel").
  router.use(
    '/projects/:id/fs',
    asyncRoute(async (req, _res, next) => {
      const root = filesRootOf(paramStr(req.params.id));
      if (!root) return next();
      const body = (req.body ?? {}) as Record<string, unknown>;
      const str = (v: unknown) => (typeof v === 'string' ? v : null);
      const toCheck: string[] = [];
      for (const v of [req.query.path, body.path, body.parentPath, body.targetDir]) {
        const s = str(v);
        if (s !== null) toCheck.push(s);
      }
      if (str(body.parentPath) !== null && str(body.name))
        toCheck.push(`${body.parentPath}/${body.name}`);
      if (str(body.path) !== null && str(body.newName))
        toCheck.push(`${path.posix.dirname(String(body.path))}/${body.newName}`);
      if (Array.isArray(body.paths))
        for (const p of body.paths) if (typeof p === 'string') toCheck.push(p);
      const queryPaths = req.query.paths;
      for (const p of Array.isArray(queryPaths) ? queryPaths : [queryPaths])
        if (typeof p === 'string') toCheck.push(p);
      await filesRoots.assertNotPrivate(root, ...toCheck);
      next();
    }),
  );

  router.get(
    '/projects/:id/fs/tree',
    asyncRoute(async (req, res) => {
      const project = getFsRootOrThrow(paramStr(req.params.id));
      const relPath = typeof req.query.path === 'string' ? req.query.path : '';
      const showHidden =
        req.query.showHidden !== undefined
          ? parseBoolParam(req.query.showHidden)
          : store.getSettings().modules.fileExplorer.showHiddenFiles;
      const root = filesRootOf(project.id);
      if (!root) {
        res.json(await listProjectDirectory(project.path, relPath, showHidden));
        return;
      }
      // Files Panel: private files left out; dates and where links lead added.
      const listed = await readProjectDirectory(project.path, relPath, showHidden);
      const hidden = await filesRoots.privateOf(
        root,
        listed.entries.map((e) => e.entry.path),
      );
      const shown = listed.entries.filter((_e, i) => !hidden[i]);
      const links = shown.filter((e) => e.symlink && !e.broken);
      const targets = await filesRoots.linkTargets(
        links.map((e) => listed.files.path(e.entry.path).absPath),
      );
      const linkOf = new Map(links.map((e, i) => [e.entry.path, targets[i] ?? 'outside']));
      const entries: FileTreeEntry[] = [];
      for (const e of shown) {
        let { mtimeMs } = e;
        // A link that leads nowhere: the link's own date.
        if (e.broken)
          mtimeMs = (await listed.files.stat(listed.files.path(e.entry.path)))?.mtimeMs ?? 0;
        entries.push({
          ...e.entry,
          mtimeMs,
          ...(e.symlink ? { link: linkOf.get(e.entry.path) ?? 'outside' } : {}),
        });
      }
      res.json({ path: listed.path, entries });
    }),
  );

  // The Chat's file names in code style. Projects only: the Files Panel's places have files that must not be told of.
  router.post(
    '/projects/:id/fs/named',
    asyncRoute(async (req, res) => {
      const project = ctx.getProjectOrThrow(paramStr(req.params.id));
      const names = (req.body as { names?: unknown } | undefined)?.names;
      if (!Array.isArray(names) || names.some((name) => typeof name !== 'string'))
        throw new StoreError('names must be a list of names', 400);
      const answer: NamedFilesResponse = {
        files: await findNamedFiles(project.path, names as string[]),
      };
      res.json(answer);
    }),
  );

  router.get(
    '/projects/:id/fs/find',
    asyncRoute(async (req, res) => {
      const project = getFsRootOrThrow(paramStr(req.params.id));
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      const showHidden =
        req.query.showHidden !== undefined
          ? parseBoolParam(req.query.showHidden)
          : store.getSettings().modules.fileExplorer.showHiddenFiles;
      const result = await findProjectFiles(project.path, q, showHidden);
      const root = filesRootOf(project.id);
      if (root) {
        const hidden = await filesRoots.privateOf(root, result.paths);
        result.paths = result.paths.filter((_p, i) => !hidden[i]);
      }
      res.json(result);
    }),
  );

  router.post(
    '/projects/:id/fs/marks',
    asyncRoute(async (req, res) => {
      const project = getFsRootOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { paths?: unknown };
      const paths = Array.isArray(body.paths)
        ? body.paths.filter((p): p is string => typeof p === 'string')
        : [];
      const result = await getVisibleGitMarks(project.path, paths);
      res.json(result);
    }),
  );

  router.post(
    '/projects/:id/fs/create',
    asyncRoute(async (req, res) => {
      const project = getFsRootOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { parentPath?: unknown; name?: unknown; kind?: unknown };
      const kind = body.kind === 'folder' ? 'folder' : body.kind === 'file' ? 'file' : null;
      if (!kind) throw new StoreError('kind must be "file" or "folder"', 400);
      const created = await createProjectEntry(
        project.path,
        typeof body.parentPath === 'string' ? body.parentPath : '',
        typeof body.name === 'string' ? body.name : '',
        kind,
      );
      broadcast({ type: 'fs_changed', projectId: project.id, paths: [created.path] });
      res.status(201).json(created);
    }),
  );

  router.post(
    '/projects/:id/fs/rename',
    asyncRoute(async (req, res) => {
      const project = getFsRootOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { path?: unknown; newName?: unknown };
      const renamed = await renameProjectEntry(
        project.path,
        typeof body.path === 'string' ? body.path : '',
        typeof body.newName === 'string' ? body.newName : '',
      );
      broadcast({
        type: 'fs_changed',
        projectId: project.id,
        paths: [renamed.oldPath, renamed.newPath],
      });
      res.json(renamed);
    }),
  );

  router.post(
    '/projects/:id/fs/move',
    asyncRoute(async (req, res) => {
      const project = getFsRootOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { paths?: unknown; targetDir?: unknown };
      const paths = Array.isArray(body.paths)
        ? body.paths.filter((p): p is string => typeof p === 'string')
        : [];
      const moves = await moveProjectEntries(
        project.path,
        paths,
        typeof body.targetDir === 'string' ? body.targetDir : '',
      );
      broadcast({
        type: 'fs_changed',
        projectId: project.id,
        paths: moves.flatMap((m) => [m.from, m.to]),
      });
      res.json({ moves });
    }),
  );

  router.post(
    '/projects/:id/fs/copy',
    asyncRoute(async (req, res) => {
      const project = getFsRootOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { paths?: unknown; targetDir?: unknown };
      const paths = Array.isArray(body.paths)
        ? body.paths.filter((p): p is string => typeof p === 'string')
        : [];
      const copies = await copyProjectEntries(
        project.path,
        paths,
        typeof body.targetDir === 'string' ? body.targetDir : '',
      );
      broadcast({
        type: 'fs_changed',
        projectId: project.id,
        paths: copies.map((c) => c.to),
      });
      res.json({ copies });
    }),
  );

  router.post(
    '/projects/:id/fs/delete',
    asyncRoute(async (req, res) => {
      const project = getFsRootOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { paths?: unknown };
      const paths = Array.isArray(body.paths)
        ? body.paths.filter((p): p is string => typeof p === 'string')
        : [];
      const deleted = await deleteProjectEntries(project.path, paths);
      broadcast({ type: 'fs_changed', projectId: project.id, paths: deleted });
      res.json({ deleted });
    }),
  );

  router.post(
    '/projects/:id/fs/upload',
    fsUpload.array('files'),
    asyncRoute(async (req, res) => {
      const uploaded = (req.files as Express.Multer.File[] | undefined) ?? [];
      try {
        const project = getFsRootOrThrow(paramStr(req.params.id));
        const body = (req.body ?? {}) as {
          targetDir?: unknown;
          relPaths?: unknown;
          emptyDirs?: unknown;
          batchId?: unknown;
          bundleId?: unknown;
        };
        const targetDir =
          typeof body.targetDir === 'string'
            ? body.targetDir
            : typeof req.query.targetDir === 'string'
              ? req.query.targetDir
              : '';
        const parseList = (raw: unknown): string[] => {
          if (typeof raw !== 'string' || !raw) return [];
          try {
            const list = JSON.parse(raw) as unknown;
            return Array.isArray(list) ? list.map((v) => (typeof v === 'string' ? v : '')) : [];
          } catch {
            throw new StoreError('Invalid file list', 400);
          }
        };
        // Paths inside the drop, in the same order as the files ("assets/img/a.png" for a dropped folder).
        const relPaths = parseList(body.relPaths);
        const emptyDirs = parseList(body.emptyDirs).filter(Boolean);
        const filesRoot = filesRootOf(project.id);
        if (filesRoot) {
          await filesRoots.assertNotPrivate(
            filesRoot,
            ...[...relPaths, ...emptyDirs, ...uploaded.map((f) => f.originalname)].map(
              (rel) => `${targetDir}/${rel}`,
            ),
          );
        }
        if (typeof body.batchId === 'string' && typeof body.bundleId === 'string') {
          // A bundle of small files from a resumable drop (SINK-WEB.md section 9): named with the rest of its drop.
          const files = uploaded.map((f, i) => ({
            originalName: f.originalname,
            relativePath: relPaths[i] || f.originalname,
            tempPath: f.path,
          }));
          res.status(201).json({
            files: await uploads.placeBundle(
              body.batchId,
              body.bundleId,
              project.id,
              targetDir,
              files,
            ),
          });
          return;
        }
        const saved = await saveUploadedProjectFiles(
          project.path,
          targetDir,
          uploaded.map((f, i) => ({
            originalName: f.originalname,
            relativePath: relPaths[i] || undefined,
            tempPath: f.path,
          })),
          emptyDirs,
        );
        broadcast({
          type: 'fs_changed',
          projectId: project.id,
          paths: saved.map((s) => s.path),
        });
        res.status(201).json({ files: saved });
      } finally {
        for (const f of uploaded) fs.rm(f.path, { force: true }, () => {});
      }
    }),
  );

  // SINK-WEB.md "Transfers": every download (and later upload) with its progress.
  router.get('/transfers', (_req, res) => {
    res.json({ transfers: transfers.list() });
  });

  router.post('/transfers/:transferId/cancel', (req, res) => {
    const id = paramStr(req.params.transferId);
    res.json({ canceled: transfers.cancel(id), transfers: transfers.list() });
  });

  router.delete('/transfers/:transferId', (req, res) => {
    transfers.clear(paramStr(req.params.transferId));
    res.json({ transfers: transfers.list() });
  });

  router.delete('/transfers', (_req, res) => {
    transfers.clearFinished();
    res.json({ transfers: transfers.list() });
  });

  // FILE-EXPLORER.md "Download as zip": the zip is made while it's sent, by the workspace service.
  router.get(
    '/projects/:id/fs/zip',
    asyncRoute(async (req, res) => {
      const project = getFsRootOrThrow(paramStr(req.params.id));
      const include = (typeof req.query.include === 'string' ? req.query.include.split(',') : [])
        .map((s) => s.trim())
        .filter(isZipSkipName);
      const rawPaths = (
        Array.isArray(req.query.paths) ? req.query.paths : [req.query.paths]
      ).filter((p): p is string => typeof p === 'string');
      const files = await ProjectFiles.open(project.path);
      let items: ZipRoot[];
      let relPosix: string;
      let zipName: string;
      if (rawPaths.length > 0) {
        // A selection: several files and folders in one zip, each under its path from the folder they share. An
        // item gone since it was chosen is counted as not readable, like a file that can't be read.
        if (rawPaths.length > WORKSPACE_ZIP_MAX_ITEMS)
          throw new StoreError('Too many items for one zip', 400);
        const picked = rawPaths.map((p) => files.path(p, { allowRoot: true }));
        if (picked.some((r) => r.relPosix === ''))
          throw new StoreError('Use Download project as zip for the whole project', 400);
        const { tops, shared } = selectionZipTops(picked.map((r) => r.relPosix));
        const sharedParts = shared ? shared.split('/') : [];
        relPosix = shared;
        items = tops.map((r) => ({
          abs: files.path(r).absPath,
          zip: r.split('/').slice(sharedParts.length).join('/'),
        }));
        zipName = selectionZipNameFor(project.name, relPosix, tops.length);
      } else {
        const relPath = typeof req.query.path === 'string' ? req.query.path : '';
        const dir = files.path(relPath, { allowRoot: true });
        await files.needFolder(dir, 'Only a folder can be downloaded as zip');
        items = [{ abs: dir.absPath, zip: path.posix.basename(dir.absPath) }];
        relPosix = dir.relPosix;
        zipName = zipNameFor(project.name, dir.relPosix);
      }
      const rawId = typeof req.query.transferId === 'string' ? req.query.transferId : null;
      const transferId = rawId && isTransferId(rawId) ? rawId : null;
      if (transferId && transfers.isRetired(transferId)) {
        throw new StoreError('This download was canceled', 410);
      }
      if (transferId) {
        transfers.start({
          id: transferId,
          kind: 'download',
          name: zipName,
          projectId: project.id,
          path: relPosix,
          ...(rawPaths.length > 0 ? { paths: [...rawPaths] } : {}),
          zip: true,
          include,
          bytesTotal: null,
        });
      }
      await streamZip({
        res,
        registry: transfers,
        transferId,
        within: files.rootReal,
        items,
        zipName,
        include,
        ...(filesRootOf(project.id) ? { privateFiles: filesRoots.privateFiles() } : {}),
      });
    }),
  );

  router.get(
    '/projects/:id/fs/download',
    asyncRoute(async (req, res) => {
      const project = getFsRootOrThrow(paramStr(req.params.id));
      const relPath = typeof req.query.path === 'string' ? req.query.path : '';
      const files = await ProjectFiles.open(project.path);
      const file = files.path(relPath);
      const { kind } = await files.need(file);
      if (kind === 'directory') {
        throw new StoreError('Cannot download a folder', 400);
      }
      const filename = path.posix.basename(file.relPosix);
      // A download started from the Transfers flow reports its progress.
      const transferId = typeof req.query.transferId === 'string' ? req.query.transferId : null;
      if (transferId && isTransferId(transferId)) {
        if (transfers.isRetired(transferId))
          throw new StoreError('This download was canceled', 410);
        const read = await readFromWorkspace(files, file);
        transfers.start({
          id: transferId,
          kind: 'download',
          name: filename,
          projectId: project.id,
          path: file.relPosix,
          zip: false,
          include: [],
          bytesTotal: read.size,
        });
        await streamFile({
          res,
          registry: transfers,
          transferId,
          body: read.body,
          filename,
          size: read.size,
        });
        return;
      }
      const encodedName = encodeURIComponent(filename);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${filename.replace(/["\\\r\n]/g, '_')}"; filename*=UTF-8''${encodedName}`,
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.type(path.posix.extname(filename) || 'application/octet-stream');
      await sendFromWorkspace(req, res, files, file);
    }),
  );

  router.get(
    '/projects/:id/fs/raw',
    asyncRoute(async (req, res) => {
      const project = getFsRootOrThrow(paramStr(req.params.id));
      const relPath = typeof req.query.path === 'string' ? req.query.path : '';
      const files = await ProjectFiles.open(project.path);
      const file = files.path(relPath);
      const { kind } = await files.need(file);
      if (kind === 'directory') {
        throw new StoreError('Cannot preview a folder', 400);
      }
      const ext = path.posix.extname(file.relPosix).toLowerCase();
      // Never serve active HTML/JS inline on Sink's origin (SINK-46); Preview renders HTML in a sandboxed srcDoc iframe
      const safeMime: Record<string, string> = {
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.gif': 'image/gif',
        '.webp': 'image/webp',
        '.bmp': 'image/bmp',
        '.ico': 'image/x-icon',
        '.avif': 'image/avif',
        '.pdf': 'application/pdf',
        '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      };
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      // Audit finding 16: a file opened from here (a PDF in its frame) runs as if from nowhere, never as Sink's own
      // page: no access to Sink's sign-in or its addresses, even if a viewer ran the file's scripts.
      res.setHeader('Content-Security-Policy', 'sandbox');
      res.setHeader('Content-Type', safeMime[ext] ?? 'application/octet-stream');
      await sendFromWorkspace(req, res, files, file);
    }),
  );
}

/** A file's bytes from the workspace service, inside the project. */
async function readFromWorkspace(
  files: ProjectFiles,
  file: InProject,
  range?: { start: number; end?: number },
): Promise<WorkspaceReadResult> {
  try {
    return await files.client.read(file.absPath, {
      within: files.rootReal,
      ...(range ? { range } : {}),
    });
  } catch (err) {
    throw files.error(err, [file]);
  }
}

/** One `bytes=` range of a request (RFC 9110, section 14.1.2); several ranges get the whole file, as allowed. */
function requestedRange(
  header: string | undefined,
): { start: number; end?: number } | 'suffix' | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '');
  if (!m || (!m[1] && !m[2])) return null;
  if (!m[1]) return 'suffix';
  const start = Number(m[1]);
  const end = m[2] ? Number(m[2]) : undefined;
  if (end !== undefined && end < start) return null;
  return { start, ...(end !== undefined ? { end } : {}) };
}

/**
 * Sends a file from the workspace service as a web answer, as a static file server does: its size, its date, and a
 * part of it when the browser asks for one (a PDF viewer reads a big file in parts).
 */
async function sendFromWorkspace(
  req: Request,
  res: Response,
  files: ProjectFiles,
  file: InProject,
): Promise<void> {
  let range = requestedRange(req.headers.range);
  if (range === 'suffix') {
    // "The last N bytes": the size is needed first.
    const size = (await readFromWorkspace(files, file, { start: 0, end: 0 })).size;
    const n = Number(/^bytes=-(\d+)$/.exec(req.headers.range!.trim())![1]);
    range = n === 0 ? { start: size } : { start: Math.max(0, size - n) };
  }
  const read = await readFromWorkspace(files, file, range ?? undefined);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Last-Modified', new Date(read.mtimeMs).toUTCString());
  if (range && read.status === 206 && range.start >= read.size) {
    read.body.destroy();
    res.status(416).setHeader('Content-Range', `bytes */${read.size}`).end();
    return;
  }
  if (read.status === 206 && range) {
    const end = Math.min(range.end ?? read.size - 1, read.size - 1);
    res.status(206);
    res.setHeader('Content-Range', `bytes ${range.start}-${end}/${read.size}`);
    res.setHeader('Content-Length', String(end - range.start + 1));
  } else {
    res.setHeader('Content-Length', String(read.size));
  }
  if (req.method === 'HEAD') {
    read.body.destroy();
    res.end();
    return;
  }
  res.on('close', () => {
    if (!res.writableFinished) read.body.destroy();
  });
  try {
    await pipeline(read.body, res);
  } catch {
    // The browser went away, or the Workspace stopped sending: the answer is cut, as with any file server.
    res.destroy();
  }
}
