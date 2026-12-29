import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import yazl from 'yazl';
import {
  WORKSPACE_ZIP_MAX_ITEMS,
  WORKSPACE_ZIP_REQUEST_MAX_BYTES,
  WORKSPACE_ZIP_SKIPPED_HEADER,
  WORKSPACE_ZIP_TOTAL_HEADER,
  type WorkspacePrivateFiles,
  type WorkspaceZipProgress,
} from '@sink/shared';
import {
  WorkspaceError,
  queryValue,
  readJson,
  sendJson,
  stringArrayField,
  stringField,
} from './http.js';
import { checkPath, type Roots } from './paths.js';

/**
 * Zip downloads, made where the files are (SINK-ARCHITECTURE.md, section 5.1). The same rules as Sink's own
 * "Download as zip" so far (`server/src/transfers.ts`): every file and empty folder, minus skipped folder names and
 * private files; links followed only to files inside the project; linked folders left out, so a loop can't make the
 * zip endless; files that can't be read are counted, not fatal.
 */

interface Entry {
  abs: string;
  zip: string;
  size: number;
  mtime: Date;
  mode: number;
  dir: boolean;
}

function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** Core's private-file rules, as a check on a path (and on where it really leads). */
export function privateCheck(rules: WorkspacePrivateFiles | undefined): (abs: string) => boolean {
  if (!rules) return () => false;
  const real = (p: string) => {
    try {
      return fs.realpathSync(p);
    } catch {
      return p;
    }
  };
  const under = real(rules.under);
  const names = new Set(rules.names);
  const paths = rules.paths.map(real);
  const one = (abs: string) => {
    if (paths.some((p) => isInside(p, abs))) return true;
    if (!isInside(under, abs)) return false;
    const segs = path.relative(under, abs).split(path.sep).filter(Boolean);
    return segs.some(
      (seg, i) => names.has(seg) || rules.subpaths.some(([a, b]) => seg === a && segs[i + 1] === b),
    );
  };
  return (abs) => one(abs) || one(real(abs));
}

async function plan(
  within: string,
  items: Array<{ abs: string; zip: string }>,
  skip: Set<string>,
  isPrivate: (abs: string) => boolean,
): Promise<{ entries: Entry[]; totalBytes: number; skippedUnreadable: number }> {
  const withinReal = await fs.promises.realpath(within);
  const entries: Entry[] = [];
  let totalBytes = 0;
  let skippedUnreadable = 0;
  const stack: Array<{ abs: string; zip: string }> = [];

  const addFile = async (abs: string, zip: string, st: fs.Stats) => {
    try {
      await fs.promises.access(abs, fs.constants.R_OK);
    } catch {
      skippedUnreadable += 1;
      return;
    }
    entries.push({ abs, zip, size: st.size, mtime: st.mtime, mode: st.mode & 0o777, dir: false });
    totalBytes += st.size;
  };

  // Chosen items: folders are walked (even one with a skipped name: the user picked it), files go in as they are.
  for (const item of items) {
    if (isPrivate(item.abs)) continue;
    let st: fs.Stats;
    try {
      const real = await fs.promises.realpath(item.abs);
      if (isPrivate(real)) continue;
      // Chosen, but a link out of `within`: left out, and counted so the user learns something was.
      if (!isInside(withinReal, real)) {
        skippedUnreadable += 1;
        continue;
      }
      st = await fs.promises.stat(real);
    } catch {
      skippedUnreadable += 1;
      continue;
    }
    if (st.isDirectory()) stack.push(item);
    else if (st.isFile()) await addFile(item.abs, item.zip, st);
  }

  while (stack.length > 0) {
    const dir = stack.pop()!;
    let dirents: fs.Dirent[];
    try {
      dirents = await fs.promises.readdir(dir.abs, { withFileTypes: true });
    } catch {
      skippedUnreadable += 1;
      continue;
    }
    let children = 0;
    for (const d of dirents) {
      const abs = path.join(dir.abs, d.name);
      const zip = `${dir.zip}/${d.name}`;
      if (isPrivate(abs)) continue;
      if (d.isDirectory()) {
        if (skip.has(d.name)) continue;
        children += 1;
        stack.push({ abs, zip });
        continue;
      }
      let st: fs.Stats;
      if (d.isSymbolicLink()) {
        try {
          const real = await fs.promises.realpath(abs);
          if (!isInside(withinReal, real) || isPrivate(real)) continue;
          st = await fs.promises.stat(real);
          if (!st.isFile()) continue;
        } catch {
          continue; // A broken link.
        }
      } else if (d.isFile()) {
        try {
          st = await fs.promises.stat(abs);
        } catch {
          skippedUnreadable += 1;
          continue;
        }
      } else {
        continue; // Sockets, pipes, devices.
      }
      const before = entries.length;
      await addFile(abs, zip, st);
      if (entries.length > before) children += 1;
    }
    if (children === 0) {
      const st = await fs.promises.stat(dir.abs).catch(() => null);
      entries.push({
        abs: dir.abs,
        zip: dir.zip,
        size: 0,
        mtime: st?.mtime ?? new Date(),
        mode: (st?.mode ?? 0o755) & 0o777,
        dir: true,
      });
    }
  }
  return { entries, totalBytes, skippedUnreadable };
}

const PROGRESS_KEEP_MS = 60_000;
const MAX_PROGRESS = 200;

export class ZipProgress {
  private records = new Map<string, { progress: WorkspaceZipProgress; endedAt: number | null }>();

