import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * One change at a time per folder, inside this service. A conditional save or delete checks the file and then
 * changes it; without this, two requests could both pass the check before either changes the file, and both
 * would report success while one edit is lost (review M2 recheck, "two saves at once"). Every request that
 * replaces, moves, copies onto or deletes a path takes its turn here, so a check and its change can't be split by
 * another request to the same file.
 *
 * The turn belongs to the folder the name is in, as the system knows that folder (its disk and its number there),
 * never to how a path is spelled (review M2, fourth check). Whether two names are the same file is the file system's
 * own rule, and it differs from disk to disk: a Mac folds upper and lower case and Unicode forms its own way (`σ.txt`
 * and `ς.txt` are one file there, though lower-casing leaves them different), a Linux folder may fold case too, and a
 * folder can be reached through a link or a second mount of it. No spelling rule copies all of that. But two names
 * that are one file are always in one folder, and that folder has one number whatever path leads to it. So every
 * change in a folder takes its turn, whatever names it uses. Only the check and the change itself wait: a save's
 * upload, a copy and removing a deleted folder's contents happen outside the turn (files.ts).
 *
 * A folder that doesn't exist yet stands for nothing: a request that creates folders creates them before it takes its
 * turn (files.ts), so it waits in the same line as one that finds them there. The folder's number is checked again
 * once the turn came: when a link or the folder itself was changed meanwhile, the turn is taken again where it now
 * leads.
 *
 * Programs that write the file directly don't pass through here; the check right before the change still catches
 * what they did before it.
 */
const tails = new Map<string, Promise<void>>();

function acquire(key: string): Promise<() => void> {
  const before = tails.get(key) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((resolve) => (release = resolve));
  const tail = before.then(() => mine);
  tails.set(key, tail);
  return before.then(() => () => {
    release();
    // The last in line clears its entry, so the list never grows with folders no one is changing.
    if (tails.get(key) === tail) tails.delete(key);
  });
}

/**
 * The turn `abs` takes: the folder that holds it (every link followed), named by its disk and its number there. A
 * folder that doesn't exist (yet) is stood for by the nearest one above it that does.
 */
export async function lockKey(abs: string): Promise<string> {
  let dir = path.dirname(abs);
  for (;;) {
    try {
      const st = await fs.stat(dir, { bigint: true });
      if (st.isDirectory()) return `${st.dev}:${st.ino}`;
    } catch {
      // Not there (yet): the folder above.
    }
    const up = path.dirname(dir);
    if (up === dir) return `path:${abs}`;
    dir = up;
  }
}

async function keysOf(paths: string[]): Promise<string[]> {
  return [...new Set(await Promise.all(paths.map(lockKey)))].sort();
}

/** How often a turn is taken again because a folder changed while waiting, before the change is refused. */
const RETAKE_MAX = 20;

/**
 * Runs `work` once no other request is changing anything in the folders of `paths` (full paths). Always taken in the
 * same order, so two requests never wait for each other.
 */
export async function withPathLock<T>(paths: string[], work: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const keys = await keysOf(paths);
    const releases: Array<() => void> = [];
    try {
      for (const key of keys) releases.push(await acquire(key));
      // The folders are still where the turn was taken (a link or a folder may have been changed meanwhile).
      const now = await keysOf(paths);
      if (now.join('\n') !== keys.join('\n') && attempt < RETAKE_MAX) continue;
      if (now.join('\n') !== keys.join('\n'))
        throw new Error('The folder kept changing while waiting for its turn');
      return await work();
    } finally {
      for (const release of releases.reverse()) release();
    }
  }
}

/** How many folders are waiting or being changed now; for tests. */
export function lockedPathCount(): number {
  return tails.size;
}
