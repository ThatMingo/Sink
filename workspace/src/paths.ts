import fs from 'node:fs';
import path from 'node:path';
import { WorkspaceError, fromSystemError } from './http.js';

/**
 * Where the service may work: only inside its roots (for example the projects folder and the storage folder).
 * Core keeps its own rules (private names, project folders); this is a second fence, so a mistake in Core can't
 * reach the rest of the Workspace box. It is not a wall against agents: they can do anything in the box anyway.
 */
export interface Roots {
  /** The roots as given, for `hello`. */
  readonly given: readonly string[];
  /** The same, with links resolved, for the checks. */
  readonly real: readonly string[];
}

/**
 * The roots, made when missing. The service makes them itself, as the user it runs as, so Core never touches the
 * Workspace's folders, not even at its start (review M2, finding 6). A root it can't make stops the service with the
 * reason; Core then tries again.
 */
export function makeRoots(given: readonly string[]): Roots {
  for (const root of given)
    if (!path.isAbsolute(root)) throw new Error(`A workspace root must be a full path: ${root}`);
  const real = given.map((root) => {
    try {
      fs.mkdirSync(root, { recursive: true });
      return fs.realpathSync(root);
    } catch (err) {
      const why = (err as NodeJS.ErrnoException).code ?? (err as Error).message;
      throw new Error(`Can't prepare the folder ${root} (${why})`, { cause: err });
    }
  });
  return { given: [...given], real };
}

function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** The real path of the nearest part of `abs` that exists, with the rest added back. */
function realOfNearest(abs: string): string {
  let cur = abs;
  const rest: string[] = [];
  for (;;) {
    try {
      return path.join(fs.realpathSync(cur), ...rest);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw err;
    }
    const parent = path.dirname(cur);
    if (parent === cur) return abs;
    rest.unshift(path.basename(cur));
    cur = parent;
  }
}

export interface CheckedPath {
  /** The path as asked for (links not resolved), to work on. */
  abs: string;
  /**
   * True when it is one of the roots itself, or the `within` folder itself: those can't be renamed, deleted or
   * replaced by a file.
   */
  isRoot: boolean;
}

export interface CheckOptions {
  /** Whether a link at the end is followed (reading, listing) or acted on itself (rename, delete). */
  follow: boolean;
  /**
   * A folder the path must stay inside, links resolved (Core's project folder): the same check as the roots, for
   * one call. The folder must exist.
   */
  within?: string;
}

/**
 * Checks a path from Core: a full path, written plainly (no `.` or `..` parts, no empty parts, no zero bytes),
 * that stays inside a root (and inside `within` when given). With `follow`, a link at the end must lead inside too
 * (reading and listing follow it); without, only the folders on the way are resolved (rename and delete act on the
 * link itself).
 */
export function checkPath(roots: Roots, raw: string, opts: CheckOptions): CheckedPath {
  const abs = plainPath(raw);
  const parentReal =
    abs === '/' ? '/' : path.join(realOfNearest(path.dirname(abs)), path.basename(abs));
  let real = parentReal;
  if (opts.follow) {
    try {
      real = fs.realpathSync(abs);
    } catch {
      // Missing, or a broken link: the folders on the way decide.
    }
  }
  const root = roots.real.find((r) => isInside(r, real));
  if (!root || !roots.real.some((r) => isInside(r, parentReal)))
    throw new WorkspaceError('not_allowed', `Outside the workspace folders: ${raw}`);
  let isRoot = roots.real.includes(parentReal) || roots.given.includes(abs);
  if (opts.within !== undefined) {
    const withinReal = realFolder(roots, opts.within);
    if (!isInside(withinReal, real) || !isInside(withinReal, parentReal))
      throw new WorkspaceError('not_allowed', `Outside ${opts.within}: ${raw}`);
    if (parentReal === withinReal) isRoot = true;
  }
  return { abs, isRoot };
}

/** A full path written plainly, without a slash at the end (except `/` itself). */
function plainPath(raw: string): string {
  if (typeof raw !== 'string' || !raw.startsWith('/'))
    throw new WorkspaceError('bad_request', 'A path must start with /');
  if (raw.includes('\0'))
    throw new WorkspaceError('bad_request', 'A path must not hold a zero byte');
  const trimmed = raw.length > 1 && raw.endsWith('/') ? raw.slice(0, -1) : raw;
  const parts = trimmed === '/' ? [] : trimmed.slice(1).split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..'))
    throw new WorkspaceError('bad_request', `Write the path plainly: ${raw}`);
  return trimmed;
}

/** The real path of a folder that must exist inside the roots (a `within` folder). */
function realFolder(roots: Roots, raw: string): string {
  const { abs } = checkPath(roots, raw, { follow: true });
  let real: string;
  try {
    real = fs.realpathSync(abs);
  } catch (err) {
    throw fromSystemError(err, raw);
  }
  if (!fs.statSync(real).isDirectory())
    throw new WorkspaceError('bad_request', `${raw}: not a folder`);
  return real;
}

/**
 * Where paths really lead (`POST /v1/fs/realpath`): links resolved for the part that exists, the rest added back.
 * Null when that is outside the workspace folders, or when a folder on the way can't be read.
 */
export function realPaths(roots: Roots, raws: readonly string[]): Array<string | null> {
  return raws.map((raw) => {
    checkPath(roots, raw, { follow: false });
    let real: string;
    try {
      real = realOfNearest(plainPath(raw));
    } catch {
      return null;
    }
    return roots.real.some((r) => isInside(r, real)) ? real : null;
  });
}
