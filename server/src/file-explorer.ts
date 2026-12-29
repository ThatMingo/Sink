import fs from 'node:fs';
import path from 'node:path';
import type {
  FileFindResponse,
  FileMarksResponse,
  FileTreeEntry,
  FileTreeResponse,
} from '@sink/shared';
import { gitIgnored, runGit, splitNul } from './git.js';
import {
  ProjectFiles,
  copyName,
  toPosixRel,
  validateSingleName,
  type InProject,
} from './project-files.js';
import { StoreError } from './store.js';
import { workspaceHost } from './workspace/host.js';
import type { WatchConnection } from './workspace/live.js';

export { toPosixRel, validateSingleName };

const MAX_FIND_RESULTS = 500;
const MAX_FIND_VISITED = 20_000;
const MAX_FIND_DEPTH = 20;

function compareEntries(a: FileTreeEntry, b: FileTreeEntry): number {
  if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
  return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
}

/** One entry of a folder, with what the Files Panel adds: its last change, and whether it is a link. */
export interface ListedEntry {
  entry: FileTreeEntry;
  /** A link's: what it leads to. 0 for a link that leads nowhere. */
  mtimeMs: number;
  symlink: boolean;
  /** A link that leads nowhere. */
  broken: boolean;
}

/** A folder's entries (FILE-EXPLORER.md), through the workspace service, with Git's ignore marks. */
export async function readProjectDirectory(
  projectRoot: string,
  relPath: string,
  showHidden: boolean,
): Promise<{ files: ProjectFiles; path: string; entries: ListedEntry[] }> {
  const files = await ProjectFiles.open(projectRoot);
  const dir = files.path(relPath, { allowRoot: true });
  await files.needFolder(dir, 'Path is not a directory');
  const listed = (await files.list(dir))
    .filter((e) => showHidden || !e.name.startsWith('.'))
    .map((e) => ({ e, relPosix: dir.relPosix ? `${dir.relPosix}/${e.name}` : e.name }));

  // Query Git ignore status in one batch (append `/` for directories so directory rules match)
  const checkPaths = listed.map(({ e, relPosix }) =>
    e.type === 'directory' ? `${relPosix}/` : relPosix,
  );
  const ignoredSet = await gitIgnored(files.rootReal, checkPaths);

  const entries: ListedEntry[] = listed.map(({ e, relPosix }) => ({
    entry: {
      name: e.name,
      path: relPosix,
      isDirectory: e.type === 'directory',
      isHidden: e.name.startsWith('.'),
      isIgnored: e.name === '.git' || ignoredSet.has(relPosix) || ignoredSet.has(`${relPosix}/`),
      // A link that leads nowhere shows as a file, without a size.
      ...(e.type === 'directory' || e.broken ? {} : { size: e.size }),
    },
    mtimeMs: e.mtimeMs,
    symlink: e.symlink === true,
    broken: e.broken === true,
  }));
  entries.sort((x, y) => compareEntries(x.entry, y.entry));
  return { files, path: dir.relPosix, entries };
}

export async function listProjectDirectory(
  projectRoot: string,
  relPath: string,
  showHidden: boolean,
): Promise<FileTreeResponse> {
  const listed = await readProjectDirectory(projectRoot, relPath, showHidden);
  return { path: listed.path, entries: listed.entries.map((e) => e.entry) };
}

/**
 * On-demand file name search (`FILE-EXPLORER.md`: no index kept, skips Git-ignored folders). Links are not
 * followed, so a link can't send the search round in circles.
 */
