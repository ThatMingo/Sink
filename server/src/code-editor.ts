import {
  parseUnifiedDiff,
  type FileDiff,
  type FileEncoding,
  type FileEol,
  type FileReadResponse,
  type FileWriteRequest,
  type FileWriteResponse,
  type ProjectSearchMatch,
  type ProjectSearchResponse,
  type WorkspaceStat,
} from '@sink/shared';
import { gitIgnored, runGit } from './git.js';
import { ProjectFiles, kindOf, toPosixRel, type InProject } from './project-files.js';
import { StoreError } from './store.js';
import { isWorkspaceCallError } from './workspace/errors.js';
import { workspaceHost } from './workspace/host.js';
import type { WatchConnection } from './workspace/live.js';

export const MAX_EDITOR_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_SEARCH_FILE_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_SEARCH_MATCHES = 300;
const MAX_SEARCH_VISITED = 20_000;
const MAX_SEARCH_DEPTH = 20;
/** How many files the search reads from the Workspace at the same time. */
const SEARCH_READ_AT_ONCE = 8;

export function detectEncodingAndDecode(buffer: Buffer): {
  binary: boolean;
  encoding: FileEncoding;
  text?: string;
} {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(3));
      return { binary: false, encoding: 'UTF-8 BOM', text };
    } catch {
      return { binary: true, encoding: 'UTF-8' };
    }
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    const text = new TextDecoder('utf-16le').decode(buffer.subarray(2));
    return { binary: false, encoding: 'UTF-16 LE', text };
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const body = buffer.subarray(2);
    const swapped = Buffer.allocUnsafe(body.length - (body.length % 2));
    for (let i = 0; i < swapped.length; i += 2) {
      swapped[i] = body[i + 1];
      swapped[i + 1] = body[i];
    }
    const text = new TextDecoder('utf-16le').decode(swapped);
    return { binary: false, encoding: 'UTF-16 BE', text };
  }

  // Binary heuristic: NUL byte in first 8 KB (or anywhere in small buffer)
  if (buffer.subarray(0, 8192).includes(0)) {
    return { binary: true, encoding: 'UTF-8' };
  }

  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return { binary: false, encoding: 'UTF-8', text };
  } catch {
    const text = buffer.toString('latin1');
    return { binary: false, encoding: 'Latin-1', text };
  }
}

export function detectEol(text: string): FileEol {
  const crlfIdx = text.indexOf('\r\n');
  if (crlfIdx !== -1) return 'CRLF';
  const lfIdx = text.indexOf('\n');
  const crIdx = text.indexOf('\r');
  if (crIdx !== -1 && (lfIdx === -1 || crIdx < lfIdx)) return 'CR';
  return 'LF';
}

export function normalizeToLf(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

export function applyEolAndEncode(
  lfText: string,
  encoding: FileEncoding = 'UTF-8',
  eol: FileEol = 'LF',
): Buffer {
  const withEol =
    eol === 'CRLF'
      ? lfText.replace(/\r?\n/g, '\r\n')
      : eol === 'CR'
        ? lfText.replace(/\r?\n/g, '\r')
        : lfText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  switch (encoding) {
    case 'UTF-8 BOM':
      return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(withEol, 'utf8')]);
    case 'UTF-16 LE':
      return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(withEol, 'utf16le')]);
    case 'UTF-16 BE': {
      const le = Buffer.from(withEol, 'utf16le');
      const be = Buffer.allocUnsafe(le.length);
      for (let i = 0; i < le.length; i += 2) {
        be[i] = le[i + 1];
        be[i + 1] = le[i];
      }
      return Buffer.concat([Buffer.from([0xfe, 0xff]), be]);
    }
    case 'Latin-1':
      return Buffer.from(withEol, 'latin1');
    case 'UTF-8':
    default:
      return Buffer.from(withEol, 'utf8');
  }
}

