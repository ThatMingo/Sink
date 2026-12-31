import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { FileStore } from '@tus/file-store';
import { EVENTS, Server as TusServer, type Upload } from '@tus/server';
import { isTransferId } from '@sink/shared';
import {
  newUploadBatchState,
  saveUploadedProjectFiles,
  validateSingleName,
  type UploadBatchState,
} from './file-explorer.js';
import type { ChatImports } from './chat-imports.js';
import { ProjectFiles } from './project-files.js';
import { StoreError } from './store.js';

/** Unfinished uploads are kept this long, so a dropped connection or a reload can resume. */
export const UPLOAD_KEEP_MS = 24 * 60 * 60 * 1000;
export const UPLOADS_PATH = '/api/uploads';

interface Batch {
  projectId: string;
  targetDir: string;
  state: UploadBatchState;
  touchedAt: number;
  /**
   * Bundles of small files placed or being placed, with what they saved (a retried bundle isn't placed twice, also
   * while the first try is still on its way).
   */
  doneBundles: Map<string, Promise<Array<{ name: string; path: string }>>>;
}

interface ProjectLookup {
  (projectId: string): { id: string; path: string } | undefined;
}

class TusRejection {
  constructor(
    public status_code: number,
    public body: string,
  ) {}
}

function reject(status: number, message: string): never {
  throw new TusRejection(status, `${message}\n`);
}

export interface UploadManager {
  /** Hands one request under /api/uploads to the tus server. */
  handle(req: IncomingMessage, res: ServerResponse): Promise<void>;
  /** Makes a drop's empty folders and forgets the drop. */
  finishBatch(
    batchId: string,
    projectId: string,
    targetDir: string,
    emptyDirs: string[],
  ): Promise<Array<{ name: string; path: string }>>;
  /**
   * Places one bundle of small files from the same drop (one request for many files, so a
   * folder of small files isn't held up by a round trip per file). Same naming as tus uploads.
   */
  placeBundle(
    batchId: string,
    bundleId: string,
    projectId: string,
    targetDir: string,
    files: Array<{ originalName: string; relativePath: string; tempPath: string }>,
  ): Promise<Array<{ name: string; path: string }>>;
  cleanUp(): Promise<void>;
  close(): void;
}

/**
 * WORKAROUND for a bug in tus's FileStore (@tus/file-store 2.1.2, still in the newest release): when it is
 * created it starts making its folder in the background, nobody can wait for that, and if it fails it throws from
 * there, which ends the whole server. A test that removes its folder right after start crashed this way on the
 * slower ARM runner. The library's own code says "this async call can not happen in the constructor". Sink
 * already makes the folder itself, at once and with a clear error (createUploadManager), so this store skips the
 * library's background step. uploads.test.ts checks that the step is still skipped after a library update.
 */
// @ts-expect-error -- FileStore's checkOrCreateDirectory is private; skipping it is the workaround above.
class UploadFileStore extends FileStore {
  checkOrCreateDirectory(): void {}
}

/**
 * Resumable uploads (SINK-WEB.md section 9) with tus: a file goes up in pieces,
 * kept on disk until it's whole, then moves into the project with the same
 * naming rules as a drop (FILE-EXPLORER.md: never overwrite, add "copy").
 */