export async function findProjectFiles(
  projectRoot: string,
  query: string,
  showHidden: boolean,
): Promise<FileFindResponse> {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return { query, paths: [] };
  }

  const files = await ProjectFiles.open(projectRoot);
  const matches: string[] = [];
  let visited = 0;

  async function walk(dir: InProject, depth: number): Promise<void> {
    if (
      depth > MAX_FIND_DEPTH ||
      visited >= MAX_FIND_VISITED ||
      matches.length >= MAX_FIND_RESULTS
    ) {
      return;
    }

    let listed;
    try {
      listed = await files.list(dir);
    } catch {
      // A folder that can't be read (or went away) is left out, as before.
      return;
    }

    const candidates: Array<{ name: string; relPosix: string; isDirectory: boolean }> = [];
    for (const e of listed) {
      if (e.name === '.git') continue;
      if (!showHidden && e.name.startsWith('.')) continue;
      if (e.symlink) continue;
      const relChild = dir.relPosix ? `${dir.relPosix}/${e.name}` : e.name;
      candidates.push({ name: e.name, relPosix: relChild, isDirectory: e.type === 'directory' });
    }

    const dirCheckPaths = candidates.filter((c) => c.isDirectory).map((c) => `${c.relPosix}/`);
    const ignoredDirs =
      dirCheckPaths.length > 0
        ? await gitIgnored(files.rootReal, dirCheckPaths)
        : new Set<string>();

    const subdirs: string[] = [];
    for (const c of candidates) {
      visited += 1;
      if (visited > MAX_FIND_VISITED || matches.length >= MAX_FIND_RESULTS) break;
      if (c.isDirectory) {
        if (ignoredDirs.has(c.relPosix) || ignoredDirs.has(`${c.relPosix}/`)) {
          continue;
        }
        subdirs.push(c.relPosix);
      } else if (c.name.toLowerCase().includes(needle)) {
        matches.push(c.relPosix);
      }
    }

    for (const sub of subdirs) {
      if (visited >= MAX_FIND_VISITED || matches.length >= MAX_FIND_RESULTS) break;
      await walk(files.path(sub), depth + 1);
    }
  }

  await walk(files.path('', { allowRoot: true }), 0);
  matches.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

  return { query, paths: matches };
}

export async function createProjectEntry(
  projectRoot: string,
  parentRelPath: string,
  name: string,
  kind: 'file' | 'folder',
): Promise<{ path: string; name: string; isDirectory: boolean }> {
  const cleanName = validateSingleName(name);
  const files = await ProjectFiles.open(projectRoot);
  const parent = files.path(parentRelPath, { allowRoot: true });
  await files.needFolder(parent, 'Parent path is not a folder');
  const target = files.child(parent, cleanName);
  const exists = new StoreError(`"${cleanName}" already exists`, 409);
  if (await files.stat(target)) throw exists;
  try {
    if (kind === 'folder') await files.mkdir(target);
    else await files.write(target, '', { exclusive: true });
  } catch (err) {
    // Made by someone else in the meantime.
    if (err instanceof StoreError && err.statusCode === 409) throw exists;
    throw err;
  }
  return { path: target.relPosix, name: cleanName, isDirectory: kind === 'folder' };
}

export async function renameProjectEntry(
  projectRoot: string,
  relPath: string,
  newName: string,
): Promise<{ oldPath: string; newPath: string }> {
  const cleanName = validateSingleName(newName);
  const files = await ProjectFiles.open(projectRoot);
  const src = files.path(relPath);
  if (!(await files.stat(src))) throw new StoreError('File or folder not found', 404);
  const parentPosix = src.relPosix.includes('/')
    ? src.relPosix.slice(0, src.relPosix.lastIndexOf('/'))
    : '';
  const dstRel = parentPosix ? `${parentPosix}/${cleanName}` : cleanName;
  if (dstRel === src.relPosix) {
    return { oldPath: src.relPosix, newPath: dstRel };
  }
  const dst = files.path(dstRel);
  const exists = new StoreError(`"${cleanName}" already exists`, 409);
  if (await files.stat(dst)) throw exists;
  try {
    await files.rename(src, dst);
  } catch (err) {
    if (err instanceof StoreError && err.statusCode === 409) throw exists;
    throw err;
  }
  return { oldPath: src.relPosix, newPath: dst.relPosix };
}

/** The folder items are moved or copied into, and the items, checked: every item must exist. */
async function prepareTransfer(
  files: ProjectFiles,
  relPaths: string[],
  targetDirRel: string,
  verb: string,
): Promise<{ targetDir: InProject; sources: InProject[] }> {
  const targetDir = files.path(targetDirRel, { allowRoot: true });
  await files.needFolder(targetDir, 'Target is not a folder');
  const sources: InProject[] = [];
  for (const rel of relPaths) {
    const src = files.path(rel);
    if (!(await files.stat(src))) throw new StoreError('File or folder not found', 404);
    // Refuse moving a folder into itself or its own descendant
    if (targetDir.relPosix === src.relPosix || targetDir.relPosix.startsWith(`${src.relPosix}/`)) {
      throw new StoreError(`Cannot ${verb} "${src.relPosix}" into itself`, 400);
    }
    sources.push(src);
  }
  return { targetDir, sources };
}