async function computeGitFileDiff(rootReal: string, relPosix: string): Promise<FileDiff | null> {
  let res = await runGit(rootReal, [
    'diff',
    '--no-ext-diff',
    '--unified=3',
    'HEAD',
    '--',
    relPosix,
  ]);
  if (!res.ok) {
    // Unborn branch fallback
    res = await runGit(rootReal, ['diff', '--no-ext-diff', '--unified=3', '--', relPosix]);
  }
  const diffText = res.stdout.toString('utf8');
  if (!diffText.trim()) return null;
  const parsed = parseUnifiedDiff(diffText);
  if (parsed.lines.length === 0) return null;
  return {
    path: relPosix,
    status: 'modified',
    additions: parsed.additions,
    deletions: parsed.deletions,
    unifiedDiff: diffText,
    lines: parsed.lines,
  };
}

/** How a file's details read, a link followed: its size and last change. */
function fileDetails(stat: WorkspaceStat): { size: number; mtimeMs: number } {
  return stat.type === 'symlink' && stat.target
    ? { size: stat.target.size, mtimeMs: stat.target.mtimeMs }
    : { size: stat.size, mtimeMs: stat.mtimeMs };
}

/** A file's bytes up to `max`, through the workspace service; null when it turned out bigger. */
async function readUpTo(
  files: ProjectFiles,
  p: InProject,
  max: number,
): Promise<{ data: Buffer; size: number; mtimeMs: number } | null> {
  try {
    return await files.client.readBytes(p.absPath, max, { within: files.rootReal });
  } catch (err) {
    if (isWorkspaceCallError(err) && err.kind === 'too_big') return null;
    throw files.error(err, [p]);
  }
}

export async function readProjectFile(
  projectRoot: string,
  relPath: string,
  opts: { includeGitDiff?: boolean } = {},
): Promise<FileReadResponse> {
  const files = await ProjectFiles.open(projectRoot);
  const p = files.path(relPath);
  const { stat, kind } = await files.need(p);
  if (kind === 'directory') {
    throw new StoreError('Cannot open a folder as a file', 400);
  }
  const details = fileDetails(stat);
  const tooLarge = (size: number, mtimeMs: number): FileReadResponse => ({
    path: p.relPosix,
    binary: false,
    tooLarge: true,
    sizeBytes: size,
    maxBytes: MAX_EDITOR_FILE_BYTES,
    encoding: 'UTF-8',
    eol: 'LF',
    mtimeMs,
  });
  if (details.size > MAX_EDITOR_FILE_BYTES) return tooLarge(details.size, details.mtimeMs);

  // The size and date come with the bytes, so they always belong together.
  const read = await readUpTo(files, p, MAX_EDITOR_FILE_BYTES);
  if (!read) return tooLarge(MAX_EDITOR_FILE_BYTES + 1, details.mtimeMs);
  const decoded = detectEncodingAndDecode(read.data);
  if (decoded.binary || decoded.text === undefined) {
    return {
      path: p.relPosix,
      binary: true,
      tooLarge: false,
      sizeBytes: read.size,
      maxBytes: MAX_EDITOR_FILE_BYTES,
      encoding: 'UTF-8',
      eol: 'LF',
      mtimeMs: read.mtimeMs,
    };
  }

  const eol = detectEol(decoded.text);
  const content = normalizeToLf(decoded.text);
  const diff = opts.includeGitDiff ? await computeGitFileDiff(files.rootReal, p.relPosix) : null;

  return {
    path: p.relPosix,
    binary: false,
    tooLarge: false,
    sizeBytes: read.size,
    maxBytes: MAX_EDITOR_FILE_BYTES,
    content,
    encoding: decoded.encoding,
    eol,
    mtimeMs: read.mtimeMs,
    ...(diff ? { diff } : {}),
  };
}

/**
 * Saves a file from the Code Editor (CODE-EDITOR.md "Saving"), through the workspace service: all at once, never
 * half a file, keeping the file's permissions. A file changed since it was opened isn't overwritten unless asked
 * (`force`); a save with nothing new leaves the file and its date alone.
 */
