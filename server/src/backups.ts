import fs from 'node:fs';
import path from 'node:path';
import { NOTES_SEEN_FILE } from './whats-new.js';

/**
 * A copy of Sink's own files before a new version first saves them (going public, step 13; review A finding 1).
 * An older Sink that saves the settings leaves out what it doesn't know (providers, hand-added models…), so going back
 * to an older image and then forward again could lose them. When Sink starts with another build than last time, it
 * first copies its top-level files (settings, keys, the project and chat lists) into
 * `<data>/backups/<old build>-<date>/`, before anything reads or writes them. INSTALL.md "Going back to an older
 * version" says how to put a copy back. The last few copies are kept; chats' own folders are not copied (they are
 * big, and no version rewrites them as a whole).
 */

export const BACKUPS_DIR = 'backups';
const LAST_BUILD_FILE = 'last-build';
export const BACKUPS_KEPT = 5;
/** A file bigger than this is left out of the copy (the settings and keys are a few KB). */
const LARGEST_FILE = 20 * 1024 * 1024;

/** Made at every start, before the user has saved anything. */
const NOT_SAVED_BY_USER = new Set(['session-secret', LAST_BUILD_FILE, NOTES_SEEN_FILE]);

/** Whether this Sink was used before: false at the very first start. */
export function hasSavedFiles(dataDir: string): boolean {
  return (
    fs.existsSync(dataDir) &&
    fs
      .readdirSync(dataDir, { withFileTypes: true })
      .some((e) => e.isFile() && !NOT_SAVED_BY_USER.has(e.name))
  );
}

export type BackupResult =
  | { kind: 'no-build' }
  | { kind: 'same-build' }
  | { kind: 'first-start' }
  | { kind: 'backed-up'; folder: string; files: number };

/** A build id safe as part of a folder name. */
function safePart(build: string): string {
  return build.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 40) || 'unknown';
}

function stamp(now: Date): string {
  const iso = now.toISOString();
  return `${iso.slice(0, 10)}-${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}`;
}

/**
 * Copies Sink's top-level files when `build` differs from the build that ran last, then records `build`. `build` is the
 * image's commit (SINK_BUILD); without one (a development copy) nothing is done. Throws only when the copy itself can't
 * be made, so the caller can stop before the new version changes anything.
 */
export function backupBeforeNewBuild(
  dataDir: string,
  build: string | undefined,
  now: Date = new Date(),
): BackupResult {
  const current = build?.trim();
  if (!current) return { kind: 'no-build' };
  const lastFile = path.join(dataDir, LAST_BUILD_FILE);
  let last: string | null;
  try {
    last = fs.readFileSync(lastFile, 'utf8').trim() || null;
  } catch {
    last = null;
  }
  if (last === current) return { kind: 'same-build' };

  const files = fs.existsSync(dataDir)
    ? fs
        .readdirSync(dataDir, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name !== LAST_BUILD_FILE)
        .map((e) => e.name)
        .filter((name) => fs.statSync(path.join(dataDir, name)).size <= LARGEST_FILE)
    : [];
  // A fresh Sink with nothing saved yet has nothing to keep (session-secret alone is made at every first start).
  const worthKeeping = files.some((name) => !NOT_SAVED_BY_USER.has(name));
  let result: BackupResult = { kind: 'first-start' };
  if (worthKeeping) {
    const root = path.join(dataDir, BACKUPS_DIR);
    const folder = path.join(root, `${safePart(last ?? 'before-backups')}-${stamp(now)}`);
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    for (const name of files) fs.copyFileSync(path.join(dataDir, name), path.join(folder, name));
    result = { kind: 'backed-up', folder, files: files.length };
    pruneBackups(root);
  }
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(lastFile, `${current}\n`, { mode: 0o600 });
  return result;
}

/** Keeps the newest BACKUPS_KEPT copies, by the date at the end of their names. */
function pruneBackups(root: string): void {
  const dateOf = (name: string) => name.slice(-17);
  const folders = fs
    .readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort((a, b) => dateOf(b).localeCompare(dateOf(a)) || b.localeCompare(a));
  for (const old of folders.slice(BACKUPS_KEPT))
    fs.rmSync(path.join(root, old), { recursive: true, force: true });
}