export async function moveProjectEntries(
  projectRoot: string,
  relPaths: string[],
  targetDirRel: string,
): Promise<Array<{ from: string; to: string }>> {
  const files = await ProjectFiles.open(projectRoot);
  const { targetDir, sources } = await prepareTransfer(files, relPaths, targetDirRel, 'move');
  const taken = await files.names(targetDir);
  const moves: Array<{ from: string; to: string }> = [];
  for (const src of sources) {
    const parentPosix = src.relPosix.includes('/')
      ? src.relPosix.slice(0, src.relPosix.lastIndexOf('/'))
      : '';
    if (parentPosix === targetDir.relPosix) {
      continue;
    }
    const finalName = copyName((n) => taken.has(n), path.posix.basename(src.relPosix));
    taken.add(finalName);
    const dst = files.child(targetDir, finalName);
    await files.rename(src, dst);
    moves.push({ from: src.relPosix, to: dst.relPosix });
  }
  return moves;
}

export async function copyProjectEntries(
  projectRoot: string,
  relPaths: string[],
  targetDirRel: string,
): Promise<Array<{ from: string; to: string }>> {
  const files = await ProjectFiles.open(projectRoot);
  const { targetDir, sources } = await prepareTransfer(files, relPaths, targetDirRel, 'copy');
  const taken = await files.names(targetDir);
  const copies: Array<{ from: string; to: string }> = [];
  for (const src of sources) {
    const finalName = copyName((n) => taken.has(n), path.posix.basename(src.relPosix));
    taken.add(finalName);
    const dst = files.child(targetDir, finalName);
    await files.copy(src, dst);
    copies.push({ from: src.relPosix, to: dst.relPosix });
  }
  return copies;
}

export async function deleteProjectEntries(
  projectRoot: string,
  relPaths: string[],
): Promise<string[]> {
  const files = await ProjectFiles.open(projectRoot);
  const deleted: string[] = [];
  for (const rel of relPaths) {
    const src = files.path(rel);
    if (!(await files.stat(src))) throw new StoreError('File or folder not found', 404);
    await files.delete(src);
    deleted.push(src.relPosix);
  }
  return deleted;
}

/**
 * One dropped file: its path inside the drop ("photo.png", or "assets/img/photo.png" when a
 * folder was dropped) and its bytes, in memory or in a temporary file of Sink's that is sent to the Workspace.
 */
export interface UploadedProjectFile {
  originalName: string;
  /** Path inside the drop, "/"-separated. Defaults to originalName. */
  relativePath?: string;
  buffer?: Buffer;
  tempPath?: string;
}

/** How many dropped files are sent to the Workspace at the same time. */
const PLACE_AT_ONCE = 8;

/** As long as a big file may take to reach the Workspace. */
const PLACE_TIMEOUT_MS = 30 * 60_000;

async function placeUploadedFile(
  files: ProjectFiles,
  file: UploadedProjectFile,
  dst: InProject,
): Promise<void> {
  if (file.tempPath) {
    const size = (await fs.promises.stat(file.tempPath)).size;
    const written = await files.write(dst, fs.createReadStream(file.tempPath), {
      exclusive: true,
      mkdirs: true,
      timeoutMs: PLACE_TIMEOUT_MS,
    });
    // The upload's own copy goes only once the Workspace holds all of it (review M2, finding 7).
    if (written.size !== size)
      throw new StoreError(
        `${file.originalName}: only ${written.size} of ${size} bytes were saved`,
        500,
      );
    await fs.promises.rm(file.tempPath, { force: true });
    return;
  }
  await files.write(dst, file.buffer ?? Buffer.alloc(0), { exclusive: true, mkdirs: true });
}

/**
 * What a drop has decided so far: each top-level item's final name. A resumable
 * upload places its files one at a time, so it keeps this between calls.
 */
export interface UploadBatchState {
  topNames: Map<string, string>;
  reserved: Set<string>;
}

export function newUploadBatchState(): UploadBatchState {
  return { topNames: new Map(), reserved: new Set() };
}

/**
 * Copies dropped files and folders into a folder of the project (`FILE-EXPLORER.md`: "Dropping
 * files from Finder onto a folder in the tree copies them into that folder"; "never overwrites").
 * Each top-level dropped item whose name is taken gets "copy" added; a dropped folder keeps its
 * inner structure, and its empty folders too (`emptyDirs`). Returns the top-level items made.
 */