export async function writeProjectFile(
  projectRoot: string,
  req: FileWriteRequest,
): Promise<FileWriteResponse> {
  if (typeof req.content !== 'string') {
    throw new StoreError('File content must be a string', 400);
  }
  const files = await ProjectFiles.open(projectRoot);
  const p = files.path(req.path);

  const stat = await files.stat(p);
  const kind = stat ? kindOf(stat) : null;
  const before = stat && kind ? fileDetails(stat) : null;
  if (!req.force && typeof req.expectedMtimeMs === 'number') {
    // Exactly the date the editor was given: a near match could hide a save made moments later.
    if (!before || before.mtimeMs !== req.expectedMtimeMs) {
      return {
        ok: false,
        path: p.relPosix,
        mtimeMs: before?.mtimeMs ?? 0,
        conflict: true,
      };
    }
  }
  if (kind === 'directory') throw new StoreError('Cannot save over a folder', 400);

  const buffer = applyEolAndEncode(req.content, req.encoding ?? 'UTF-8', req.eol ?? 'LF');
  if (kind === 'file' && before?.size === buffer.length) {
    const current = await readUpTo(files, p, buffer.length);
    if (current?.data.equals(buffer)) {
      return { ok: true, path: p.relPosix, mtimeMs: current.mtimeMs };
    }
  }
  // The service saves only if the file is still as it was when opened, checked right before the save (review M2,
  // finding 2): an edit made between the check above and the save is never overwritten.
  const ifMatch =
    !req.force && typeof req.expectedMtimeMs === 'number' && before
      ? { mtimeMs: req.expectedMtimeMs, size: before.size }
      : undefined;
  let written;
  try {
    written = await files.write(p, buffer, { mkdirs: true, ...(ifMatch ? { ifMatch } : {}) });
  } catch (err) {
    if (ifMatch && err instanceof StoreError && err.statusCode === 412) {
      const now = await files.stat(p);
      return { ok: false, path: p.relPosix, mtimeMs: now?.mtimeMs ?? 0, conflict: true };
    }
    throw err;
  }
  return {
    ok: true,
    path: p.relPosix,
    mtimeMs: written.mtimeMs,
  };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * On-demand content search across working folder (`CODE-EDITOR.md` line 64):
 * no search index, skips Git-ignored files and folders.
 */
export async function searchInProjectFiles(
  projectRoot: string,
  query: string,
  opts: { matchCase?: boolean; wholeWord?: boolean; regex?: boolean; showHidden?: boolean } = {},
): Promise<ProjectSearchResponse> {
  const raw = query;
  if (!raw) {
    return { query: raw, matches: [], truncated: false };
  }

  let pattern: RegExp;
  try {
    let source = opts.regex ? raw : escapeRegExp(raw);
    if (opts.wholeWord) source = `\\b(?:${source})\\b`;
    pattern = new RegExp(source, opts.matchCase ? 'g' : 'gi');
  } catch (err) {
    throw new StoreError(
      `Invalid search pattern: ${err instanceof Error ? err.message : String(err)}`,
      400,
    );
  }

  const files = await ProjectFiles.open(projectRoot);

  const matches: ProjectSearchMatch[] = [];
  let truncated = false;
  let visited = 0;

  /** Every line of a file that matches, in order (a file that isn't text, or can't be read, has none). */
  const searchFile = async (relPosix: string, size: number): Promise<ProjectSearchMatch[]> => {
    if (size === 0 || size > MAX_SEARCH_FILE_BYTES) return [];
    let read;
    try {
      read = await readUpTo(files, files.path(relPosix), MAX_SEARCH_FILE_BYTES);
    } catch {
      return []; // Unreadable, or gone since it was listed.
    }
    if (!read) return [];
    const decoded = detectEncodingAndDecode(read.data);
    if (decoded.binary || decoded.text === undefined) return [];
    const found: ProjectSearchMatch[] = [];
    const lines = normalizeToLf(decoded.text).split('\n');
    for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
      const lineText = lines[lineIdx];
      pattern.lastIndex = 0;
      const m = pattern.exec(lineText);
      if (m) {
        found.push({
          path: relPosix,
          line: lineIdx + 1,
          column: m.index + 1,
          text: lineText.slice(0, 240),
        });
        if (found.length >= MAX_SEARCH_MATCHES) break;
      }
    }
    return found;
  };

  async function walk(dir: InProject, depth: number): Promise<void> {
    if (
      depth > MAX_SEARCH_DEPTH ||
      visited >= MAX_SEARCH_VISITED ||
      matches.length >= MAX_SEARCH_MATCHES
    ) {
      if (matches.length >= MAX_SEARCH_MATCHES) truncated = true;
      return;
    }

    let listed;
    try {
      listed = await files.list(dir);
    } catch {
      return;
    }

    const candidates: Array<{
      name: string;
      relPosix: string;
      isDirectory: boolean;
      size: number;
    }> = [];
    for (const e of listed) {
      if (e.name === '.git') continue;
      if (!opts.showHidden && e.name.startsWith('.')) continue;
      if (e.symlink) continue;
      const relChild = dir.relPosix ? `${dir.relPosix}/${e.name}` : e.name;
      candidates.push({
        name: e.name,
        relPosix: relChild,
        isDirectory: e.type === 'directory',
        size: e.type === 'file' ? e.size : 0,
      });
    }

    const checkPaths = candidates.map((c) => (c.isDirectory ? `${c.relPosix}/` : c.relPosix));
    const ignored =
      checkPaths.length > 0 ? await gitIgnored(files.rootReal, checkPaths) : new Set<string>();

    const subdirs: string[] = [];
    const toRead: Array<{ relPosix: string; size: number }> = [];
    for (const c of candidates) {
      if (ignored.has(c.relPosix) || ignored.has(`${c.relPosix}/`)) continue;
      visited += 1;
      if (visited > MAX_SEARCH_VISITED) {
        truncated = true;
        break;
      }
      if (c.isDirectory) subdirs.push(c.relPosix);
      else toRead.push(c);
    }

    // A few files at a time from the Workspace; their matches are added in the folder's order.
    for (let i = 0; i < toRead.length; i += SEARCH_READ_AT_ONCE) {
      if (matches.length >= MAX_SEARCH_MATCHES) {
        truncated = true;
        break;
      }
      const part = toRead.slice(i, i + SEARCH_READ_AT_ONCE);
      const found = await Promise.all(part.map((f) => searchFile(f.relPosix, f.size)));
      for (const list of found) {
        for (const match of list) {
          if (matches.length >= MAX_SEARCH_MATCHES) {
            truncated = true;
            break;
          }
          matches.push(match);
        }
      }
    }

    for (const sub of subdirs) {
      if (truncated) break;
      await walk(files.path(sub), depth + 1);
    }
  }

  await walk(files.path('', { allowRoot: true }), 0);
  return { query: raw, matches, truncated };
}

