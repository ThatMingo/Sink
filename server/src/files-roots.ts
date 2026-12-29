import fs from 'node:fs';
import path from 'node:path';
import type { FilesPlace, FilesRootId, WorkspacePrivateFiles } from '@sink/shared';
import { FILES_ROOT_PREFIX, isFilesRootId } from '@sink/shared';
import { getHarnessHomeRoot } from './agents/paths.js';
import { StoreError } from './store.js';
import { workspaceHost } from './workspace/host.js';

/**
 * The Files Panel's roots (SINK-WEB.md "Files Panel"): the projects folder and Sink's storage
 * (`/data` on the VPS, the folder Sink's own data folder sits in). Nothing above them is reachable. Both are
 * Workspace folders: where a path leads is asked of the workspace service.
 * Sink's own data folder (settings, keys, logins, chats) and credential folders in a home are
 * private: never listed, never read, never changed.
 */

/** Names that hold sign-ins or keys. Hidden anywhere under Storage. */
export const PRIVATE_NAMES = new Set([
  '.ssh',
  '.gnupg',
  '.aws',
  '.docker',
  '.netrc',
  '.git-credentials',
  '.npmrc',
  '.claude',
  '.claude.json',
  '.codex',
  '.pi',
  // Audit 2026-12-07, finding 12 (owner's choice, 2026-12-08): more places tools keep logins and tokens.
  '.kube',
  '.pypirc',
  'credentials.toml',
  '.bash_history',
]);

/** Sign-in folders inside a shared settings folder: hidden, while the rest of `.config` stays visible. */
export const PRIVATE_SUBPATHS: ReadonlyArray<readonly [string, string]> = [
  ['.config', 'gh'],
  ['.config', 'gcloud'],
];

/** True when any part of the path is a sign-in name, or a sign-in folder inside a settings folder. */
export function hasPrivatePart(segs: readonly string[]): boolean {
  return segs.some(
    (seg, i) =>
      PRIVATE_NAMES.has(seg) ||
      PRIVATE_SUBPATHS.some(([parent, child]) => seg === parent && segs[i + 1] === child),
  );
}

export interface FilesRoot {
  id: FilesRootId;
  label: string;
  /** Absolute path on the server. */
  path: string;
}

/** Where a link leads: a root and a path in it, or 'outside' (also when it leads to something private). */
export type LinkTarget = { root: FilesRootId; path: string } | 'outside';

export interface FilesRoots {
  list(): FilesRoot[];
  get(id: string): FilesRoot | undefined;
  /** For a "files:<root>" id used where a project id goes: the root as a project-like record. */
  asProject(projectId: string): { id: string; path: string; name: string } | undefined;
  /** For each path (relative to the root): true when it is private or inside something private. */
  privateOf(root: FilesRoot, relPaths: readonly string[]): Promise<boolean[]>;
  isPrivate(root: FilesRoot, relPath: string): Promise<boolean>;
  /** Throws 403 when any of them is. */
  assertNotPrivate(root: FilesRoot, ...relPaths: string[]): Promise<void>;
  /** Where links (full paths) lead, in the same order. */
  linkTargets(absPaths: readonly string[]): Promise<LinkTarget[]>;
  /** The rules as data, for the workspace service to apply itself (zips). */
  privateFiles(): WorkspacePrivateFiles;
  places(): Promise<FilesPlace[]>;
}

function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function segmentsOf(relPath: string): string[] {
  return String(relPath ?? '')
    .replace(/\\/g, '/')
    .split('/')
    .filter((s) => s && s !== '.');
}

/**
 * The real places the private-file rules compare against: Storage and the harnesses' settings folders, asked of the
 * workspace service (they are Workspace folders), and Sink's own data folder (Sink's own disk).
 */
interface RealPlaces {
  roots: Array<{ root: FilesRoot; real: string | null }>;
  storage: string | null;
  harnessConfig: string | null;
  data: string;
}

/** True when a real path is private: in Sink's data or the harness settings, or a private name under Storage. */
function privateReal(places: RealPlaces, real: string | null): boolean {
  if (real === null) return false;
  if (isInside(places.data, real)) return true;
  if (places.harnessConfig && isInside(places.harnessConfig, real)) return true;
  if (places.storage && isInside(places.storage, real))
    return hasPrivatePart(path.relative(places.storage, real).split(path.sep));
  return false;
}