export function createUploadManager(opts: {
  directory: string;
  getProject: ProjectLookup;
  /** Files Panel roots: a target that is one of Sink's private files is refused. */
  isPrivate?: (projectId: string, relPath: string) => Promise<boolean>;
  onPlaced: (projectId: string, paths: string[]) => void;
  /** Uploads that name an `importId` are chats to import: they wait there instead of going into a project. */
  chatImports: ChatImports;
}): UploadManager {
  fs.mkdirSync(opts.directory, { recursive: true });
  const batches = new Map<string, Batch>();

  const batchFor = (batchId: string, projectId: string, targetDir: string): Batch => {
    let b = batches.get(batchId);
    if (!b) {
      b = {
        projectId,
        targetDir,
        state: newUploadBatchState(),
        touchedAt: Date.now(),
        doneBundles: new Map(),
      };
      batches.set(batchId, b);
    }
    if (b.projectId !== projectId || b.targetDir !== targetDir)
      reject(400, 'The upload does not match its drop');
    b.touchedAt = Date.now();
    return b;
  };

  const metaOf = (upload: Upload) => {
    const m = upload.metadata ?? {};
    const projectId = m.projectId ?? '';
    const targetDir = m.targetDir ?? '';
    const relativePath = m.relativePath ?? m.filename ?? '';
    const batchId = m.batchId ?? '';
    return { projectId, targetDir, relativePath, batchId };
  };

  const checkMeta = async (upload: Upload) => {
    const meta = metaOf(upload);
    const project = opts.getProject(meta.projectId);
    if (!project) reject(404, 'Project not found');
    if (!isTransferId(meta.batchId)) reject(400, 'Invalid upload batch');
    const segs = meta.relativePath.split('/').filter(Boolean);
    if (segs.length === 0) reject(400, 'Invalid file name');
    try {
      for (const seg of segs) validateSingleName(seg);
      if (await opts.isPrivate?.(meta.projectId, `${meta.targetDir}/${meta.relativePath}`))
        reject(403, 'That is one of Sink’s private files');
      const files = await ProjectFiles.open(project.path);
      await files.needFolder(
        files.path(meta.targetDir, { allowRoot: true }),
        'Target is not a folder',
      );
    } catch (err) {
      if (err instanceof TusRejection) throw err;
      reject(400, err instanceof Error ? err.message : 'Invalid path');
    }
    return { ...meta, project };
  };

  const chatImport = (upload: Upload) => {
    const importId = upload.metadata?.importId;
    if (!importId) return null;
    const relativePath = upload.metadata?.relativePath ?? '';
    try {
      opts.chatImports.check(importId, relativePath, upload.size ?? 0);
    } catch (err) {
      reject(
        err instanceof StoreError ? err.statusCode : 400,
        err instanceof Error ? err.message : 'Invalid path',
      );
    }
    return { importId, relativePath };
  };

  // An empty file is whole as soon as it's announced, and tus looks at it once more before it answers. So what is moved
  // away is another empty file, and tus's own goes after the answer (POST_FINISH, below).
  const finishedFile = async (upload: Upload): Promise<string> => {
    const file = path.join(opts.directory, upload.id);
    if (upload.size !== 0) return file;
    await fs.promises.writeFile(`${file}.empty`, '');
    return `${file}.empty`;
  };
  const forgetNote = (upload: Upload) => {
    if (upload.size !== 0)
      fs.rm(path.join(opts.directory, `${upload.id}.json`), { force: true }, () => {});
  };

  const server = new TusServer({
    path: UPLOADS_PATH,
    relativeLocation: true,
    datastore: new UploadFileStore({
      directory: opts.directory,
      expirationPeriodInMilliseconds: UPLOAD_KEEP_MS,
    }),
    // Sink owns the finished file: it's moved into the project, so tus must not delete it later.
    disableTerminationForFinishedUploads: true,
    async onUploadCreate(_req, upload) {
      if (!chatImport(upload)) await checkMeta(upload);
      return {};
    },
    async onUploadFinish(_req, upload) {
      const chat = chatImport(upload);
      if (chat) {
        await opts.chatImports.take(chat.importId, chat.relativePath, await finishedFile(upload));
        forgetNote(upload);
        return {};
      }
      const meta = await checkMeta(upload);
      const batch = batchFor(meta.batchId, meta.projectId, meta.targetDir);
      const tempPath = await finishedFile(upload);
      let saved: Array<{ name: string; path: string }>;
      try {
        saved = await saveUploadedProjectFiles(
          meta.project.path,
          meta.targetDir,
          [
            {
              originalName: path.basename(meta.relativePath),
              relativePath: meta.relativePath,
              tempPath,
            },
          ],
          [],
          batch.state,
        );
      } catch (err) {
        reject(409, err instanceof Error ? err.message : 'Could not save the file');
      }
      forgetNote(upload);
      opts.onPlaced(
        meta.projectId,
        saved.map((s) => s.path),
      );
      return {};
    },
    async onResponseError(_req, err) {
      if (err instanceof TusRejection) return { status_code: err.status_code, body: err.body };
      return undefined;
    },
  });

  server.on(EVENTS.POST_FINISH, (_req, _res, upload) => {
    const file = path.join(opts.directory, upload.id);
    for (const left of [file, `${file}.json`]) fs.rm(left, { force: true }, () => {});
  });

  const timer = setInterval(() => void manager.cleanUp(), 60 * 60 * 1000);
  timer.unref();

  const manager: UploadManager = {
    async handle(req, res) {
      await server.handle(req, res);
    },
    async finishBatch(batchId, projectId, targetDir, emptyDirs) {
      const project = opts.getProject(projectId);
      if (!project) return [];
      const batch = batches.get(batchId) ?? {
        projectId,
        targetDir,
        state: newUploadBatchState(),
        touchedAt: Date.now(),
        doneBundles: new Map(),
      };
      batches.delete(batchId);
      if (emptyDirs.length === 0) return [];
      const saved = await saveUploadedProjectFiles(
        project.path,
        targetDir,
        [],
        emptyDirs,
        batch.state,
      );
      opts.onPlaced(
        projectId,
        saved.map((s) => s.path),
      );
      return saved;
    },
    async placeBundle(batchId, bundleId, projectId, targetDir, files) {
      const project = opts.getProject(projectId);
      if (!project) throw new StoreError('Project not found', 404);
      if (!isTransferId(batchId) || !isTransferId(bundleId))
        throw new StoreError('Invalid upload batch', 400);
      let batch: Batch;
      try {
        batch = batchFor(batchId, projectId, targetDir);
      } catch (err) {
        if (err instanceof TusRejection) throw new StoreError(err.body.trim(), err.status_code);
        throw err;
      }
      const before = batch.doneBundles.get(bundleId);
      if (before) {
        // The answer got lost and the page sent it again: it's already in.
        for (const f of files) fs.rm(f.tempPath, { force: true }, () => {});
        return before;
      }
      const placing = saveUploadedProjectFiles(project.path, targetDir, files, [], batch.state);
      batch.doneBundles.set(bundleId, placing);
      let saved: Array<{ name: string; path: string }>;
      try {
        saved = await placing;
      } catch (err) {
        // Not placed: a retry may try again.
        batch.doneBundles.delete(bundleId);
        throw err;
      }
      opts.onPlaced(
        projectId,
        saved.map((s) => s.path),
      );
      return saved;
    },
    async cleanUp() {
      try {
        await server.cleanUpExpiredUploads();
      } catch {
        // Nothing expired, or the folder is busy: try again next hour.
      }
      await opts.chatImports.cleanUp();
      const now = Date.now();
      for (const [id, b] of batches) if (now - b.touchedAt > UPLOAD_KEEP_MS) batches.delete(id);
    },
    close() {
      clearInterval(timer);
    },
  };
  return manager;
}