interface DirWatch {
  projectId: string;
  relDir: string;
  watch: WatchConnection | null;
  closed: boolean;
  watchedFiles: Set<string>;
  timers: Map<string, NodeJS.Timeout>;
}

/**
 * Watches ONLY the specific files open in the Code Editor (`CODE-EDITOR.md` line 34).
 * Watches the parent folder of each open file (in the workspace service) and filters events strictly to open
 * file names, so renames, atomic saves and deletes are all seen. After a lost connection the service can't say
 * what changed, so every open file of that folder is looked at again.
 */
export class OpenFilesWatchManager {
  private readonly clientWatches = new Map<string, Array<{ projectId: string; paths: string[] }>>();
  private readonly dirWatchers = new Map<string, DirWatch>();
  private readonly resolveProjectPath: (projectId: string) => string | null;
  private readonly onFileChanged: (
    projectId: string,
    relPath: string,
    exists: boolean,
    mtimeMs?: number,
  ) => void;

  constructor(opts: {
    resolveProjectPath: (projectId: string) => string | null;
    onFileChanged: (projectId: string, relPath: string, exists: boolean, mtimeMs?: number) => void;
  }) {
    this.resolveProjectPath = opts.resolveProjectPath;
    this.onFileChanged = opts.onFileChanged;
  }

  /** Every file one page wants to hear about, also of several projects (Preview can show another project's document). */
  setClientFiles(clientId: string, files: Array<{ projectId: string; paths: string[] }>): void {
    const clean = files.map((f) => ({
      projectId: f.projectId,
      paths: f.paths.map(toPosixRel).filter(Boolean),
    }));
    if (clean.every((f) => !f.projectId || f.paths.length === 0)) {
      this.clientWatches.delete(clientId);
    } else {
      this.clientWatches.set(clientId, clean);
    }
    this.reconcile();
  }

  removeClient(clientId: string): void {
    if (this.clientWatches.delete(clientId)) {
      this.reconcile();
    }
  }

