import path from 'node:path';
import {
  WORKSPACE_ERROR_STATUS,
  type WorkspaceEntry,
  type WorkspaceStat,
  type WorkspaceIfMatch,
  type WorkspaceWritten,
} from '@sink/shared';
import type { Readable } from 'node:stream';
import { StoreError } from './store.js';
import type { CallOptions, WorkspaceClient } from './workspace/client.js';
import { isWorkspaceCallError } from './workspace/errors.js';
import { workspaceHost } from './workspace/host.js';

/**
 * A project's files, through the workspace service (M2-PLAN.md, step M2c). Sink never looks at a project folder on
 * its own disk: every call goes to the service and names the project folder as `within`, so the service itself
 * refuses a path that leads out of it, links resolved, in the same step as the work. Sink checks only how a path is
 * written (no `..`, no empty parts) before it asks.
 *
 * The answers' failures become Sink's own messages, with the project's paths in them, never the Workspace's full
 * paths.
 */

/** A path inside a project: its full path (to send to the service) and its path in the project ("src/a.ts"). */
export interface InProject {
  absPath: string;
  relPosix: string;
}

export function toPosixRel(relPath: string): string {
  return relPath
    .split(path.sep)
    .join('/')
    .replace(/^\/+|\/+$/g, '');
}

export function validateSingleName(name: string): string {
  const clean = typeof name === 'string' ? name.trim() : '';
  if (!clean || clean === '.' || clean === '..' || /[/\\\0]/.test(clean)) {
    throw new StoreError('Invalid file or folder name', 400);
  }
  return clean;
}

/**
 * A free name for a copy (`FILE-EXPLORER.md`: "Pasting, duplicating or dropping an item where its name already
 * exists never overwrites. The new item's name gets 'copy' added."). `taken` says whether a name is in use.
 */
export function copyName(taken: (name: string) => boolean, baseName: string): string {
  if (!taken(baseName)) return baseName;
  // Keeps dotfiles like `.env` whole: the leading dot is not an extension.
  const lastDot = baseName.lastIndexOf('.');
  const hasExt = lastDot > 0;
  const stem = hasExt ? baseName.slice(0, lastDot) : baseName;
  const ext = hasExt ? baseName.slice(lastDot) : '';
  const first = `${stem} copy${ext}`;
  if (!taken(first)) return first;
  for (let n = 2; n < 10_000; n += 1) {
    const candidate = `${stem} copy ${n}${ext}`;
    if (!taken(candidate)) return candidate;
  }
  return `${stem} copy ${Date.now()}${ext}`;
}

/** What a path is, a link followed: null when nothing is there (or a link leads nowhere, or out of the project). */
export function kindOf(stat: WorkspaceStat): 'file' | 'directory' | 'other' | null {
  if (stat.type !== 'symlink') return stat.type;
  return stat.target?.type ?? null;
}

export class ProjectFiles {
  private constructor(
    readonly client: WorkspaceClient,
    /** The project folder, links resolved: what every call names as `within`. */
    readonly rootReal: string,
  ) {}

  /** The project folder must exist (404 otherwise). */
  static async open(projectRoot: string): Promise<ProjectFiles> {
    let client: WorkspaceClient;
    let real: string | null;
    try {
      ({ client } = await workspaceHost());
      [real] = await client.realpaths([path.resolve(projectRoot)]);
    } catch (err) {
      throw fileError(err, []);
    }
    const missing = new StoreError('Project folder does not exist on disk', 404);
    if (!real) throw missing;
    const stat = await client.stat(real).catch((err: unknown) => {
      if (isWorkspaceCallError(err) && err.kind === 'not_found') throw missing;
      throw fileError(err, []);
    });
    if (stat.type !== 'directory') throw missing;
    return new ProjectFiles(client, real);
  }