export function createFilesRoots(opts: {
  projectsDir: string;
  dataDir: string;
  storageDir?: string;
}): FilesRoots {
  const storagePath = path.resolve(opts.storageDir || path.dirname(opts.dataDir));
  // Both are Workspace folders: the workspace service makes them when it starts.
  const roots: FilesRoot[] = [
    { id: 'projects', label: 'Projects', path: path.resolve(opts.projectsDir) },
    { id: 'storage', label: 'Storage', path: storagePath },
  ];
  const harnessConfigDir = path.resolve(getHarnessHomeRoot(opts.dataDir));
  const real = (p: string) => {
    try {
      return fs.realpathSync(p);
    } catch {
      return path.resolve(p);
    }
  };
  // Private: Sink's own data folder (settings, keys, logins, chats) and the harnesses' settings folders (Codex's
  // login, Pi's sessions), which stay private as they were while they sat inside Sink's data folder
  // (docs/WORK/WALL-PLAN.md, step 2).
  const client = async () => (await workspaceHost()).client;
  /** Asks where the fixed places and `extra` paths really lead, in one call. */
  const ask = async (extra: readonly string[]): Promise<[RealPlaces, Array<string | null>]> => {
    const fixed = [...roots.map((r) => r.path), storagePath, harnessConfigDir];
    const answers = await (await client()).realpaths([...fixed, ...extra]);
    const places: RealPlaces = {
      roots: roots.map((root, i) => ({ root, real: answers[i] ?? null })),
      storage: answers[roots.length] ?? null,
      harnessConfig: answers[roots.length + 1] ?? null,
      data: real(opts.dataDir),
    };
    return [places, answers.slice(fixed.length)];
  };

  const self: FilesRoots = {
    list: () => [...roots],
    get: (id) => (isFilesRootId(id) ? roots.find((r) => r.id === id) : undefined),
    asProject(projectId) {
      if (!projectId.startsWith(FILES_ROOT_PREFIX)) return undefined;
      const root = self.get(projectId.slice(FILES_ROOT_PREFIX.length));
      return root ? { id: projectId, path: root.path, name: root.label } : undefined;
    },
    async privateOf(root, relPaths) {
      if (relPaths.length === 0) return [];
      const segs = relPaths.map(segmentsOf);
      const [places, reals] = await ask(segs.map((parts) => path.join(root.path, ...parts)));
      return segs.map(
        (parts, i) =>
          (root.id === 'storage' && hasPrivatePart(parts)) || privateReal(places, reals[i] ?? null),
      );
    },
    async isPrivate(root, relPath) {
      return (await self.privateOf(root, [relPath]))[0] === true;
    },
    async assertNotPrivate(root, ...relPaths) {
      if ((await self.privateOf(root, relPaths)).some(Boolean))
        throw new StoreError('That is one of Sink’s private files', 403);
    },
    async linkTargets(absPaths) {
      if (absPaths.length === 0) return [];
      const [places, reals] = await ask(absPaths);
      return reals.map((target): LinkTarget => {
        if (target === null || privateReal(places, target)) return 'outside';
        // The most specific root wins (Projects can sit inside Storage).
        const hit = places.roots
          .filter((r): r is { root: FilesRoot; real: string } => r.real !== null)
          .filter((r) => isInside(r.real, target))
          .sort((a, b) => b.real.length - a.real.length)[0];
        if (!hit) return 'outside';
        return {
          root: hit.root.id,
          path: path.relative(hit.real, target).split(path.sep).join('/'),
        };
      });
    },
    privateFiles() {
      return {
        under: storagePath,
        names: [...PRIVATE_NAMES],
        subpaths: PRIVATE_SUBPATHS.map(([a, b]): [string, string] => [a, b]),
        paths: [path.resolve(opts.dataDir), harnessConfigDir],
      };
    },
    async places() {
      const out: FilesPlace[] = roots.map((r) => ({
        id: r.id,
        label: r.label,
        root: r.id,
        path: '',
        icon: r.id === 'projects' ? 'layers' : 'storage',
        absPath: r.path,
      }));
      const storage = roots[1]!;
      const shortcuts = [
        ['home', 'Home', 'home'],
        ['tools', 'Tools', 'terminal'],
        ['harnesses', 'Harnesses', 'plug'],
      ] as const;
      let folders: Set<string>;
      try {
        const { entries } = await (await client()).list(storage.path);
        folders = new Set(entries.filter((e) => e.type === 'directory').map((e) => e.name));
      } catch {
        // Storage can't be read now: only the roots are shown.
        return out;
      }
      const present = shortcuts.filter(([name]) => folders.has(name));
      const hidden = await self.privateOf(
        storage,
        present.map(([name]) => name),
      );
      present.forEach(([name, label, icon], i) => {
        if (!hidden[i]) out.push({ id: name, label, root: 'storage', path: name, icon });
      });
      return out;
    },
  };
  return self;
}