  private reconcile(): void {
    // Build desired map: `${projectId}::${relDir}` -> Set<relPath>
    const desired = new Map<string, { projectId: string; relDir: string; files: Set<string> }>();
    for (const sub of [...this.clientWatches.values()].flat()) {
      for (const relPath of sub.paths) {
        const slash = relPath.lastIndexOf('/');
        const relDir = slash > 0 ? relPath.slice(0, slash) : '';
        const key = `${sub.projectId}::${relDir}`;
        let entry = desired.get(key);
        if (!entry) {
          entry = { projectId: sub.projectId, relDir, files: new Set() };
          desired.set(key, entry);
        }
        entry.files.add(relPath);
      }
    }

    // Close unneeded watchers
    for (const [key, w] of this.dirWatchers.entries()) {
      if (!desired.has(key)) {
        this.closeWatch(w);
        this.dirWatchers.delete(key);
      }
    }

    // Create or update desired watchers
    for (const [key, spec] of desired.entries()) {
      const existing = this.dirWatchers.get(key);
      if (existing) {
        existing.watchedFiles = spec.files;
        continue;
      }
      const projectRoot = this.resolveProjectPath(spec.projectId);
      if (!projectRoot) continue;
      const record: DirWatch = {
        projectId: spec.projectId,
        relDir: spec.relDir,
        watch: null,
        closed: false,
        watchedFiles: spec.files,
        timers: new Map(),
      };
      this.dirWatchers.set(key, record);
      void this.start(key, record, projectRoot);
    }
  }

  /** Starts watching once the folder is known to be inside the project; a folder that isn't is not watched. */
  private async start(key: string, record: DirWatch, projectRoot: string): Promise<void> {
    let files: ProjectFiles;
    let dir: InProject;
    try {
      await workspaceHost();
      files = await ProjectFiles.open(projectRoot);
      dir = files.path(record.relDir, { allowRoot: true });
      await files.needFolder(dir, 'Not a folder');
    } catch {
      if (this.dirWatchers.get(key) === record) this.dirWatchers.delete(key);
      return;
    }
    if (record.closed) return;

    const changed = (relPath: string) => {
      const prev = record.timers.get(relPath);
      if (prev) clearTimeout(prev);
      record.timers.set(
        relPath,
        setTimeout(() => {
          record.timers.delete(relPath);
          void this.report(files, record, relPath);
        }, 120),
      );
    };
    record.watch = files.client.watch(dir.absPath, {
      onChanges: (names) => {
        for (const name of names) {
          if (!name) {
            // Something changed, not known what: look at every open file here.
            for (const relPath of record.watchedFiles) changed(relPath);
            continue;
          }
          const relPath = record.relDir ? `${record.relDir}/${name}` : name;
          if (record.watchedFiles.has(relPath)) changed(relPath);
        }
      },
      onGone: () => {
        // The folder went away: its open files are gone too.
        for (const relPath of record.watchedFiles)
          this.onFileChanged(record.projectId, relPath, false, undefined);
        if (this.dirWatchers.get(key) === record) {
          this.closeWatch(record);
          this.dirWatchers.delete(key);
        }
      },
    });
  }

  private async report(files: ProjectFiles, record: DirWatch, relPath: string): Promise<void> {
    if (record.closed) return;
    let stat: WorkspaceStat | null;
    try {
      stat = await files.stat(files.path(relPath));
    } catch {
      return; // The Workspace can't say now; the next change tells.
    }
    if (record.closed) return;
    if (stat && kindOf(stat)) {
      this.onFileChanged(record.projectId, relPath, true, fileDetails(stat).mtimeMs);
    } else {
      this.onFileChanged(record.projectId, relPath, false, undefined);
    }
  }

  private closeWatch(w: DirWatch): void {
    w.closed = true;
    for (const t of w.timers.values()) clearTimeout(t);
    w.timers.clear();
    w.watch?.close();
  }

  getActiveWatcherCount(): number {
    return this.dirWatchers.size;
  }

  closeAll(): void {
    for (const w of this.dirWatchers.values()) this.closeWatch(w);
    this.dirWatchers.clear();
    this.clientWatches.clear();
  }
}
