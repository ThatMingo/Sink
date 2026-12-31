// ============================================================================
// Transfers store: what the Transfers Panel and its sign show.
// ============================================================================
// Downloads are handed to the browser's own download (so a big file never sits
// in the page's memory). The server counts the bytes it sends, and this store
// asks it once a second while anything runs.

import { useSyncExternalStore } from 'react';
import { isZipSkipName, type TransferEntry, type ZipSkipName } from '@sink/shared';
import { Upload as TusUpload } from 'tus-js-client';
import {
  canShareFiles,
  downloadsReplaceSink,
  fileToShare,
  openOverSink,
  shareFile,
} from '../lib/home-screen-save';
import { api } from './api';

export interface TransferRow extends TransferEntry {
  /** Bytes per second, from the last two samples. Null until known. */
  speed: number | null;
  /** An upload stopped by a reload: dropping the same files again carries it on (no Retry). */
  resumeByDrop?: boolean;
  /** In the iPhone's Home Screen app: the file is here and waits for Save (the share sheet). */
  readyToSave?: boolean;
  /** In the iPhone's Home Screen app: only iOS's own file screen can take this one, and Sink is gone while it shows. */
  leavesSink?: boolean;
}

interface Sample {
  bytes: number;
  at: number;
  speed: number | null;
}

const POLL_MS = 1000;

let rows: TransferRow[] = [];
const samples = new Map<string, Sample>();
const listeners = new Set<() => void>();
let pollTimer: ReturnType<typeof setTimeout> | null = null;
let loadedOnce = false;

function emit(): void {
  for (const l of listeners) l();
}

