import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import {
  WORKSPACE_LIST_MAX_ENTRIES,
  WORKSPACE_MTIME_HEADER,
  WORKSPACE_REALPATH_MAX,
  type WorkspaceEntry,
  type WorkspaceEntryType,
  type WorkspaceList,
  type WorkspaceRealPaths,
  type WorkspaceIfMatch,
  type WorkspaceStat,
  type WorkspaceWritten,
} from '@sink/shared';
import {
  WorkspaceError,
  booleanField,
  fromSystemError,
  optionalQueryValue,
  optionalStringField,
  queryFlag,
  queryValue,
  readJson,
  sendJson,
  stringArrayField,
  stringField,
} from './http.js';
import { withPathLock } from './path-lock.js';
import { checkPath, realPaths, type Roots } from './paths.js';
import { moveToFreeName, swapNames } from './programs/tools.js';

/**
 * Files over plain web requests (SINK-ARCHITECTURE.md, section 5.1): list, details, read (also from a byte position),
 * save (all at once: never half a file), rename, copy, delete, make a folder. The shape follows the usual file
 * system interfaces of remote editors (VS Code's FileSystemProvider: stat, readDirectory, readFile, writeFile,
 * rename, copy, delete, createDirectory).
 *
 * Every call may name a `within` folder (Core's project folder): the path must stay inside it, links resolved, as
 * inside the roots. The check and the work happen in one place, so Core never has to look at the disk itself.
 */

function typeOf(st: fs.Stats): WorkspaceEntryType {
  if (st.isSymbolicLink()) return 'symlink';
  if (st.isFile()) return 'file';
  if (st.isDirectory()) return 'directory';
  return 'other';
}

function leadsInside(roots: Roots, raw: string, within: string | undefined): boolean {
  try {
    checkPath(roots, raw, { follow: true, within });
    return true;
  } catch {
    return false;
  }
}

export async function statPath(roots: Roots, url: URL, res: ServerResponse): Promise<void> {
  const raw = queryValue(url, 'path');
  const within = optionalQueryValue(url, 'within');
  const { abs } = checkPath(roots, raw, { follow: false, within });
  const st = await fsp.lstat(abs).catch((err: unknown) => {
    throw fromSystemError(err, raw);
  });
  const answer: WorkspaceStat = {
    type: typeOf(st),
    size: st.size,
    mtimeMs: st.mtimeMs,
    mode: st.mode & 0o7777,
  };
  // What a link leads to is shown only when it stays inside the workspace folders (and `within`).
  if (st.isSymbolicLink() && leadsInside(roots, raw, within)) {
    const target = await fsp.stat(abs).catch(() => undefined);
    if (target) {
      answer.target = {
        type: typeOf(target) as Exclude<WorkspaceEntryType, 'symlink'>,
        size: target.size,
        mtimeMs: target.mtimeMs,
      };
    }
  }
  sendJson(res, 200, answer);
}

export async function listFolder(roots: Roots, url: URL, res: ServerResponse): Promise<void> {
  const raw = queryValue(url, 'path');
  const { abs } = checkPath(roots, raw, {
    follow: true,
    within: optionalQueryValue(url, 'within'),
  });
  const dir = await fsp.opendir(abs).catch((err: unknown) => {
    throw fromSystemError(err, raw);
  });
  const names: Array<{ name: string; link: boolean }> = [];
  try {
    for await (const dirent of dir) {
      if (names.length >= WORKSPACE_LIST_MAX_ENTRIES)
        throw new WorkspaceError(
          'too_big',
          `${raw}: more than ${WORKSPACE_LIST_MAX_ENTRIES} entries`,
        );
      names.push({ name: dirent.name, link: dirent.isSymbolicLink() });
    }
  } catch (err) {
    throw fromSystemError(err, raw);
  }
  const entries: WorkspaceEntry[] = [];
  // A few at a time: fast on a big folder, without opening thousands of files at once.
  for (let i = 0; i < names.length; i += 64) {
    const batch = await Promise.all(
      names.slice(i, i + 64).map(async ({ name, link }): Promise<WorkspaceEntry | undefined> => {
        const child = path.join(abs, name);
        const st = await (link ? fsp.stat(child) : fsp.lstat(child)).catch(() => undefined);
        if (!st) {
          if (!link) return undefined; // Gone while we looked.
          return { name, type: 'other', size: 0, mtimeMs: 0, symlink: true, broken: true };
        }
        const entry: WorkspaceEntry = {
          name,
          type: typeOf(st) as Exclude<WorkspaceEntryType, 'symlink'>,
          size: st.isDirectory() ? 0 : st.size,
          mtimeMs: st.mtimeMs,
        };
        if (link) entry.symlink = true;
        return entry;
      }),
    );
    for (const entry of batch) if (entry) entries.push(entry);
  }
  const answer: WorkspaceList = { entries };
  sendJson(res, 200, answer);
}

