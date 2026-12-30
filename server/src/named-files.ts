// The files that names in a reply stand for (docs/NEW DOCS/CHAT.md, "Links"): the Chat asks with the names it shows in
// code style, and only a name that is a file of the project comes back.
import { gitIgnored } from './git.js';
import { ProjectFiles, kindOf, type InProject } from './project-files.js';
import { StoreError } from './store-error.js';

/** Names in one question. */
export const NAMED_FILES_MAX = 200;
const NAME_MAX_CHARS = 400;
/** Past this many files and folders the search ends; a name that only the search could find then stays plain. */
const MAX_VISITED = 20_000;
const MAX_DEPTH = 20;
const AT_ONCE = 8;

/** Runs `work` over `items`, a few at a time, answers in order. */
async function aFewAtOnce<T, R>(items: T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += AT_ONCE)
    out.push(...(await Promise.all(items.slice(i, i + AT_ONCE).map(work))));
  return out;
}

/**
 * Every file of the project, folder level by folder level, or null when there are too many to look through. Git's own
 * folder, `node_modules` and folders that Git ignores are left out, and links aren't followed, as in the file search.
 */
async function allFiles(files: ProjectFiles): Promise<string[] | null> {
  const found: string[] = [];
  let visited = 0;
  let level: InProject[] = [files.path('', { allowRoot: true })];
  for (let depth = 0; level.length > 0; depth += 1) {
    if (depth > MAX_DEPTH) return null;
    const folders: string[] = [];
    for (let i = 0; i < level.length; i += AT_ONCE) {
      const part = level.slice(i, i + AT_ONCE);
      // A folder that can't be read (or went away) is left out.
      const lists = await Promise.all(part.map((dir) => files.list(dir).catch(() => [])));
      for (const [n, list] of lists.entries()) {
        visited += list.length;
        for (const entry of list) {
          if (entry.symlink || entry.name === '.git' || entry.name === 'node_modules') continue;
          const rel = part[n].relPosix ? `${part[n].relPosix}/${entry.name}` : entry.name;
          if (entry.type === 'directory') folders.push(rel);
          else if (entry.type === 'file') found.push(rel);
        }
      }
      if (visited > MAX_VISITED) return null;
    }
    const ignored = await gitIgnored(
      files.rootReal,
      folders.map((rel) => `${rel}/`),
    );
    level = folders.filter((rel) => !ignored.has(`${rel}/`)).map((rel) => files.path(rel));
  }
  return found;
}

/**
 * For each name that is a file of the project: its path in the project. A path from the project's top folder wins.
 * Otherwise the name may leave out the folders in front (`player.gd` for `scripts/player.gd`), but only when exactly
 * one file fits: with several, Sink can't know which one is meant. A word without a dot or a folder (`main`, but also
 * `Makefile`) only counts at the top.
 */
export async function findNamedFiles(
  projectRoot: string,
  names: string[],
): Promise<Record<string, string>> {
  if (names.length > NAMED_FILES_MAX)
    throw new StoreError(`At most ${NAMED_FILES_MAX} names at once`, 400);
  const files = await ProjectFiles.open(projectRoot);
  const tops = [projectRoot, files.rootReal].map((top) => `${top.replace(/\/+$/, '')}/`);
  const asked: Array<InProject & { name: string }> = [];
  for (const name of new Set(names)) {
    if (name.length > NAME_MAX_CHARS) continue;
    // A full path counts when it leads into the project.
    const top = tops.find((folder) => name.startsWith(folder));
    const rel = top ? name.slice(top.length) : name;
    try {
      const at = files.path(rel);
      if (at.relPosix === rel) asked.push({ ...at, name });
    } catch {
      // Not written as a path in the project.
    }
  }
  // A name that can't be looked at (a link out of the project, a name too long for the disk) is no file to open.
  const there = await aFewAtOnce(asked, async (at) => {
    const stat = await files.stat(at).catch(() => null);
    return stat !== null && kindOf(stat) === 'file';
  });

  const found = new Map<string, string>();
  const missing: string[] = [];
  asked.forEach(({ name, relPosix }, i) => {
    if (there[i]) found.set(name, relPosix);
    else if (name === relPosix && /[./]/.test(name)) missing.push(name);
  });
  const all = missing.length > 0 ? await allFiles(files) : null;
  if (all) {
    const byName = new Map<string, string[]>();
    for (const rel of all) {
      const name = rel.slice(rel.lastIndexOf('/') + 1);
      const same = byName.get(name);
      if (same) same.push(rel);
      else byName.set(name, [rel]);
    }
    for (const name of missing) {
      const fits = (byName.get(name.slice(name.lastIndexOf('/') + 1)) ?? []).filter((rel) =>
        rel.endsWith(`/${name}`),
      );
      if (fits.length === 1) found.set(name, fits[0]);
    }
  }
  return Object.fromEntries(found);
}
