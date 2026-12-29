import crypto from 'node:crypto';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Response } from 'express';
import {
  ZIP_SKIP_NAMES,
  type TransferEntry,
  type WorkspacePrivateFiles,
  type ZipSkipName,
} from '@sink/shared';
import type { WorkspaceClient, WorkspaceZipResult } from './workspace/client.js';
import { workspaceHost } from './workspace/host.js';

/** How many finished rows the server keeps, and for how long. */
const MAX_FINISHED = 100;
const FINISHED_TTL_MS = 24 * 60 * 60 * 1000;

interface TransferRecord {
  entry: TransferEntry;
  abort?: () => void;
}

/**
 * Keeps every upload and download the server is doing or did lately, so the
 * Transfers Panel can show them on any device and after a page reload.
 */
export class TransferRegistry {
  private records = new Map<string, TransferRecord>();
  /**
   * Ids the user canceled or cleared. A browser may quietly ask again for a
   * download that broke off; those ids are refused so a canceled download stays
   * canceled.
   */
  private retired = new Map<string, number>();

  isRetired(id: string): boolean {
    const at = this.retired.get(id);
    if (at === undefined) return false;
    if (Date.now() - at > FINISHED_TTL_MS) {
      this.retired.delete(id);
      return false;
    }
    return true;
  }

  private retire(id: string): void {
    this.retired.set(id, Date.now());
    if (this.retired.size > 1000) {
      const oldest = [...this.retired.entries()]
        .sort((a, b) => a[1] - b[1])
        .slice(0, this.retired.size - 1000);
      for (const [old] of oldest) this.retired.delete(old);
    }
  }