export async function saveUploadedProjectFiles(
  projectRoot: string,
  targetDirRel: string,
  uploaded: UploadedProjectFile[],
  emptyDirs: string[] = [],
  batch: UploadBatchState = newUploadBatchState(),
): Promise<Array<{ name: string; path: string }>> {
  const files = await ProjectFiles.open(projectRoot);
  const targetDir = files.path(targetDirRel, { allowRoot: true });
  await files.needFolder(targetDir, 'Target is not a folder');
  const segmentsOf = (rel: string): string[] =>
    rel
      .split(/[\\/]+/)
      .filter((seg) => seg !== '' && seg !== '.')
      .map((seg) => validateSingleName(seg));

  // Check every path before anything is written.
  const entries = uploaded.map((file) => {
    const segs = segmentsOf(file.relativePath || path.basename(file.originalName || 'file'));
    if (segs.length === 0) throw new StoreError('Invalid file or folder name', 400);
    return { file, segs };
  });
  const dirEntries = emptyDirs.map((rel) => segmentsOf(rel)).filter((segs) => segs.length > 0);

  // Every name is chosen in one go after the folder is read, so two parts of the same drop that arrive together
  // never pick the same name: one final name per top-level item, so a dropped folder's files stay together.
  const taken = await files.names(targetDir);
  const { topNames, reserved } = batch;
  const freshName = (base: string): string => {
    const name = copyName((n) => taken.has(n) || reserved.has(n), base);
    reserved.add(name);
    return name;
  };
  const topFinal = (top: string): string => {
    let name = topNames.get(top);
    if (name === undefined) {
      name = freshName(top);
      topNames.set(top, name);
    }
    return name;
  };
  const under = (...parts: string[]) =>
    files.path([targetDir.relPosix, ...parts].filter(Boolean).join('/'));

  const saved = new Map<string, { name: string; path: string }>();
  const record = (name: string) => {
    const rel = under(name).relPosix;
    if (!saved.has(rel)) saved.set(rel, { name, path: rel });
  };
  const placements = entries.map(({ file, segs }) => {
    const [top, ...rest] = segs;
    // The same file name dropped twice: the second one is its own top-level item.
    const name = rest.length === 0 && topNames.has(top) ? freshName(top) : topFinal(top);
    record(name);
    return { file, dst: under(name, ...rest) };
  });
  const folders = dirEntries.map((segs) => {
    const [top, ...rest] = segs;
    const name = topFinal(top);
    record(name);
    return under(name, ...rest);
  });

  // A few at a time: each file is its own save in the Workspace, and a folder of small files shouldn't wait for
  // them one by one. Every name was chosen above, so the order doesn't matter.
  // After a failure no new file starts, and the answer waits for the ones on their way.
  let next = 0;
  let failure: { err: unknown } | null = null;
  const worker = async () => {
    while (!failure && next < placements.length) {
      const { file, dst } = placements[next++]!;
      await placeUploadedFile(files, file, dst).catch((err: unknown) => {
        failure ??= { err };
      });
    }
  };
  await Promise.all(Array.from({ length: Math.min(PLACE_AT_ONCE, placements.length) }, worker));
  if (failure) throw (failure as { err: unknown }).err;
  for (const dir of folders) await files.mkdir(dir, { recursive: true });
  return [...saved.values()];
}

/**
 * Computes Git status marks ONLY for the visible rows requested (`FILE-EXPLORER.md` line 31).
 */
export async function getVisibleGitMarks(
  projectRoot: string,
  visiblePaths: string[],
): Promise<FileMarksResponse> {
  if (visiblePaths.length === 0) {
    return { git: {}, dirtyDirs: [] };
  }
  const files = await ProjectFiles.open(projectRoot);
  const res = await runGit(files.rootReal, ['status', '--porcelain=v1', '-z', '-uall']);
  if (!res.ok) {
    return { git: {}, dirtyDirs: [] };
  }

  const statusByFile = new Map<string, string>();
  const tokens = splitNul(res.stdout);
  for (let i = 0; i < tokens.length; i += 1) {
    const entry = tokens[i];
    if (entry.length < 4) continue;
    const x = entry[0];
    const y = entry[1];
    const filePath = toPosixRel(entry.slice(3));
    if (x === 'R' || x === 'C') {
      // Porcelain -z puts old path in next NUL token
      i += 1;
    }
    let letter = '';
    if (x === '?' && y === '?') letter = 'U';
    else if (x === 'U' || y === 'U' || (x === 'A' && y === 'A') || (x === 'D' && y === 'D'))
      letter = 'C';
    else if (y !== ' ' && y !== '?') letter = y;
    else if (x !== ' ' && x !== '?') letter = x;

    if (filePath && letter) {
      statusByFile.set(filePath, letter);
    }
  }

  const git: Record<string, string> = {};
  const dirtyDirs: string[] = [];
  const visibleSet = new Set(visiblePaths.map(toPosixRel));

  for (const p of visibleSet) {
    const direct = statusByFile.get(p);
    if (direct) {
      git[p] = direct;
    }
  }

  // Mark visible folders that contain any dirty descendant
  const dirtyAncestorSet = new Set<string>();
  for (const dirtyPath of statusByFile.keys()) {
    let slash = dirtyPath.lastIndexOf('/');
    while (slash > 0) {
      const anc = dirtyPath.slice(0, slash);
      dirtyAncestorSet.add(anc);
      slash = anc.lastIndexOf('/');
    }
  }
  for (const p of visibleSet) {
    if (dirtyAncestorSet.has(p)) {
      dirtyDirs.push(p);
    }
  }

  return { git, dirtyDirs };
}