/** One `bytes=` range (RFC 9110, section 14.1.2). Several ranges are answered with the whole file, as allowed. */
function parseRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | 'whole' | 'unsatisfiable' {
  if (!header) return 'whole';
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (!m[1] && !m[2])) return 'whole';
  if (!m[1]) {
    const suffix = Number(m[2]);
    if (suffix === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(m[1]);
  const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (m[2] && Number(m[2]) < start) return 'whole';
  if (start >= size) return 'unsatisfiable';
  return { start, end };
}

/** Sends a file as a stream, never whole in memory. With a `Range` header, only that part (206). */
export async function readFile(
  roots: Roots,
  url: URL,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const raw = queryValue(url, 'path');
  const { abs } = checkPath(roots, raw, {
    follow: true,
    within: optionalQueryValue(url, 'within'),
  });
  const handle = await fsp.open(abs, fs.constants.O_RDONLY).catch((err: unknown) => {
    throw fromSystemError(err, raw);
  });
  try {
    const st = await handle.stat();
    if (st.isDirectory()) throw new WorkspaceError('bad_request', `${raw}: that is a folder`);
    if (!st.isFile()) throw new WorkspaceError('bad_request', `${raw}: not a plain file`);
    const range = parseRange(req.headers.range, st.size);
    const headers: Record<string, string | number> = {
      'content-type': 'application/octet-stream',
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
      [WORKSPACE_MTIME_HEADER]: String(st.mtimeMs),
    };
    if (range === 'unsatisfiable') {
      res.writeHead(416, { ...headers, 'content-range': `bytes */${st.size}` });
      res.end();
      return;
    }
    const { start, end } = range === 'whole' ? { start: 0, end: st.size - 1 } : range;
    const length = Math.max(0, end - start + 1);
    if (range !== 'whole') headers['content-range'] = `bytes ${start}-${end}/${st.size}`;
    res.writeHead(range === 'whole' ? 200 : 206, { ...headers, 'content-length': length });
    if (req.method === 'HEAD' || length === 0) {
      res.end();
      return;
    }
    // The stream takes the handle over and closes it.
    const stream = handle.createReadStream({ start, end, autoClose: true });
    await pipeline(stream, res);
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/** A change's condition, as sent (`ifMatch`), checked for its shape. */
function asIfMatch(value: unknown): WorkspaceIfMatch | undefined {
  if (value === undefined) return undefined;
  const v = value as Record<string, unknown>;
  if (v && typeof v === 'object') {
    if (v.missing === true && Object.keys(v).length === 1) return { missing: true };
    if (
      typeof v.sha256 === 'string' &&
      /^[0-9a-f]{64}$/.test(v.sha256) &&
      Object.keys(v).length === 1
    )
      return { sha256: v.sha256 };
    if (
      typeof v.mtimeMs === 'number' &&
      Number.isFinite(v.mtimeMs) &&
      (v.size === undefined || (Number.isSafeInteger(v.size) && (v.size as number) >= 0)) &&
      Object.keys(v).every((k) => k === 'mtimeMs' || k === 'size')
    )
      return v.size === undefined
        ? { mtimeMs: v.mtimeMs }
        : { mtimeMs: v.mtimeMs, size: v.size as number };
  }
  throw new WorkspaceError('bad_request', '"ifMatch" is given wrongly');
}

/**
 * Refuses the change (kind `changed`) unless the file at `abs` is still as the caller last saw it. Checked right
 * before the change is made. A file whose state can't be read counts as changed: nothing is changed on a guess.
 */
async function checkIfMatch(
  abs: string,
  raw: string,
  cond: WorkspaceIfMatch | undefined,
): Promise<void> {
  if (!cond) return;
  const changed = (why: string) => new WorkspaceError('changed', `${raw}: ${why}`);
  let st: fs.Stats | null;
  try {
    st = await fsp.lstat(abs);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT')
      throw changed('its current state could not be checked');
    st = null;
  }
  if ('missing' in cond) {
    if (st) throw changed('it exists now');
    return;
  }
  if (!st) throw changed('it is gone');
  if (!st.isFile()) throw changed('it is no longer a plain file');
  if ('sha256' in cond) {
    const hash = crypto.createHash('sha256');
    try {
      await pipeline(fs.createReadStream(abs), hash);
    } catch {
      throw changed('its current state could not be checked');
    }
    if (hash.digest('hex') !== cond.sha256) throw changed('it was changed since');
    return;
  }
  // Exactly the date the caller was given: a near match could hide a second save made moments later.
  if (st.mtimeMs !== cond.mtimeMs || (cond.size !== undefined && st.size !== cond.size))
    throw changed('it was changed since');
}

/**
 * Gives the file just saved a date later than the one it replaced (review M2, fourth check). A save made "only if
 * the file still has date D" relies on every save changing the date; but a disk keeps dates only to some step (a
 * second on some Mac and USB disks, two on others, a few thousandths on Linux), so a save right after another, of
 * the same size, could keep the same date and let a save based on the older version through. The date goes forward
 * by the smallest step the disk keeps.
 */
async function dateAfter(abs: string, previousMs: number): Promise<void> {
  for (const stepMs of [1, 1000, 2000]) {
    const st = await fsp.stat(abs);
    if (st.mtimeMs > previousMs) return;
    const when = (previousMs + stepMs) / 1000;
    await fsp.utimes(abs, st.atimeMs / 1000, when);
  }
}

/**
 * Saves the request's body as the file, all at once: it is written to a hidden file next to it first, then put in
 * place in one step. If the connection drops halfway, the old file stays as it was. `exclusive=1` refuses to
 * replace an existing file (also when two saves race), `mkdirs=1` makes missing folders. An existing file keeps its
 * permissions, unless `mode=` (octal, such as 755) gives them.
 */
export async function writeFile(
  roots: Roots,
  url: URL,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const raw = queryValue(url, 'path');
  const exclusive = queryFlag(url, 'exclusive');
  const mkdirs = queryFlag(url, 'mkdirs');
  const askedMode = optionalQueryValue(url, 'mode');
  const ifMatchRaw = optionalQueryValue(url, 'ifMatch');
  let ifMatch: WorkspaceIfMatch | undefined;
  try {
    ifMatch = ifMatchRaw === undefined ? undefined : asIfMatch(JSON.parse(ifMatchRaw));
  } catch {
    throw new WorkspaceError('bad_request', '"ifMatch" is given wrongly');
  }
  if (askedMode !== undefined && !/^[0-7]{3,4}$/.test(askedMode))
    throw new WorkspaceError('bad_request', '"mode" must be permissions in octal, such as 644');
  const { abs, isRoot } = checkPath(roots, raw, {
    follow: false,
    within: optionalQueryValue(url, 'within'),
  });
  if (isRoot) throw new WorkspaceError('not_allowed', `${raw}: that is a workspace folder`);
  const dir = path.dirname(abs);
  if (mkdirs) {
    await fsp.mkdir(dir, { recursive: true }).catch((err: unknown) => {
      throw fromSystemError(err, path.dirname(raw));
    });
  }
  const existing = await fsp.lstat(abs).catch(() => undefined);
  if (existing && exclusive) throw new WorkspaceError('already_exists', `${raw}: already exists`);
  if (existing?.isDirectory()) throw new WorkspaceError('bad_request', `${raw}: that is a folder`);
  // A link is replaced by the file, as an editor's "save" does with an atomic write; its target stays untouched.
  const mode =
    askedMode !== undefined
      ? Number.parseInt(askedMode, 8) & 0o7777
      : existing?.isFile()
        ? existing.mode & 0o7777
        : undefined;

  const tmp = hiddenNextTo(abs, 'tmp');
  let placed = false;
  // The file this save made under the hidden name (GPT's fourth M3 re-check, critical 3): only that very file is
  // ever removed from there, never whatever else may stand at the name (one that was there first, or put in its place).
  let made: FileNumber | null = null;
  let answer: WorkspaceWritten;
  try {
    const handle = await fsp.open(tmp, 'wx', mode ?? 0o666).catch((err: unknown) => {
      throw fromSystemError(err, raw);
    });
    try {
      const own = await handle.stat();
      made = { dev: own.dev, ino: own.ino };
      // One piece at a time, each written whole before the next is read: the body never sits whole in memory. The
      // disk may take only part of a piece in one go; the rest follows (review M2, finding 7).
      let received = 0;
      for await (const chunk of req as AsyncIterable<Buffer>) {
        for (let done = 0; done < chunk.length;) {
          const { bytesWritten } = await handle.write(
            chunk,
            done,
            chunk.length - done,
            received + done,
          );
          if (bytesWritten <= 0)
            throw new WorkspaceError('failed', `${raw}: the disk took no more bytes`);
          done += bytesWritten;
        }
        received += chunk.length;
      }
      if (!req.complete) throw new WorkspaceError('failed', `${raw}: the upload was cut off`);
      const expected = req.headers['content-length'];
      if (expected !== undefined && Number(expected) !== received)
        throw new WorkspaceError('failed', `${raw}: the upload was cut off`);
      // What is on disk is what came, with or without a declared length.
      const st = await handle.stat();
      if (st.size !== received)
        throw new WorkspaceError(
          'failed',
          `${raw}: ${st.size} of ${received} bytes reached the disk`,
        );
      if (mode !== undefined) await handle.chmod(mode);
      await handle.sync();
    } finally {
      await handle.close().catch(() => undefined);
    }
    // Right before the file is put in place: refused if it changed while the body came. The check, the change and
    // reading the new date happen as one step for this file (however its path is spelled), so a second save can't
    // slip in between.
    answer = await withPathLock([abs], async () => {
      await checkIfMatch(abs, raw, ifMatch);
      if (!(await isMade(tmp, made)))
        throw new WorkspaceError('failed', `${raw}: its hidden work file was replaced meanwhile`);
      let previous = await fsp.lstat(abs).catch(() => undefined);
      if (exclusive || (ifMatch && 'missing' in ifMatch)) {
        // A hard link fails if the name exists by now: the standard way to create a file only once.
        await fsp.link(tmp, abs).catch((err: unknown) => {
          if (!exclusive && (err as NodeJS.ErrnoException).code === 'EEXIST')
            throw new WorkspaceError('changed', `${raw}: it exists now`);
          throw fromSystemError(err, raw);
        });
        placed = true;
        await removeIfMade(tmp, made);
      } else {
        if (ifMatch) previous = (await swapIn(tmp, made, abs, raw, ifMatch)) ?? previous;
        // Not swapped in: a save that may replace anything, or a system that can't swap (its check was just made).
        if (await isMade(tmp, made))
          await fsp.rename(tmp, abs).catch((err: unknown) => {
            throw fromSystemError(err, raw);
          });
        placed = true;
      }
      if (previous?.isFile()) await dateAfter(abs, previous.mtimeMs);
      const st = await fsp.stat(abs);
      return { size: st.size, mtimeMs: st.mtimeMs };
    });
  } catch (err) {
    throw fromSystemError(err, raw);
  } finally {
    if (!placed) await removeIfMade(tmp, made).catch(() => undefined);
  }
  sendJson(res, 200, answer);
}

/**
 * Removes the hidden work file `tmp` only when it is still the very file this save made (same disk, same file number),
 * never by its name alone: a name someone else put there (before or after) stays. (The check and the removal are two
 * steps; only a program that replaces this random hidden name in that instant on purpose could slip between them,
 * which the agents' own box (M4) fences off.)
 */
async function removeIfMade(tmp: string, made: FileNumber | null): Promise<void> {
  if (await isMade(tmp, made)) await fsp.rm(tmp, { force: true });
}

/** A file as the disk knows it, whatever its name: its disk and its number there. */
type FileNumber = { dev: number; ino: number };

/** Whether `at` is that very file. */
async function isMade(at: string, made: FileNumber | null): Promise<boolean> {
  const now = made && (await fsp.lstat(at).catch(() => null));
  return Boolean(now && now.dev === made.dev && now.ino === made.ino);
}

/**
 * Puts a finished save in place of a file that must still be as the caller saw it, with no gap in which another
 * program's save can be lost (GPT's last M3 check, F2). A check followed by a rename always has one: programs that
 * write the file directly don't take turns with Sink. So the two names are swapped in one step, and what the save
 * really displaced, now under the hidden name, is checked: as expected, it is removed and its details are returned;
 * anything else goes back under its name, and the save is refused as `changed`.
 *
 * Returns null with nothing changed, checked once more, where the system can't swap names (a Mac without Docker, a
 * disk without it): there the caller's rename follows at once, and the short gap stays.
 */
async function swapIn(
  tmp: string,
  made: FileNumber | null,
  abs: string,
  raw: string,
  ifMatch: WorkspaceIfMatch,
): Promise<fs.Stats | null> {
  await swapNames(tmp, abs);
  if (await isMade(tmp, made)) {
    await checkIfMatch(abs, raw, ifMatch);
    return null;
  }
  const displaced = await fsp.lstat(tmp);
  try {
    await checkIfMatch(tmp, raw, ifMatch);
  } catch (err) {
    await swapNames(tmp, abs);
    // Usually done: their file is back, and the save's own is removed by the caller. If a third save came in between,
    // that newest one was swapped out now; it belongs at the name, and the one before it stays beside it.
    if (await isMade(tmp, made)) throw err;
    if (await isMade(abs, made)) await fsp.rename(tmp, abs);
    else {
      if (await isMade(abs, displaced)) await swapNames(tmp, abs);
      throw new WorkspaceError(
        'changed',
        `${raw}: it was changed twice since; the first of the two is kept as ${path.basename(tmp)}`,
      );
    }
    throw err;
  }
  await fsp.rm(tmp, { force: true });
  return displaced;
}

/**
 * A hidden name next to `abs` for work in progress (`.<name>.sink-<random>.<what>`). A very long name is left out, so
 * the hidden one stays within what a disk allows (255 bytes).
 */
function hiddenNextTo(abs: string, what: string): string {
  const base = path.basename(abs);
  const shown = Buffer.byteLength(base) <= 200 ? `${base}.` : '';
  return path.join(
    path.dirname(abs),
    `.${shown}sink-${crypto.randomBytes(6).toString('hex')}.${what}`,
  );
}

/**
 * Moves a file or folder to a name nothing has, and never over something another program makes there in the last
 * instant: a check followed by a rename always leaves a gap, as programs that write directly don't take turns with
 * Sink. The system's one-step move closes it. Where that isn't there (a Mac without Docker, some disks), a file gets its
 * new name by a hard link, which fails when the name is taken; a folder is renamed, which can replace only an empty
 * folder. The gap stays only for a link, and on a disk without hard links.
 */
async function moveToFree(from: string, to: string, toRaw: string): Promise<void> {
  const taken = () => new WorkspaceError('already_exists', `${toRaw}: already exists`);
  const isTaken = () =>
    fsp.lstat(to).then(
      () => true,
      () => false,
    );
  const failed = (err: unknown) => {
    throw fromSystemError(err, toRaw);
  };
  const own = await fsp.lstat(from).catch(failed);
  if (await isTaken()) throw taken();
  // The disk says whether it moved, not only mv: when it didn't, the file still stands at its old name.
  if ((await moveToFreeName(from, to)) && !(await isMade(from, own))) return;
  if (await isTaken()) throw taken();
  if (own.isFile()) {
    const linked = await fsp.link(from, to).then(
      () => true,
      (err: NodeJS.ErrnoException) => {
        if (err.code === 'EEXIST') throw taken();
        return false;
      },
    );
    // A new version another program put at the old name meanwhile stays there.
    if (linked) return removeIfMade(from, own);
  }
  await fsp.rename(from, to).catch(failed);
}

export async function renamePath(
  roots: Roots,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const body = await readJson(req);
  const fromRaw = stringField(body, 'from');
  const toRaw = stringField(body, 'to');
  const overwrite = booleanField(body, 'overwrite');
  const within = optionalStringField(body, 'within');
  const from = checkPath(roots, fromRaw, { follow: false, within });
  const to = checkPath(roots, toRaw, { follow: false, within });
  if (from.isRoot || to.isRoot)
    throw new WorkspaceError('not_allowed', 'A workspace folder itself cannot be moved');
  if (to.abs === from.abs || to.abs.startsWith(`${from.abs}/`))
    throw new WorkspaceError('bad_request', `${toRaw}: can't move a folder into itself`);
  // Both names wait for any save or delete in progress there, so a move never lands between a save's check and
  // its change.
  await withPathLock([from.abs, to.abs], async () => {
    await fsp.lstat(from.abs).catch((err: unknown) => {
      throw fromSystemError(err, fromRaw);
    });
    if (!overwrite) return moveToFree(from.abs, to.abs, toRaw);
    await fsp.rename(from.abs, to.abs).catch((err: unknown) => {
      throw fromSystemError(err, toRaw);
    });
  });
  sendJson(res, 200, { ok: true });
}

export async function copyPath(
  roots: Roots,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const body = await readJson(req);
  const fromRaw = stringField(body, 'from');
  const toRaw = stringField(body, 'to');
  const within = optionalStringField(body, 'within');
  const from = checkPath(roots, fromRaw, { follow: false, within });
  const to = checkPath(roots, toRaw, { follow: false, within });
  if (to.isRoot) throw new WorkspaceError('already_exists', `${toRaw}: already exists`);
  if (to.abs === from.abs || to.abs.startsWith(`${from.abs}/`))
    throw new WorkspaceError('bad_request', `${toRaw}: can't copy a folder into itself`);
  await fsp.lstat(from.abs).catch((err: unknown) => {
    throw fromSystemError(err, fromRaw);
  });
  // A name already taken is refused before anything is copied (review M2, fifth check: on a Mac "Docs" and "docs"
  // are one name, and a refused copy used to leave its hidden copy behind). It is checked again below, just before
  // the copy is put in place.
  if (await fsp.lstat(to.abs).catch(() => undefined))
    throw new WorkspaceError('already_exists', `${toRaw}: already exists`);
  // The copy is made under a hidden name next to the new one, then put in place: a big copy never holds up saves in
  // that folder (path-lock.ts). Its folder is made first, so the turn below is that folder's.
  const dir = path.dirname(to.abs);
  await fsp.mkdir(dir, { recursive: true }).catch((err: unknown) => {
    throw fromSystemError(err, path.dirname(toRaw));
  });
  const tmp = hiddenNextTo(to.abs, 'tmp');
  let placed = false;
  try {
    await fsp
      .cp(from.abs, tmp, {
        recursive: true,
        force: false,
        errorOnExist: true,
        // Links are copied as links, exactly as written, never followed out of the workspace folders.
        verbatimSymlinks: true,
        preserveTimestamps: true,
      })
      .catch((err: unknown) => {
        throw fromSystemError(err, toRaw);
      });
    // The new name takes its turn like a save there: a save "only if missing" can't pass its check and then replace
    // the copy.
    await withPathLock([to.abs], async () => {
      await moveToFree(tmp, to.abs, toRaw);
      placed = true;
    });
  } finally {
    if (!placed) await removeCopy(tmp);
  }
  sendJson(res, 200, { ok: true });
}

/**
 * Removes a hidden copy that wasn't put in place, also one of read-only folders (a copy keeps the folders' modes,
 * and nothing in a read-only folder can be removed): those are made writable first. Best effort: a failure here
 * never hides why the copy failed.
 */
async function removeCopy(tmp: string): Promise<void> {
  const writable = async (p: string): Promise<void> => {
    const st = await fsp.lstat(p).catch(() => undefined);
    if (!st?.isDirectory()) return;
    await fsp.chmod(p, st.mode | 0o700).catch(() => undefined);
    const names = await fsp.readdir(p).catch(() => [] as string[]);
    for (const name of names) await writable(path.join(p, name));
  };
  try {
    await fsp.rm(tmp, { recursive: true, force: true });
  } catch {
    await writable(tmp);
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Deletes a file that must still be as the caller saw it. As for a save (`swapIn`), the check is made on what was really
 * taken away: the file is moved to a hidden name in one step, and goes back under its own if it isn't as expected.
 */
async function deleteIfMatch(abs: string, raw: string, ifMatch: WorkspaceIfMatch): Promise<void> {
  const away = hiddenNextTo(abs, 'deleting');
  await fsp.rename(abs, away).catch((err: unknown) => {
    throw fromSystemError(err, raw);
  });
  try {
    await checkIfMatch(away, raw, ifMatch);
  } catch (err) {
    // Never over a file made there meanwhile: a link fails then, and theirs is kept under the hidden name.
    await fsp.link(away, abs).catch(() => {
      throw new WorkspaceError(
        'changed',
        `${raw}: it was changed since; that version is kept as ${path.basename(away)}`,
      );
    });
    await fsp.rm(away, { force: true });
    throw err;
  }
  await fsp.rm(away, { force: true });
}

export async function deletePath(
  roots: Roots,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const body = await readJson(req);
  const raw = stringField(body, 'path');
  const recursive = booleanField(body, 'recursive');
  const { abs, isRoot } = checkPath(roots, raw, {
    follow: false,
    within: optionalStringField(body, 'within'),
  });
  if (isRoot)
    throw new WorkspaceError('not_allowed', 'A workspace folder itself cannot be deleted');
  const ifMatch = asIfMatch(body.ifMatch);
  // The check and the delete happen as one step for this path: a save can't land between them. A folder with
  // contents is moved out of the way in that step and emptied after it, so a big folder never holds up saves next
  // to it (path-lock.ts).
  let emptyAfter: string | null = null;
  await withPathLock([abs], async () => {
    await checkIfMatch(abs, raw, ifMatch);
    const st = await fsp.lstat(abs).catch((err: unknown) => {
      throw fromSystemError(err, raw);
    });
    if (st.isDirectory() && !recursive) {
      await fsp.rmdir(abs).catch((err: unknown) => {
        throw fromSystemError(err, raw);
      });
    } else if (st.isDirectory()) {
      const away = hiddenNextTo(abs, 'deleting');
      await fsp.rename(abs, away).catch((err: unknown) => {
        throw fromSystemError(err, raw);
      });
      emptyAfter = away;
    } else if (ifMatch) {
      await deleteIfMatch(abs, raw, ifMatch);
    } else {
      // A link is removed itself; what it leads to stays.
      await fsp.rm(abs, { force: false }).catch((err: unknown) => {
        throw fromSystemError(err, raw);
      });
    }
  });
  if (emptyAfter !== null) {
    const away: string = emptyAfter;
    try {
      await fsp.rm(away, { recursive: true, force: false });
    } catch (err) {
      // Not all of it could go: what is left goes back under its name, if that is still free, and the delete fails.
      await withPathLock([abs], async () => {
        await moveToFree(away, abs, raw);
      }).catch(() => undefined);
      throw fromSystemError(err, raw);
    }
  }
  sendJson(res, 200, { ok: true });
}

export async function makeFolder(
  roots: Roots,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const body = await readJson(req);
  const raw = stringField(body, 'path');
  const recursive = booleanField(body, 'recursive');
  const { abs } = checkPath(roots, raw, {
    follow: false,
    within: optionalStringField(body, 'within'),
  });
  await fsp.mkdir(abs, { recursive }).catch((err: unknown) => {
    throw fromSystemError(err, raw);
  });
  sendJson(res, 200, { ok: true });
}

/** `POST /v1/fs/realpath`: where paths really lead, for Core's private-file rules and the Files Panel's links. */
export async function realPath(
  roots: Roots,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  // A full path is at most 4096 bytes, written as JSON text.
  const body = await readJson(req, WORKSPACE_REALPATH_MAX * 4200);
  const paths = stringArrayField(body, 'paths');
  if (paths.length > WORKSPACE_REALPATH_MAX)
    throw new WorkspaceError('too_big', `At most ${WORKSPACE_REALPATH_MAX} paths at once`);
  const answer: WorkspaceRealPaths = { real: realPaths(roots, paths) };
  sendJson(res, 200, answer);
}