  begin(id: string): WorkspaceZipProgress {
    this.sweep();
    if (this.records.has(id))
      throw new WorkspaceError('already_exists', `Zip ${id} already exists`);
    if (this.records.size >= MAX_PROGRESS)
      throw new WorkspaceError('too_big', 'Too many zips at once');
    const progress: WorkspaceZipProgress = {
      bytesRead: 0,
      totalBytes: 0,
      skippedUnreadable: 0,
      done: false,
    };
    this.records.set(id, { progress, endedAt: null });
    return progress;
  }

  end(id: string, error?: string): void {
    const record = this.records.get(id);
    if (!record) return;
    record.progress.done = true;
    if (error) record.progress.error = error;
    record.endedAt = Date.now();
  }

  get(id: string): WorkspaceZipProgress {
    this.sweep();
    const record = this.records.get(id);
    if (!record) throw new WorkspaceError('not_found', `No zip ${id}`);
    return record.progress;
  }

  private sweep(): void {
    const now = Date.now();
    for (const [id, r] of this.records)
      if (r.endedAt !== null && now - r.endedAt > PROGRESS_KEEP_MS) this.records.delete(id);
  }
}

function privateFilesOf(body: Record<string, unknown>): WorkspacePrivateFiles | undefined {
  const raw = body.privateFiles;
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new WorkspaceError('bad_request', '"privateFiles" must be an object');
  const rules = raw as Record<string, unknown>;
  const subpaths = rules.subpaths;
  if (
    !Array.isArray(subpaths) ||
    subpaths.some(
      (pair) =>
        !Array.isArray(pair) || pair.length !== 2 || pair.some((part) => typeof part !== 'string'),
    )
  )
    throw new WorkspaceError('bad_request', '"privateFiles.subpaths" must be pairs of names');
  return {
    under: stringField(rules, 'under'),
    names: stringArrayField(rules, 'names'),
    subpaths: subpaths as Array<[string, string]>,
    paths: stringArrayField(rules, 'paths'),
  };
}

export async function zipFiles(
  roots: Roots,
  progressById: ZipProgress,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const body = await readJson(req, WORKSPACE_ZIP_REQUEST_MAX_BYTES);
  const rawItems = body.items;
  if (!Array.isArray(rawItems) || rawItems.length === 0)
    throw new WorkspaceError('bad_request', '"items" must be a list of what goes in');
  if (rawItems.length > WORKSPACE_ZIP_MAX_ITEMS)
    throw new WorkspaceError('too_big', `At most ${WORKSPACE_ZIP_MAX_ITEMS} items in one zip`);
  const items = rawItems.map((raw: unknown) => {
    if (!raw || typeof raw !== 'object') throw new WorkspaceError('bad_request', 'A wrong item');
    const item = raw as Record<string, unknown>;
    const zip = stringField(item, 'zipPath');
    if (zip.startsWith('/') || zip.split('/').some((p) => p === '..' || p === ''))
      throw new WorkspaceError('bad_request', `A wrong place in the zip: ${zip}`);
    return { abs: checkPath(roots, stringField(item, 'path'), { follow: false }).abs, zip };
  });
  const within = checkPath(roots, stringField(body, 'within'), { follow: true }).abs;
  const skip = new Set(stringArrayField(body, 'skipNames'));
  const isPrivate = privateFilesOf(body);
  const progressId = body.progressId === undefined ? undefined : stringField(body, 'progressId');
  if (progressId !== undefined && !/^[A-Za-z0-9-]{1,64}$/.test(progressId))
    throw new WorkspaceError('bad_request', '"progressId" must be letters, digits and dashes');

  const progress = progressId ? progressById.begin(progressId) : undefined;
  try {
    const { entries, totalBytes, skippedUnreadable } = await plan(
      within,
      items,
      skip,
      privateCheck(isPrivate),
    );
    if (progress) {
      progress.totalBytes = totalBytes;
      progress.skippedUnreadable = skippedUnreadable;
    }
    res.writeHead(200, {
      'content-type': 'application/zip',
      'cache-control': 'no-store',
      [WORKSPACE_ZIP_TOTAL_HEADER]: String(totalBytes),
      [WORKSPACE_ZIP_SKIPPED_HEADER]: String(skippedUnreadable),
    });

    let stopped = false;
    res.on('close', () => {
      stopped = true;
    });
    const zip = new yazl.ZipFile();
    for (const e of entries) {
      if (e.dir) {
        zip.addEmptyDirectory(e.zip, { mtime: e.mtime, mode: e.mode | 0o40000 });
        continue;
      }
      zip.addReadStreamLazy(
        e.zip,
        { mtime: e.mtime, mode: e.mode | 0o100000 },
        (cb: (err: Error | null, stream?: Readable) => void) => {
          if (stopped) return cb(new Error('stopped'));
          const src = fs.createReadStream(e.abs);
          const counter = new Transform({
            transform(chunk: Buffer, _enc, done) {
              if (progress) progress.bytesRead += chunk.length;
              done(null, chunk);
            },
          });
          src.on('error', (err) => counter.destroy(err));
          cb(null, src.pipe(counter));
        },
      );
    }
    zip.end();
    zip.on('error', () => res.destroy());
    await pipeline(zip.outputStream, res);
    if (progressId) progressById.end(progressId);
  } catch (err) {
    if (progressId)
      progressById.end(progressId, err instanceof Error ? err.message : 'The zip failed');
    if (res.headersSent) {
      res.destroy();
      return;
    }
    throw err;
  }
}

export function zipProgress(progressById: ZipProgress, url: URL, res: ServerResponse): void {
  sendJson(res, 200, progressById.get(queryValue(url, 'id')));
}