/**
 * Ref-counted folder watcher manager.
 * Watches a project folder ONLY while at least one client has File Explorer shown in full. The watching itself
 * happens in the workspace service (`/v1/fs/watch`), which keeps watching across a lost connection and says
 * "something changed" after one.
 */
export class ProjectFsWatchManager {
  private readonly watchers = new Map<
    string,
    {
      watch: WatchConnection | null;
      closed: boolean;
      clients: Set<string>;
      pendingPaths: Set<string>;
      timer: NodeJS.Timeout | null;
    }
  >();
  private readonly clientWatchProject = new Map<string, string>();
  private readonly resolveProjectPath: (projectId: string) => string | null;
  private readonly onChanged: (projectId: string, paths: string[]) => void;

  constructor(opts: {
    resolveProjectPath: (projectId: string) => string | null;
    onChanged: (projectId: string, paths: string[]) => void;
  }) {
    this.resolveProjectPath = opts.resolveProjectPath;
    this.onChanged = opts.onChanged;
  }

  setClientWatch(clientId: string, projectId: string | null): void {
    const prev = this.clientWatchProject.get(clientId);
    if (prev === projectId) return;
    if (prev) {
      this.detachClient(clientId, prev);
    }
    if (!projectId) {
      this.clientWatchProject.delete(clientId);
      return;
    }
    this.clientWatchProject.set(clientId, projectId);
    const existing = this.watchers.get(projectId);
    if (existing) {
      existing.clients.add(clientId);
      return;
    }

    const folderPath = this.resolveProjectPath(projectId);
    if (!folderPath) return;

    const entry = {
      watch: null as WatchConnection | null,
      closed: false,
      clients: new Set<string>([clientId]),
      pendingPaths: new Set<string>(),
      timer: null as NodeJS.Timeout | null,
    };
    this.watchers.set(projectId, entry);

    const emitChange = (name: string) => {
      const rel = toPosixRel(name);
      if (rel === '.git' || rel.startsWith('.git/')) return;
      entry.pendingPaths.add(rel);
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = setTimeout(() => {
        entry.timer = null;
        const paths = Array.from(entry.pendingPaths);
        entry.pendingPaths.clear();
        if (paths.length > 0) {
          this.onChanged(projectId, paths);
        }
      }, 150);
    };
    const forget = () => {
      if (this.watchers.get(projectId) !== entry) return;
      if (entry.timer) clearTimeout(entry.timer);
      this.watchers.delete(projectId);
    };

    // The service may still be starting: the watch begins once it runs. A folder that isn't there (or can't be
    // watched) isn't watched, as before; the next time the File Explorer is shown in full it is tried again.
    void workspaceHost().then(({ client }) => {
      if (entry.closed) return;
      entry.watch = client.watch(path.resolve(folderPath), {
        recursive: true,
        onChanges: (names) => {
          for (const name of names) emitChange(name);
        },
        onGone: forget,
      });
    }, forget);
  }

  removeClient(clientId: string): void {
    const prev = this.clientWatchProject.get(clientId);
    if (prev) {
      this.detachClient(clientId, prev);
      this.clientWatchProject.delete(clientId);
    }
  }

  private detachClient(clientId: string, projectId: string): void {
    const entry = this.watchers.get(projectId);
    if (!entry) return;
    entry.clients.delete(clientId);
    if (entry.clients.size === 0) {
      this.closeEntry(entry);
      this.watchers.delete(projectId);
    }
  }

  private closeEntry(entry: {
    watch: WatchConnection | null;
    closed: boolean;
    timer: NodeJS.Timeout | null;
  }): void {
    entry.closed = true;
    if (entry.timer) clearTimeout(entry.timer);
    entry.watch?.close();
  }

  getActiveWatcherCount(): number {
    return this.watchers.size;
  }

  closeAll(): void {
    for (const entry of this.watchers.values()) this.closeEntry(entry);
    this.watchers.clear();
    this.clientWatchProject.clear();
  }
}