  list(): TransferEntry[] {
    this.prune();
    return [...this.records.values()]
      .map((r) => ({ ...r.entry, include: [...r.entry.include] }))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  get(id: string): TransferEntry | undefined {
    return this.records.get(id)?.entry;
  }

  start(
    entry: Omit<TransferEntry, 'state' | 'bytesDone' | 'startedAt' | 'skippedUnreadable'> &
      Partial<Pick<TransferEntry, 'bytesDone' | 'skippedUnreadable'>>,
    abort?: () => void,
  ): TransferEntry {
    // A reused id (a retry, or a second click) replaces the old row.
    const prev = this.records.get(entry.id);
    if (prev?.entry.state === 'running') prev.abort?.();
    const full: TransferEntry = {
      bytesDone: 0,
      skippedUnreadable: 0,
      ...entry,
      state: 'running',
      startedAt: new Date().toISOString(),
    };
    this.records.set(entry.id, { entry: full, abort });
    this.prune();
    return full;
  }

  setAbort(id: string, abort: () => void): void {
    const r = this.records.get(id);
    if (r) r.abort = abort;
  }

  progress(
    id: string,
    patch: Partial<Pick<TransferEntry, 'bytesDone' | 'bytesTotal' | 'skippedUnreadable'>>,
  ): void {
    const r = this.records.get(id);
    if (!r || r.entry.state !== 'running') return;
    Object.assign(r.entry, patch);
  }

  addBytes(id: string, n: number): void {
    const r = this.records.get(id);
    if (!r || r.entry.state !== 'running') return;
    r.entry.bytesDone += n;
  }

  finish(id: string, state: 'done' | 'failed' | 'canceled', error?: string): void {
    const r = this.records.get(id);
    if (!r || r.entry.state !== 'running') return;
    r.entry.state = state;
    r.entry.endedAt = new Date().toISOString();
    if (error) r.entry.error = error;
    r.abort = undefined;
  }

  /** Stops a running transfer. Returns false when there's nothing to stop. */
  cancel(id: string): boolean {
    const r = this.records.get(id);
    if (!r || r.entry.state !== 'running') return false;
    const abort = r.abort;
    this.finish(id, 'canceled');
    this.retire(id);
    abort?.();
    return true;
  }

  /** Removes a finished row. A running transfer is canceled first. */
  clear(id: string): void {
    const r = this.records.get(id);
    if (!r) return;
    if (r.entry.state === 'running') this.cancel(id);
    this.retire(id);
    this.records.delete(id);
  }

  clearFinished(): void {
    for (const [id, r] of this.records) {
      if (r.entry.state !== 'running') this.records.delete(id);
    }
  }

  private prune(): void {
    const now = Date.now();
    const finished: [string, TransferRecord][] = [];
    for (const [id, r] of this.records) {
      if (r.entry.state === 'running') continue;
      const ended = r.entry.endedAt ? Date.parse(r.entry.endedAt) : now;
      if (now - ended > FINISHED_TTL_MS) {
        this.records.delete(id);
      } else {
        finished.push([id, r]);
      }
    }
    if (finished.length > MAX_FINISHED) {
      finished.sort((a, b) => (a[1].entry.endedAt ?? '').localeCompare(b[1].entry.endedAt ?? ''));
      for (const [id] of finished.slice(0, finished.length - MAX_FINISHED)) {
        this.records.delete(id);
      }
    }
  }
}

// ----------------------------------------------------------------------------
// Zip
// ----------------------------------------------------------------------------

/** One chosen item of a zip: where it is (a full path), and its path inside the zip. */
export interface ZipRoot {
  abs: string;
  zip: string;
}

function isPrematureClose(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === 'ERR_STREAM_PREMATURE_CLOSE';
}

function countingStream(onBytes: (n: number) => void): Transform {
  return new Transform({
    transform(chunk: Buffer, _enc, cb) {
      onBytes(chunk.length);
      cb(null, chunk);
    },
  });
}

function attachmentHeader(filename: string): string {
  return `attachment; filename="${filename.replace(/["\\\r\n]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

/** How often a zip's progress is asked of the workspace service. */
const ZIP_PROGRESS_EVERY_MS = 500;
/** How long the service may take to list what goes into a zip before it starts sending. */
const ZIP_LIST_TIMEOUT_MS = 10 * 60_000;

/**
 * Streams a zip to `res` while the workspace service makes it, where the files are (FILE-EXPLORER.md "Download as
 * zip"): every file and empty folder of the chosen items, minus skipped folder names and private files; links
 * followed only to files inside `within`; linked folders left out; unreadable files counted. Progress is the bytes
 * of the original files read, as the service tells it.
 */
export async function streamZip(opts: {
  res: Response;
  registry: TransferRegistry;
  transferId: string | null;
  /** The project folder, links resolved: nothing outside it goes in. */
  within: string;
  items: readonly ZipRoot[];
  zipName: string;
  include: readonly ZipSkipName[];
  /** The Files Panel's private files, as data: left out whatever they are. */
  privateFiles?: WorkspacePrivateFiles;
}): Promise<void> {
  const { res, registry, transferId } = opts;
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', attachmentHeader(opts.zipName));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  // Start the browser's download now; the list of files comes next.
  res.flushHeaders();

  const abort = new AbortController();
  const stop = () => {
    abort.abort(new Error('stopped'));
    res.destroy();
  };
  if (transferId) registry.setAbort(transferId, stop);
  res.on('close', () => {
    abort.abort(new Error('stopped'));
    // The browser stopped it, or Cancel did (then it's already canceled).
    // Wait a tick so a read error can mark it failed first.
    if (!res.writableFinished && transferId)
      setImmediate(() => registry.finish(transferId, 'canceled'));
  });
  const fail = (err: unknown, fallback: string) => {
    if (transferId && !abort.signal.aborted)
      registry.finish(transferId, 'failed', err instanceof Error ? err.message : fallback);
    res.destroy();
  };

  let client: WorkspaceClient;
  let zip: WorkspaceZipResult;
  const progressId = transferId ? crypto.randomUUID() : undefined;
  try {
    ({ client } = await workspaceHost());
    zip = await client.zip(
      {
        items: opts.items.map((i) => ({ path: i.abs, zipPath: i.zip })),
        within: opts.within,
        skipNames: ZIP_SKIP_NAMES.filter((n) => !opts.include.includes(n)),
        ...(opts.privateFiles ? { privateFiles: opts.privateFiles } : {}),
        ...(progressId ? { progressId } : {}),
      },
      { signal: abort.signal, timeoutMs: ZIP_LIST_TIMEOUT_MS },
    );
  } catch (err) {
    fail(err, 'Could not list the folder');
    return;
  }
  if (abort.signal.aborted) {
    zip.body.destroy();
    return;
  }
  if (transferId) {
    registry.progress(transferId, {
      bytesTotal: zip.totalBytes,
      skippedUnreadable: zip.skipped,
    });
  }

  // How far it is: asked of the service now and then while the zip is sent.
  let asking = false;
  const askProgress = async () => {
    if (!transferId || !progressId || asking) return;
    asking = true;
    try {
      const p = await client.zipProgress(progressId);
      registry.progress(transferId, { bytesDone: p.bytesRead });
    } catch {
      // Asked again next time; the download itself goes on.
    } finally {
      asking = false;
    }
  };
  const timer = transferId ? setInterval(() => void askProgress(), ZIP_PROGRESS_EVERY_MS) : null;
  try {
    await pipeline(zip.body, res);
    if (timer) clearInterval(timer);
    asking = false;
    await askProgress();
    if (transferId) registry.finish(transferId, 'done');
  } catch (err) {
    if (timer) clearInterval(timer);
    if (transferId && !isPrematureClose(err) && !abort.signal.aborted) {
      registry.finish(transferId, 'failed', err instanceof Error ? err.message : 'Download failed');
    }
  }
}

/** Streams one file to `res`, reporting progress. */
export async function streamFile(opts: {
  res: Response;
  registry: TransferRegistry;
  transferId: string;
  /** The file's bytes, from the workspace service. */
  body: Readable;
  filename: string;
  size: number;
}): Promise<void> {
  const { res, registry, transferId } = opts;
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', attachmentHeader(opts.filename));
  res.setHeader('Content-Length', String(opts.size));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  const src = opts.body;
  registry.setAbort(transferId, () => {
    src.destroy();
    res.destroy();
  });
  res.on('close', () => {
    if (!res.writableFinished) {
      src.destroy();
      setImmediate(() => registry.finish(transferId, 'canceled'));
    }
  });
  try {
    await pipeline(
      src,
      countingStream((n) => registry.addBytes(transferId, n)),
      res,
    );
    registry.finish(transferId, 'done');
  } catch (err) {
    if (!isPrematureClose(err)) {
      registry.finish(transferId, 'failed', err instanceof Error ? err.message : 'Download failed');
    }
  }
}