export function subscribeTransfers(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getTransfers(): TransferRow[] {
  return rows;
}

export function hasRunningTransfers(): boolean {
  return rows.some((r) => r.state === 'running');
}

export function hasFailedTransfers(): boolean {
  // A paused upload isn't a failure: it waits for the same files to be dropped again.
  return rows.some((r) => r.state === 'failed' && !r.resumeByDrop);
}

function withSpeed(list: TransferEntry[]): TransferRow[] {
  const now = Date.now();
  const seen = new Set<string>();
  const out = list.map((t) => {
    seen.add(t.id);
    const prev = samples.get(t.id);
    let speed: number | null = prev?.speed ?? null;
    if (t.state === 'running' && prev && now > prev.at) {
      const instant = ((t.bytesDone - prev.bytes) * 1000) / (now - prev.at);
      // Smooth so the number doesn't jump around every second.
      speed = prev.speed === null ? instant : prev.speed * 0.6 + instant * 0.4;
    }
    if (t.state !== 'running') speed = null;
    samples.set(t.id, { bytes: t.bytesDone, at: now, speed });
    return { ...t, speed };
  });
  for (const id of [...samples.keys()]) if (!seen.has(id)) samples.delete(id);
  return out;
}

/** Answers can arrive out of order; only a newer answer may replace the list. */
let requestSeq = 0;
let appliedSeq = 0;
function nextSeq(): number {
  requestSeq += 1;
  return requestSeq;
}

function applyIfNewest(seq: number, list: TransferEntry[]): void {
  if (seq < appliedSeq) return;
  appliedSeq = seq;
  applyTransferList(list);
}

export function applyTransferList(list: TransferEntry[]): void {
  // Keep rows the server hasn't heard of yet (a download just handed to the browser).
  const serverIds = new Set(list.map((t) => t.id));
  const pending = rows.filter(
    (r) =>
      !serverIds.has(r.id) &&
      (pendingIds.has(r.id) ||
        localFailedIds.has(r.id) ||
        localUploads.has(r.id) ||
        pausedUploads.has(r.id)),
  );
  rows = [...pending, ...withSpeed(list)].map(withHeld);
  emit();
  schedulePoll();
}

/** Ids handed to the browser that the server hasn't listed yet, with when. */
const pendingIds = new Map<string, number>();
const PENDING_GIVE_UP_MS = 15000;
/** Downloads the browser never started: only this page knows about them. */
const localFailedIds = new Set<string>();
/** Uploads run in this page, so this page keeps their rows (see startUpload). */
const localUploads = new Map<string, UploadBatchRun>();

async function refresh(): Promise<void> {
  const seq = nextSeq();
  try {
    const res = await api.listTransfers();
    if (seq < appliedSeq) return;
    loadedOnce = true;
    const listed = new Set(res.transfers.map((t) => t.id));
    const now = Date.now();
    for (const [id, at] of pendingIds) {
      if (listed.has(id)) {
        pendingIds.delete(id);
      } else if (now - at > PENDING_GIVE_UP_MS) {
        // The browser never asked for it (blocked, or the page went away).
        pendingIds.delete(id);
        localFailedIds.add(id);
        rows = rows.map((r) =>
          r.id === id && r.state === 'running'
            ? { ...r, state: 'failed', error: 'The browser did not start the download.' }
            : r,
        );
      }
    }
    applyIfNewest(seq, res.transfers);
  } catch {
    schedulePoll();
  }
}

function schedulePoll(): void {
  if (pollTimer) return;
  // Only the server's own rows need asking about; uploads report from this page.
  const needed =
    rows.some((r) => r.state === 'running' && !localUploads.has(r.id)) || pendingIds.size > 0;
  if (!needed) return;
  pollTimer = setTimeout(() => {
    pollTimer = null;
    void refresh();
  }, POLL_MS);
}

/** Loads the list once (after a reload, a download may still be running). */
export function ensureTransfersLoaded(): void {
  if (loadedOnce) return;
  loadedOnce = true;
  void refresh();
}

/** The Transfers Panel asks for the latest list when it's shown in full. */
export function refreshTransfers(): void {
  void refresh();
}

export function newTransferId(): string {
  // crypto.randomUUID needs a secure page (https); Sink is often opened over plain http.
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return `t-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Starts the browser's own download in a hidden frame. (A clicked link with
 * `download` is ignored by some browsers for a server address; a frame whose
 * answer is an attachment works everywhere.)
 */
function handToBrowser(url: string): void {
  const frame = document.createElement('iframe');
  frame.style.display = 'none';
  frame.setAttribute('aria-hidden', 'true');
  frame.setAttribute('data-sink-transfer-download', url);
  frame.src = url;
  document.body.appendChild(frame);
  // The download carries on without the frame; tidy it away later.
  setTimeout(() => frame.remove(), 60_000);
}

// ---- Downloads in the iPhone's Home Screen app (home-screen-save.ts says why) ----
// The page fetches the file itself and hands it to the share sheet. Until it is saved or cleared the file stays here.

/** The file sits in the page's memory, and iOS ends a page that takes too much. */
const HELD_MAX_BYTES = 200 * 1024 * 1024;
const LEAVES_SINK =
  'iOS shows it on a page of its own: swipe from the left edge to come back. If that does not work, close Sink and open it again.';

interface HeldDownload {
  stop: AbortController;
  file?: File;
  /** What replaces the server's word on this row. */
  shows?: Partial<TransferRow>;
}
const heldDownloads = new Map<string, HeldDownload>();

function withHeld(row: TransferRow): TransferRow {
  const shows = heldDownloads.get(row.id)?.shows;
  return shows ? { ...row, ...shows } : row;
}

function showHeld(id: string, held: HeldDownload, shows: Partial<TransferRow>): void {
  if (heldDownloads.get(id) !== held) return;
  held.shows = shows;
  if (shows.state === 'failed') {
    pendingIds.delete(id);
    localFailedIds.add(id);
  }
  rows = rows.map(withHeld);
  emit();
}

function dropHeld(id: string): void {
  heldDownloads.get(id)?.stop.abort();
  heldDownloads.delete(id);
}

async function fetchHeld(
  id: string,
  url: string,
  name: string,
  size: number | null,
): Promise<void> {
  const held: HeldDownload = { stop: new AbortController() };
  heldDownloads.set(id, held);
  const refuse = (why: string) =>
    showHeld(id, held, { state: 'failed', error: `${why} ${LEAVES_SINK}`, leavesSink: true });
  const tooBig = `Sink can hand over files up to ${formatBytes(HELD_MAX_BYTES)}.`;
  if (!canShareFiles()) return refuse('Saving straight from Sink needs an https:// address.');
  if (size !== null && size > HELD_MAX_BYTES) return refuse(tooBig);
  try {
    const res = await fetch(url, { credentials: 'same-origin', signal: held.stop.signal });
    if (!res.ok || !res.body) {
      const said = (await res.json().catch(() => null)) as { error?: unknown } | null;
      throw new Error(
        typeof said?.error === 'string' ? said.error : `The server answered ${res.status}.`,
      );
    }
    const reader = res.body.getReader();
    const parts: Uint8Array<ArrayBuffer>[] = [];
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > HELD_MAX_BYTES) {
        // Its size wasn't known before (a zip).
        refuse(tooBig);
        held.stop.abort();
        return;
      }
      parts.push(value);
    }
    if (heldDownloads.get(id) !== held) return;
    held.file = fileToShare(name, parts);
    showHeld(id, held, { state: 'done', readyToSave: true, speed: null, bytesDone: bytes });
    // A small file is here while the tap on Download still counts: its share sheet opens at once.
    if (navigator.userActivation?.isActive !== false) await saveHeldDownload(id);
  } catch (err) {
    if (held.stop.signal.aborted) return;
    showHeld(id, held, {
      state: 'failed',
      error: err instanceof Error ? err.message : 'The download stopped.',
      speed: null,
    });
  }
}

/** Opens the share sheet for a finished download. The row keeps its Save until the file is saved. */
export async function saveHeldDownload(id: string): Promise<void> {
  const held = heldDownloads.get(id);
  if (!held?.file) return;
  let failed: string | null = null;
  try {
    if ((await shareFile(held.file)) !== 'saved') return;
  } catch (err) {
    failed = err instanceof Error ? err.message : 'iOS did not take the file.';
  }
  if (failed !== null) {
    showHeld(id, held, { state: 'failed', error: failed, readyToSave: false });
    return;
  }
  held.file = undefined;
  showHeld(id, held, { ...held.shows, readyToSave: false });
}

export interface DownloadRequest {
  projectId: string;
  path: string;
  name: string;
  zip: boolean;
  /** Zip several chosen items (then `path` is the folder they share). */
  paths?: readonly string[];
  include?: readonly ZipSkipName[];
  bytesTotal?: number | null;
  /** The user chose iOS's own file screen for a file Sink can't hand over there (`leavesSink`). */
  leaveSink?: boolean;
}

/** Starts a download and shows it in the Transfers Panel. Returns its id. */
export function startDownload(req: DownloadRequest): string {
  const id = newTransferId();
  const include = (req.include ?? []).filter(isZipSkipName);
  const url = req.zip
    ? api.getFsZipUrl(req.projectId, req.path, include, id, req.paths)
    : `${api.getFsDownloadUrl(req.projectId, req.path)}&transferId=${encodeURIComponent(id)}`;
  const row: TransferRow = {
    id,
    kind: 'download',
    name: req.name,
    projectId: req.projectId,
    path: req.path,
    ...(req.paths && req.paths.length > 0 ? { paths: [...req.paths] } : {}),
    zip: req.zip,
    include: [...include],
    bytesDone: 0,
    bytesTotal: req.bytesTotal ?? null,
    skippedUnreadable: 0,
    state: 'running',
    startedAt: new Date().toISOString(),
    speed: null,
  };
  pendingIds.set(id, Date.now());
  rows = [row, ...rows];
  emit();
  if (!downloadsReplaceSink()) handToBrowser(url);
  else if (req.leaveSink) openOverSink(url);
  else void fetchHeld(id, url, req.name, req.bytesTotal ?? null);
  schedulePoll();
  return id;
}

export async function cancelTransfer(id: string): Promise<void> {
  const run = localUploads.get(id);
  if (run) {
    run.cancel();
    return;
  }
  pendingIds.delete(id);
  dropHeld(id);
  rows = rows.map((r) =>
    r.id === id && r.state === 'running' ? { ...r, state: 'canceled', speed: null } : r,
  );
  emit();
  try {
    const seq = nextSeq();
    applyIfNewest(seq, (await api.cancelTransfer(id)).transfers);
  } catch {
    // The next refresh shows the truth.
  }
}

/** Starts the same download again, in place of the old row. */
export async function retryTransfer(id: string, { keepUserGesture = false } = {}): Promise<void> {
  const run = localUploads.get(id);
  if (run) {
    run.retry();
    return;
  }
  const row = rows.find((r) => r.id === id);
  if (!row || row.kind !== 'download') return;
  const clearing = clearTransfer(id);
  // Safari can require a tap to start a download. Retrying on the phone uses that tap.
  if (!keepUserGesture) await clearing;
  startDownload({
    projectId: row.projectId,
    path: row.path,
    ...(row.paths ? { paths: row.paths } : {}),
    name: row.name,
    zip: row.zip,
    include: row.include,
    bytesTotal: row.zip ? null : row.bytesTotal,
    leaveSink: row.leavesSink,
  });
  await clearing;
}

export async function clearTransfer(id: string): Promise<void> {
  const run = localUploads.get(id);
  if (run) {
    if (run.row.state === 'running') run.cancel();
    localUploads.delete(id);
  }
  const paused = pausedUploads.get(id);
  if (paused) {
    throwAwayPausedPieces(paused);
    pausedUploads.delete(id);
  }
  if (paused || run) saveUploadsSoon(true);
  pendingIds.delete(id);
  localFailedIds.delete(id);
  dropHeld(id);
  rows = rows.filter((r) => r.id !== id);
  emit();
  try {
    const seq = nextSeq();
    applyIfNewest(seq, (await api.clearTransfer(id)).transfers);
  } catch {
    // ignore
  }
}

export async function clearFinishedTransfers(): Promise<void> {
  localFailedIds.clear();
  for (const r of rows) if (r.state !== 'running') dropHeld(r.id);
  for (const [id, run] of localUploads) if (run.row.state !== 'running') localUploads.delete(id);
  for (const paused of pausedUploads.values()) throwAwayPausedPieces(paused);
  pausedUploads.clear();
  saveUploadsSoon(true);
  rows = rows.filter((r) => r.state === 'running');
  emit();
  try {
    const seq = nextSeq();
    applyIfNewest(seq, (await api.clearFinishedTransfers()).transfers);
  } catch {
    // ignore
  }
}

export function useTransfers(): TransferRow[] {
  return useSyncExternalStore(subscribeTransfers, getTransfers, getTransfers);
}

// ---- Uploads: resumable, in pieces (tus); small files go up many at a time ----

export interface UploadItem {
  file: File;
  /** Path inside the drop, "/"-separated ("assets/img/a.png" for a dropped folder). */
  relativePath: string;
}

export interface UploadRequest {
  projectId: string;
  targetDir: string;
  files: UploadItem[];
  emptyDirs?: string[];
}

/** Pieces of 8 MB: small enough to lose little on a dropped connection, big enough to be quick. */
const UPLOAD_CHUNK = 8 * 1024 * 1024;
/** Requests sent side by side. */
const UPLOAD_PARALLEL = 3;
/**
 * Files up to 1 MB go up together, up to 200 files or 8 MB in one request. One request per
 * small file spends most of its time waiting on the network's round trip, so a folder of
 * small files crawled at a few KB/s over a VPN.
 */
const BUNDLE_FILE_MAX = 1024 * 1024;
const BUNDLE_MAX_BYTES = 8 * 1024 * 1024;
const BUNDLE_MAX_FILES = 200;
const RETRY_DELAYS = [0, 1000, 3000, 5000, 10000, 20000];

const PAUSED_MESSAGE =
  'Paused by a page reload. Drop the same files on the same folder to carry on.';

interface UploadBatchRun {
  row: TransferRow;
  cancel: () => void;
  retry: () => void;
  done: Promise<void>;
  /** What a reload needs to pick this upload up again. */
  save: () => SavedUpload;
}

function uploadLabel(req: UploadRequest): string {
  const tops = new Set([
    ...req.files.map((f) => f.relativePath.split('/')[0]!),
    ...(req.emptyDirs ?? []).map((d) => d.split('/')[0]!),
  ]);
  const count = req.files.length;
  if (tops.size === 1) {
    const [top] = [...tops];
    const isFolder =
      req.files.some((f) => f.relativePath.includes('/')) || (req.emptyDirs ?? []).length > 0;
    return isFolder ? `${top} (${count} ${count === 1 ? 'file' : 'files'})` : top!;
  }
  return `${count} ${count === 1 ? 'file' : 'files'}`;
}

function setUploadRow(run: UploadBatchRun, patch: Partial<TransferRow>): void {
  run.row = { ...run.row, ...patch };
  rows = rows.map((r) => (r.id === run.row.id ? run.row : r));
  emit();
  if (patch.state !== undefined) saveUploadsSoon(true);
}

// ---- Uploads kept through a reload ----
// A reload stops the page's uploads. Each one is saved here (which files, which are in), so
// after the reload its row shows as paused, and dropping the same files on the same folder
// carries on: finished files are skipped, a half-sent big file resumes from its last piece,
// and the server names everything as one drop (no "copy" folder).

const SAVED_UPLOADS_KEY = 'sink-upload-runs';

interface SavedUpload {
  id: string;
  name: string;
  projectId: string;
  targetDir: string;
  bytesTotal: number;
  bytesDone: number;
  startedAt: string;
  tops: string[];
  /** [relativePath, size, lastModified] of each file; null when it was too big to keep. */
  files: Array<[string, number, number]> | null;
  /** Keys (see fileKey) of the files already in the project. */
  done: string[];
}

const pausedUploads = new Map<string, SavedUpload>();

/** tus-js-client keeps each unfinished upload's address under this name, so the same file resumes. */
function uploadFingerprint(
  projectId: string,
  targetDir: string,
  relativePath: string,
  size: number,
  lastModified: number,
): string {
  return ['sink-upload', projectId, targetDir, relativePath, size, lastModified].join(':');
}

/** A paused upload that's cleared won't be carried on: delete its pieces on the server now, not in a day. */
function throwAwayPausedPieces(s: SavedUpload): void {
  if (!s.files || typeof localStorage === 'undefined') return;
  const prefixes = s.files.map(
    ([rel, size, mtime]) =>
      `tus::${uploadFingerprint(s.projectId, s.targetDir, rel, size, mtime)}::`,
  );
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (key && prefixes.some((p) => key.startsWith(p))) keys.push(key);
  }
  for (const key of keys) {
    try {
      const url = (JSON.parse(localStorage.getItem(key) ?? '{}') as { uploadUrl?: string })
        .uploadUrl;
      // Best effort: the server's daily clean-up removes pieces nobody asked for.
      if (url) void TusUpload.terminate(url).catch(() => {});
    } catch {
      // Unreadable entry: the server's daily clean-up takes care of it.
    }
    localStorage.removeItem(key);
  }
}

function fileKey(relativePath: string, size: number, lastModified: number): string {
  return `${relativePath}\u0000${size}\u0000${lastModified}`;
}

function topsOf(paths: string[]): string[] {
  return [...new Set(paths.map((p) => p.split('/')[0]!))].sort();
}

function writeSavedUploads(): void {
  const list: SavedUpload[] = [...pausedUploads.values()];
  for (const run of localUploads.values()) {
    if (run.row.state === 'running' || run.row.state === 'failed') list.push(run.save());
  }
  try {
    if (list.length === 0) localStorage.removeItem(SAVED_UPLOADS_KEY);
    else localStorage.setItem(SAVED_UPLOADS_KEY, JSON.stringify(list));
  } catch {
    // Too many files to keep: keep the rows and what's done, without the file lists.
    try {
      localStorage.setItem(
        SAVED_UPLOADS_KEY,
        JSON.stringify(list.map((s) => ({ ...s, files: null, done: [] }))),
      );
    } catch {
      // Private mode: a reload loses the rows.
    }
  }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function saveUploadsSoon(now = false): void {
  if (now) {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    writeSavedUploads();
    return;
  }
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    writeSavedUploads();
  }, 1000);
}

function pausedRow(s: SavedUpload): TransferRow {
  return {
    id: s.id,
    kind: 'upload',
    name: s.name,
    projectId: s.projectId,
    path: s.targetDir,
    zip: false,
    include: [],
    bytesDone: s.bytesDone,
    bytesTotal: s.bytesTotal,
    skippedUnreadable: 0,
    state: 'failed',
    error: PAUSED_MESSAGE,
    startedAt: s.startedAt,
    speed: null,
    resumeByDrop: true,
  };
}

function loadSavedUploads(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const raw = JSON.parse(localStorage.getItem(SAVED_UPLOADS_KEY) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return;
    for (const s of raw as SavedUpload[]) {
      if (
        !s ||
        typeof s.id !== 'string' ||
        typeof s.projectId !== 'string' ||
        !Array.isArray(s.tops)
      )
        continue;
      pausedUploads.set(s.id, s);
      rows = [...rows, pausedRow(s)];
    }
  } catch {
    // Unreadable: start without them.
  }
}

if (typeof window !== 'undefined') {
  loadSavedUploads();
  window.addEventListener('pagehide', () => saveUploadsSoon(true));
  window.addEventListener('beforeunload', (e) => {
    saveUploadsSoon(true);
    // Ask before a reload or close stops a running upload (it can carry on later, but only by dropping again).
    if ([...localUploads.values()].some((r) => r.row.state === 'running')) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}

/** A paused upload this drop continues: same project, same folder, same top-level names. */
function findPausedFor(req: UploadRequest): SavedUpload | null {
  const tops = topsOf([...req.files.map((f) => f.relativePath), ...(req.emptyDirs ?? [])]).join(
    '/',
  );
  for (const s of pausedUploads.values()) {
    if (s.projectId === req.projectId && s.targetDir === req.targetDir && s.tops.join('/') === tops)
      return s;
  }
  return null;
}

// ---- Sending ----

type Job =
  { kind: 'file'; index: number } | { kind: 'bundle'; indices: number[]; bundleId: string };

class UploadHttpError extends Error {
  constructor(
    public status: number,
    public body: string,
  ) {
    super(body || `Upload failed (${status})`);
  }
}

/** One request with many small files; the server places them with the rest of the drop. */
function postBundle(
  req: UploadRequest,
  batchId: string,
  bundleId: string,
  items: UploadItem[],
  onProgress: (bytes: number) => void,
): { promise: Promise<void>; abort: () => void } {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<void>((resolve, reject) => {
    const form = new FormData();
    form.append('targetDir', req.targetDir);
    form.append('batchId', batchId);
    form.append('bundleId', bundleId);
    form.append('relPaths', JSON.stringify(items.map((f) => f.relativePath)));
    for (const f of items) form.append('files', f.file, f.file.name);
    const bytes = items.reduce((n, f) => n + f.file.size, 0);
    xhr.open('POST', `/api/projects/${encodeURIComponent(req.projectId)}/fs/upload`);
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0)
        onProgress(Math.min(bytes, Math.round((e.loaded / e.total) * bytes)));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else {
        let message = xhr.responseText;
        try {
          const body = JSON.parse(xhr.responseText) as { error?: string };
          if (body.error) message = body.error;
        } catch {
          // plain text
        }
        reject(new UploadHttpError(xhr.status, message.trim()));
      }
    };
    xhr.onerror = () => reject(new UploadHttpError(0, ''));
    xhr.onabort = () => reject(new UploadHttpError(-1, 'Canceled'));
    xhr.send(form);
  });
  return { promise, abort: () => xhr.abort() };
}

/**
 * Uploads a drop and shows it as one row in the Transfers Panel. Big files go up in pieces
 * (tus) and resume where they stopped; small files go up many to a request. Resolves when
 * every file is in the project, or the upload stopped.
 */
export function startUpload(req: UploadRequest): Promise<void> {
  return runUpload(req, findPausedFor(req));
}

/** The phone picker needs the original files again after a reload. Match the saved batch. */
export function resumePickedUpload(id: string, files: UploadItem[]): boolean {
  const saved = pausedUploads.get(id);
  if (!saved?.files || saved.files.length !== files.length) return false;
  const byKey = new Map(
    files.map((item) => [fileKey(item.relativePath, item.file.size, item.file.lastModified), item]),
  );
  const ordered: UploadItem[] = [];
  for (const [path, size, lastModified] of saved.files) {
    const key = fileKey(path, size, lastModified);
    const item = byKey.get(key);
    if (!item) return false;
    ordered.push(item);
    byKey.delete(key);
  }
  void runUpload({ projectId: saved.projectId, targetDir: saved.targetDir, files: ordered }, saved);
  return true;
}

function runUpload(req: UploadRequest, paused: SavedUpload | null): Promise<void> {
  const id = paused?.id ?? newTransferId();
  const total = req.files.reduce((n, f) => n + f.file.size, 0);
  const keys = req.files.map((f) => fileKey(f.relativePath, f.file.size, f.file.lastModified));
  const finished = new Set<number>();
  // Bytes sent, by file ("f<index>") and by bundle on its way ("b<bundleId>"), with their sum.
  const sent = new Map<string, number>();
  let sentTotal = 0;
  const setSent = (key: string, bytes: number) => {
    sentTotal += bytes - (sent.get(key) ?? 0);
    if (bytes === 0) sent.delete(key);
    else sent.set(key, bytes);
  };
  const markFinished = (index: number) => {
    finished.add(index);
    setSent(`f${index}`, req.files[index]!.file.size);
  };
  if (paused) {
    const done = new Set(paused.done);
    keys.forEach((k, i) => {
      if (done.has(k)) markFinished(i);
    });
    pausedUploads.delete(paused.id);
    rows = rows.filter((r) => r.id !== paused.id);
  }

  const aborts = new Set<(throwAway: boolean) => void>();
  let stopped = false;
  let resolveDone: () => void = () => {};
  const startedAt = paused?.startedAt ?? new Date().toISOString();

  const run: UploadBatchRun = {
    row: {
      id,
      kind: 'upload',
      name: uploadLabel(req),
      projectId: req.projectId,
      path: req.targetDir,
      zip: false,
      include: [],
      bytesDone: sentTotal,
      bytesTotal: total,
      skippedUnreadable: 0,
      state: 'running',
      startedAt,
      speed: null,
    },
    cancel: () => {
      stopped = true;
      const stopping = [...aborts];
      aborts.clear();
      // true: also tell the server to throw the unfinished pieces away.
      for (const abort of stopping) abort(true);
      setUploadRow(run, { state: 'canceled', speed: null, endedAt: new Date().toISOString() });
      resolveDone();
    },
    retry: () => {
      if (run.row.state === 'running') return;
      setUploadRow(run, { state: 'running', error: undefined, endedAt: undefined, speed: null });
      void go();
    },
    done: new Promise<void>((resolve) => {
      resolveDone = resolve;
    }),
    save: () => ({
      id,
      name: run.row.name,
      projectId: req.projectId,
      targetDir: req.targetDir,
      bytesTotal: total,
      // Whole files plus what the server has of half-sent big files (a bundle on its way counts once it's in).
      bytesDone: [...sent].reduce((n, [key, bytes]) => (key.startsWith('f') ? n + bytes : n), 0),
      startedAt,
      tops: topsOf([...req.files.map((f) => f.relativePath), ...(req.emptyDirs ?? [])]),
      files: req.files.map((f) => [f.relativePath, f.file.size, f.file.lastModified]),
      done: [...finished].map((i) => keys[i]!),
    }),
  };

  // Speed from the bytes this page sends (the server isn't asked for uploads).
  let lastSample = { at: Date.now(), bytes: sentTotal };
  const report = () => {
    const now = Date.now();
    let speed = run.row.speed;
    if (now - lastSample.at >= 500) {
      const instant = ((sentTotal - lastSample.bytes) * 1000) / (now - lastSample.at);
      speed = speed === null ? instant : speed * 0.6 + instant * 0.4;
      lastSample = { at: now, bytes: sentTotal };
    }
    setUploadRow(run, { bytesDone: sentTotal, speed });
    saveUploadsSoon();
  };

  const sendFile = (index: number): Promise<void> =>
    new Promise((resolve, reject) => {
      const item = req.files[index]!;
      const upload = new TusUpload(item.file, {
        endpoint: '/api/uploads',
        chunkSize: UPLOAD_CHUNK,
        retryDelays: RETRY_DELAYS,
        removeFingerprintOnSuccess: true,
        metadata: {
          filename: item.file.name,
          relativePath: item.relativePath,
          projectId: req.projectId,
          targetDir: req.targetDir,
          batchId: id,
        },
        // The same file to the same place resumes; anything else starts fresh.
        fingerprint: async (file) =>
          uploadFingerprint(
            req.projectId,
            req.targetDir,
            item.relativePath,
            file.size,
            file.lastModified,
          ),
        onProgress: (bytesSent) => {
          setSent(`f${index}`, bytesSent);
          report();
        },
        onSuccess: () => {
          aborts.delete(abort);
          markFinished(index);
          report();
          resolve();
        },
        onError: (err) => {
          aborts.delete(abort);
          reject(err);
        },
      });
      // Stopping is best effort: the row already shows canceled or failed, and the server cleans up old pieces.
      const abort = (throwAway: boolean) => void upload.abort(throwAway).catch(() => {});
      aborts.add(abort);
      void upload
        .findPreviousUploads()
        .then((previous) => {
          if (stopped) return;
          if (previous.length > 0) upload.resumeFromPreviousUpload(previous[0]!);
          upload.start();
        })
        .catch(() => upload.start());
    });

  const sendBundle = async (indices: number[], bundleId: string): Promise<void> => {
    const items = indices.map((i) => req.files[i]!);
    for (let attempt = 0; ; attempt += 1) {
      if (stopped) return;
      const posting = postBundle(req, id, bundleId, items, (bytes) => {
        setSent(`b${bundleId}`, bytes);
        report();
      });
      const abort = () => posting.abort();
      aborts.add(abort);
      try {
        await posting.promise;
        aborts.delete(abort);
        setSent(`b${bundleId}`, 0);
        for (const i of indices) markFinished(i);
        report();
        return;
      } catch (err) {
        aborts.delete(abort);
        setSent(`b${bundleId}`, 0);
        report();
        const status = err instanceof UploadHttpError ? err.status : 0;
        // A dropped connection or a server hiccup is tried again; a refusal (bad name, no project) is not.
        const again = (status === 0 || status >= 500) && attempt < RETRY_DELAYS.length;
        if (stopped || !again) throw err;
        await new Promise((r) => setTimeout(r, RETRY_DELAYS[attempt]));
      }
    }
  };

  const plan = (): Job[] => {
    const jobs: Job[] = [];
    let bundle: number[] = [];
    let bundleBytes = 0;
    const flush = () => {
      if (bundle.length === 0) return;
      // The same files make the same bundle id, so a bundle sent again after a lost answer isn't placed twice.
      jobs.push({
        kind: 'bundle',
        indices: bundle,
        bundleId: `b-${id.slice(2, 14)}-${bundle[0]}-${bundle.length}`,
      });
      bundle = [];
      bundleBytes = 0;
    };
    req.files.forEach((f, i) => {
      if (finished.has(i)) return;
      if (f.file.size > BUNDLE_FILE_MAX) {
        jobs.push({ kind: 'file', index: i });
        return;
      }
      if (bundle.length >= BUNDLE_MAX_FILES || bundleBytes + f.file.size > BUNDLE_MAX_BYTES)
        flush();
      bundle.push(i);
      bundleBytes += f.file.size;
    });
    flush();
    return jobs;
  };

  const go = async () => {
    stopped = false;
    lastSample = { at: Date.now(), bytes: sentTotal };
    const queue = plan();
    let failure: unknown = null;
    const worker = async () => {
      while (!stopped && failure === null && queue.length > 0) {
        const job = queue.shift()!;
        try {
          if (job.kind === 'file') await sendFile(job.index);
          else await sendBundle(job.indices, job.bundleId);
        } catch (err) {
          failure = err;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(UPLOAD_PARALLEL, queue.length) }, worker));
    if (stopped) return;
    if (failure !== null) {
      for (const abort of aborts) abort(false);
      aborts.clear();
      setUploadRow(run, {
        state: 'failed',
        error: uploadErrorMessage(failure),
        speed: null,
        endedAt: new Date().toISOString(),
      });
      resolveDone();
      return;
    }
    try {
      await api.finishUploadBatch(id, req.projectId, req.targetDir, req.emptyDirs ?? []);
    } catch (err) {
      // The files are in; only the empty folders are missing. Say so: Retry only asks for the folders again.
      const reason = err instanceof Error && err.message ? ` (${err.message})` : '';
      setUploadRow(run, {
        state: 'failed',
        error: `The files are in, but the empty folders could not be made${reason}.`,
        speed: null,
        endedAt: new Date().toISOString(),
      });
      resolveDone();
      return;
    }
    setUploadRow(run, {
      state: 'done',
      bytesDone: total,
      speed: null,
      endedAt: new Date().toISOString(),
    });
    resolveDone();
  };

  localUploads.set(id, run);
  rows = [run.row, ...rows];
  emit();
  saveUploadsSoon(true);
  void go();
  return run.done;
}

function uploadErrorMessage(err: unknown): string {
  if (err instanceof UploadHttpError) {
    if (err.status === 0) return 'The connection dropped. Retry carries on where it stopped.';
    return err.body || `Upload failed (${err.status})`;
  }
  const res = (
    err as { originalResponse?: { getBody?: () => string; getStatus?: () => number } } | null
  )?.originalResponse;
  const body = res?.getBody?.()?.trim();
  if (body) return body;
  if (res?.getStatus?.() === 0 || /network|failed to fetch/i.test(String(err))) {
    return 'The connection dropped. Retry carries on where it stopped.';
  }
  return err instanceof Error ? err.message.split('\n')[0]! : 'Upload failed';
}

// ---- Download as zip: which skipped folders to include (remembered) ----

const INCLUDE_KEY = 'sink-zip-include';

export function loadZipInclude(): ZipSkipName[] {
  try {
    const raw = JSON.parse(localStorage.getItem(INCLUDE_KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter(isZipSkipName) : [];
  } catch {
    return [];
  }
}

export function saveZipInclude(include: readonly ZipSkipName[]): void {
  try {
    localStorage.setItem(INCLUDE_KEY, JSON.stringify(include.filter(isZipSkipName)));
  } catch {
    // Private mode: just don't remember.
  }
}

// ---- Formatting ----

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))}s`;
  const m = Math.floor(seconds / 60);
  if (m < 60) return `${m}m ${Math.round(seconds % 60)}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** The second line of a row, such as "12 MB of 40 MB · 4.2 MB/s · 8s left". */
export function describeTransfer(r: TransferRow): string {
  const parts: string[] = [];
  if (r.state === 'running') {
    if (r.bytesTotal !== null && r.bytesTotal > 0) {
      parts.push(`${formatBytes(r.bytesDone)} of ${formatBytes(r.bytesTotal)}`);
    } else if (r.bytesDone > 0) {
      parts.push(formatBytes(r.bytesDone));
    } else {
      parts.push(r.zip ? 'Listing files…' : 'Starting…');
    }
    if (r.speed !== null && r.speed > 0) {
      parts.push(`${formatBytes(r.speed)}/s`);
      if (r.bytesTotal !== null && r.bytesTotal > r.bytesDone) {
        parts.push(`${formatDuration((r.bytesTotal - r.bytesDone) / r.speed)} left`);
      }
    }
  } else if (r.state === 'done') {
    parts.push(
      `${r.readyToSave ? 'Ready to save' : 'Done'} · ${formatBytes(r.bytesTotal ?? r.bytesDone)}`,
    );
    if (r.skippedUnreadable > 0) {
      parts.push(
        `${r.skippedUnreadable} unreadable ${r.skippedUnreadable === 1 ? 'item' : 'items'} left out`,
      );
    }
  } else if (r.state === 'failed' && r.resumeByDrop) {
    parts.push('Paused by a reload');
    if (r.bytesTotal !== null)
      parts.push(`${formatBytes(r.bytesDone)} of ${formatBytes(r.bytesTotal)}`);
    parts.push('drop the same files on the same folder to carry on');
  } else if (r.leavesSink && r.error) {
    parts.push(r.error);
  } else if (r.state === 'failed') {
    parts.push(r.error ? `Failed: ${r.error}` : 'Failed');
  } else {
    parts.push('Canceled');
  }
  return parts.join(' · ');
}

export function transferPct(r: TransferRow): number | null {
  if (r.state === 'done') return 100;
  if (r.bytesTotal === null || r.bytesTotal <= 0) return null;
  return Math.min(100, (r.bytesDone / r.bytesTotal) * 100);
}