  /**
   * A path in the project, written plainly: no `..`, no `.`, no empty parts, no zero bytes. Only how it is written
   * is checked here; where it leads is checked by the service on every call.
   */
  path(relPath: string, opts: { allowRoot?: boolean } = {}): InProject {
    const raw = typeof relPath === 'string' ? relPath : '';
    if (raw.includes('\0')) throw new StoreError('Invalid path', 400);
    const trimmed = raw.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!trimmed) {
      if (opts.allowRoot) return { absPath: this.rootReal, relPosix: '' };
      throw new StoreError('Path is required', 400);
    }
    const segments = trimmed.split('/');
    if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
      throw new StoreError('Invalid path segments', 400);
    }
    return { absPath: path.posix.join(this.rootReal, ...segments), relPosix: segments.join('/') };
  }

  /** The path of a name inside a folder of the project. */
  child(dir: InProject, name: string): InProject {
    return this.path(dir.relPosix ? `${dir.relPosix}/${name}` : name);
  }

  /** What is at a path (a link itself, with where it leads when that stays in the project); null when nothing. */
  async stat(p: InProject, opts?: CallOptions): Promise<WorkspaceStat | null> {
    try {
      return await this.client.stat(p.absPath, { ...opts, within: this.rootReal });
    } catch (err) {
      if (isWorkspaceCallError(err) && err.kind === 'not_found') return null;
      throw this.error(err, [p]);
    }
  }

  /**
   * What must be at a path, a link followed: 404 when nothing is there, 403 when a link leads out of the project.
   */
  async need(p: InProject): Promise<{ stat: WorkspaceStat; kind: 'file' | 'directory' | 'other' }> {
    const stat = await this.stat(p);
    if (!stat) throw new StoreError('File or folder not found', 404);
    const kind = kindOf(stat);
    if (kind) return { stat, kind };
    // A link whose end isn't shown: it leads nowhere, or out of the project.
    const [real] = await this.client.realpaths([p.absPath]).catch((err: unknown) => {
      throw this.error(err, [p]);
    });
    const rel = real === null ? null : path.posix.relative(this.rootReal, real);
    if (rel === null || rel.startsWith('..') || path.posix.isAbsolute(rel))
      throw new StoreError('Path resolves outside project folder', 403);
    throw new StoreError('File or folder not found', 404);
  }

  /** A folder that must exist (a link to one is fine): 400 when it is something else. */
  async needFolder(p: InProject, notFolder: string): Promise<void> {
    const { kind } = await this.need(p);
    if (kind !== 'directory') throw new StoreError(notFolder, 400);
  }

  async list(dir: InProject): Promise<WorkspaceEntry[]> {
    try {
      return (await this.client.list(dir.absPath, { within: this.rootReal })).entries;
    } catch (err) {
      throw this.error(err, [dir]);
    }
  }

  /** The names in a folder, to pick free ones. */
  async names(dir: InProject): Promise<Set<string>> {
    return new Set((await this.list(dir)).map((e) => e.name));
  }

  async mkdir(p: InProject, opts: { recursive?: boolean } = {}): Promise<void> {
    try {
      await this.client.mkdir({ path: p.absPath, within: this.rootReal, ...opts });
    } catch (err) {
      throw this.error(err, [p]);
    }
  }

  async write(
    p: InProject,
    body: string | Buffer | Readable,
    opts: CallOptions & { exclusive?: boolean; mkdirs?: boolean; ifMatch?: WorkspaceIfMatch } = {},
  ): Promise<WorkspaceWritten> {
    try {
      return await this.client.write(p.absPath, body, { ...opts, within: this.rootReal });
    } catch (err) {
      throw this.error(err, [p]);
    }
  }

  async rename(from: InProject, to: InProject): Promise<void> {
    try {
      await this.client.rename({ from: from.absPath, to: to.absPath, within: this.rootReal });
    } catch (err) {
      throw this.error(err, [from, to]);
    }
  }

  async copy(from: InProject, to: InProject): Promise<void> {
    try {
      // Folders can take a while: as long as a big copy needs.
      await this.client.copy(
        { from: from.absPath, to: to.absPath, within: this.rootReal },
        { timeoutMs: 30 * 60_000 },
      );
    } catch (err) {
      throw this.error(err, [from, to]);
    }
  }

  async delete(p: InProject): Promise<void> {
    try {
      await this.client.delete(
        { path: p.absPath, recursive: true, within: this.rootReal },
        { timeoutMs: 30 * 60_000 },
      );
    } catch (err) {
      throw this.error(err, [p]);
    }
  }

  /** A failed call as Sink's own message, with the project's paths in place of the Workspace's full paths. */
  error(err: unknown, paths: InProject[]): StoreError {
    return fileError(err, [
      ...paths.map((p): [string, string] => [p.absPath, p.relPosix || 'The project folder']),
      [this.rootReal, 'The project folder'],
    ]);
  }
}

/**
 * A failed call to the service as a `StoreError`, with the status its kind stands for. `shown` replaces full paths
 * in the message with the names the person knows (longest first, so a file's path wins over its folder's).
 */
export function fileError(err: unknown, shown: Array<[string, string]>): StoreError {
  if (err instanceof StoreError) return err;
  if (!isWorkspaceCallError(err)) {
    return new StoreError(err instanceof Error ? err.message : String(err), 500);
  }
  const status = WORKSPACE_ERROR_STATUS[err.kind];
  switch (err.kind) {
    case 'not_found':
      return new StoreError('File or folder not found', status);
    case 'not_allowed':
      // The service says "Outside …" for a path that leads out of the project, "not allowed" when the disk refuses.
      return new StoreError(
        err.message.startsWith('Outside ')
          ? 'Path resolves outside project folder'
          : 'Not allowed: the Workspace refused it',
        status,
      );
    default: {
      let message = err.message;
      for (const [abs, name] of [...shown].sort((a, b) => b[0].length - a[0].length)) {
        message = message.split(abs).join(name);
      }
      return new StoreError(message, status);
    }
  }
}
