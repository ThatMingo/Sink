// Reading Sink's own data files at startup without ever losing one (moved out of store.ts, review A).
import { markReplaced } from './live-turns.js';
import type { SinkStore } from './store.js';
import { StoreError } from './store-error.js';
import type { Project, Session, SessionDraft, Turn } from '@sink/shared';
import { readTranscript, TurnWriter, snapshot } from './transcript-log.js';
import { writeFileAtomic } from './fs-utils.js';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Reads one of Sink's own data files at startup. A file that exists but can't be read as the
 * expected kind is never silently replaced by the fallback: a copy of it is kept next to it and
 * `onDamaged` is told, so the next write can't destroy the only copy of the user's data.
 */
export function readJsonKeepingDamaged<T>(
  filePath: string,
  fallback: T,
  isValid: (value: unknown) => boolean,
  onDamaged: (message: string) => void,
): T {
  let reason: string;
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (isValid(parsed)) return parsed as T;
    reason = 'unexpected content';
  } catch (err) {
    // Never the parser's own words: they quote a piece of the file, which may be a key (review A, finding 5).
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENOENT') return fallback;
    reason = readProblem(err);
  }
  const backupPath = keepCopy(filePath);
  if (!backupPath) {
    // Refuse to start rather than overwrite the only copy, or show a Sink without its chats.
    throw new Error(cannotStart(filePath, reason));
  }
  onDamaged(
    `${path.basename(filePath)} could not be read (${reason}). A copy was kept as ${path.basename(backupPath)}.`,
  );
  return fallback;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Why a file could not be read, in a few words that never quote it. */
function readProblem(err: unknown): string {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return err instanceof SyntaxError ? 'not valid JSON' : code ? `error ${code}` : 'read error';
}

/** What the log says when Sink can't start because of one of its own files (reliability audit, findings 1 and 9). */
export function cannotStart(filePath: string, reason: string): string {
  return (
    `Sink can't start, because it can't read its own file ${filePath} (${reason}). Nothing was changed or deleted. ` +
    'Make sure that the user Sink runs as may read and write this file and its folder, and that the disk is not ' +
    'full, then start Sink again. See "When Sink does not start or hangs" in docs/KEEP-RUNNING.md.'
  );
}

/**
 * Leaves out the entries of a list that can't be used, so that one odd entry never stops the rest. The file is copied
 * first and `onDamaged` is told. Null: nothing was left out. Otherwise the caller saves the list it gets.
 */
export function dropUnusable<T>(
  filePath: string,
  entries: T[],
  isUsable: (entry: T) => boolean,
  onDamaged: (message: string) => void,
): T[] | null {
  const usable = entries.filter(isUsable);
  const dropped = entries.length - usable.length;
  if (dropped === 0) return null;
  const copy = keepCopy(filePath);
  if (!copy)
    throw new Error(cannotStart(filePath, 'some of it is damaged, and no copy could be made'));
  onDamaged(
    `${dropped} of ${entries.length} entries in ${path.basename(filePath)} could not be used and were left out. ` +
      `A copy was kept as ${path.basename(copy)}.`,
  );
  return usable;
}

/** A saved draft with every part the screen counts on, or null when it holds nothing usable. */
export function usableDraft(raw: unknown): SessionDraft | null {
  const draft = raw as Partial<SessionDraft> | null | undefined;
  if (!draft || typeof draft !== 'object' || typeof draft.text !== 'string') return null;
  return {
    ...draft,
    text: draft.text,
    attachments: Array.isArray(draft.attachments)
      ? draft.attachments.filter((a) => typeof a?.id === 'string')
      : [],
    updatedAt: typeof draft.updatedAt === 'string' ? draft.updatedAt : new Date(0).toISOString(),
  };
}

/** Saved drafts, by project. One that can't be used is left out, with a copy of the file kept. */
export function readDrafts(
  filePath: string,
  onDamaged: (message: string) => void,
): Record<string, SessionDraft> {
  const saved = readJsonKeepingDamaged(filePath, {}, isPlainObject, onDamaged);
  const all = Object.entries(saved);
  const usable = dropUnusable(filePath, all, ([, draft]) => usableDraft(draft) !== null, onDamaged);
  const drafts = Object.fromEntries((usable ?? all).map(([id, d]) => [id, usableDraft(d)!]));
  if (usable) writeFileAtomic(filePath, `${JSON.stringify(drafts, null, 2)}\n`);
  return drafts;
}

const allTexts = (entry: unknown, keys: string[]): boolean =>
  isPlainObject(entry) && keys.every((key) => typeof entry[key] === 'string');

export const isUsableProject = (p: Project): boolean => allTexts(p, ['id', 'name', 'path']);
export const isUsableSession = (s: Session): boolean =>
  allTexts(s, ['id', 'projectId', 'harnessId']);

/**
 * One small file of Sink's own that is read and saved as a whole (reliability audit, findings 3 and 4). Only a missing
 * file counts as empty. A damaged one is put aside (`<name>.damaged-<time>`) before a new one is begun. One that can't
 * be read at all is never written over: saving is refused until it can be read again.
 */
export class SavedFile<T> {
  private told = false;

  constructor(
    private readonly filePath: string,
    private readonly empty: () => T,
    private readonly isValid: (value: unknown) => boolean,
    private readonly onProblem: (message: string) => void = (message) =>
      console.error(`[sink:files] ${message}`),
    private readonly mode?: number,
  ) {}

  /** What is saved. Throws while the file is there and can't be read. */
  read(): T {
    const name = path.basename(this.filePath);
    let text: string;
    try {
      text = fs.readFileSync(this.filePath, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return this.empty();
      if (!this.told) this.onProblem(`${name} can't be read right now (${readProblem(err)}).`);
      this.told = true;
      throw new StoreError(
        `Sink's own file ${name} can't be read right now, so nothing was saved over it.`,
        503,
      );
    }
    this.told = false;
    try {
      const value: unknown = JSON.parse(text);
      if (this.isValid(value)) return value as T;
    } catch {
      // Not JSON: damaged, like unexpected content.
    }
    const aside = `${this.filePath}.damaged-${Date.now()}`;
    fs.renameSync(this.filePath, aside);
    this.onProblem(`${name} was damaged. It was kept as ${path.basename(aside)}.`);
    return this.empty();
  }

  /** What is saved, for showing: empty while the file can't be read. */
  readOrEmpty(): T {
    try {
      return this.read();
    } catch {
      return this.empty();
    }
  }

  /** Saves the whole file. Throws, and changes nothing, when what is there can't be read or the save fails. */
  save(value: T): void {
    this.read();
    writeFileAtomic(this.filePath, `${JSON.stringify(value, null, 2)}\n`, { mode: this.mode });
  }
}

/** Keeps a copy of a data file next to it (`<name>.damaged-<time>`), before Sink writes over it; its name, or null. */
export function keepCopy(filePath: string): string | null {
  const backupPath = `${filePath}.damaged-${Date.now()}`;
  try {
    fs.copyFileSync(filePath, backupPath);
    return backupPath;
  } catch {
    return null;
  }
}

// A same-size edit can share the previous write's timestamp on Linux.
// Check the append boundary directly, with constant cost even for huge files.
function transcriptVersion(file: string, info: fs.BigIntStats): string {
  const size = Number(info.size);
  const tail = Buffer.alloc(Math.min(size, 4096));
  const fd = fs.openSync(file, 'r');
  try {
    if (fs.readSync(fd, tail, 0, tail.length, size - tail.length) !== tail.length)
      throw new Error('Session copy changed while checking the last save');
  } finally {
    fs.closeSync(fd);
  }
  return [info.dev, info.ino, info.size, info.ctimeNs, tail.toString('base64')].join(':');
}

/**
 * Whether a chat has a copy on disk. Only "no such file" means no. Any other failure throws: a copy that can't be
 * looked at now is still there, and taking it for deleted loses replies (GPT's check of the reliability fixes, D7).
 */
function copyExists(file: string): boolean {
  try {
    fs.statSync(file);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw err;
  }
}

// Keep only the live turn's comparison state. A full save, a different
// writer or outside damage invalidates it, even for same-size replacements.
export class TranscriptFiles {
  constructor(
    private readonly store: Pick<
      SinkStore,
      'readSavedTurns' | 'saveSessionTurns' | 'sessionCopyPath'
    >,
  ) {}
  /**
   * Turns that are ahead of their saved copy, because it could not be written; null hides a saved turn that never
   * started. Everything that reads a chat gets these instead.
   */
  private readonly ahead = new Map<string, Turn | null>();

  putAhead(turnId: string, turn: Turn | null): void {
    this.ahead.set(turnId, turn);
  }

  aheadTurn(turnId: string): Turn | undefined {
    return this.ahead.get(turnId) ?? undefined;
  }

  /** Sink deleted this chat's copy: what waited to be saved into it goes too. */
  copyDeleted(sessionId: string): void {
    for (const [id, turn] of this.ahead) if (turn?.sessionId === sessionId) this.ahead.delete(id);
  }

  caughtUp(turnId: string): void {
    this.ahead.delete(turnId);
  }

  withAhead(turns: Turn[]): Turn[] {
    if (this.ahead.size === 0) return turns;
    return turns.flatMap((saved) => {
      const newer = this.ahead.get(saved.id);
      return newer === undefined ? [saved] : newer ? [snapshot(newer) as Turn] : [];
    });
  }

  // An append to another turn leaves every existing index valid. A replacement
  // (Undo, import, deletion, outside edit) requires a fresh lookup.
  private readonly writers = new WeakMap<
    Turn,
    { generation: { version: string }; writer: TurnWriter }
  >();
  private readonly generations = new Map<string, WeakRef<{ version: string }>>();

  private generation(file: string, info: fs.BigIntStats) {
    const version = transcriptVersion(file, info);
    const previous = this.generations.get(file)?.deref();
    if (previous?.version === version) return previous;
    // Keep file names only while turns are still reachable.
    if (this.generations.size >= 256)
      for (const [name, ref] of this.generations) if (!ref.deref()) this.generations.delete(name);
    const generation = { version };
    this.generations.set(file, new WeakRef(generation));
    return generation;
  }

  current(turn: Turn): Turn | undefined {
    // The saved copy is the older one now: taking it back would lose the answer.
    if (this.ahead.get(turn.id) === turn) return turn;
    const file = this.store.sessionCopyPath(turn.sessionId);
    const cached = this.writers.get(turn);
    const stat = () => fs.statSync(file, { bigint: true });
    let turns: Turn[];
    try {
      if (!copyExists(file)) return undefined;
      if (cached && cached.generation === this.generation(file, stat())) return turn;

      // An import or Undo replaced the copy. Rebase once, including for agent
      // activity (which is never persisted and would otherwise miss every time).
      turns = this.store.readSavedTurns(turn.sessionId);
    } catch {
      // The copy can't be read now, which says nothing about this turn: it goes on, and its save waits until it works.
      return turn;
    }
    const index = turns.findIndex((saved) => saved.id === turn.id);
    if (index < 0) return undefined;
    const saved = turns[index];
    const writer = new TurnWriter(index, snapshot(saved) as Turn);
    const { agents } = turn;
    markReplaced(turn);
    for (const key of Object.keys(turn)) Reflect.deleteProperty(turn, key);
    Object.defineProperties(turn, Object.getOwnPropertyDescriptors({ ...saved, agents }));
    this.writers.set(turn, { generation: this.generation(file, stat()), writer });
    return turn;
  }

  read(file: string, recovered: () => void): Turn[] {
    if (!copyExists(file)) return [];
    const bytes = fs.readFileSync(file);
    const { turns, validBytes } = readTranscript(bytes);
    if (validBytes < bytes.length) {
      writeFileAtomic(file + '.damaged-' + Date.now(), bytes.subarray(validBytes), { mode: 0o600 });
      fs.truncateSync(file, validBytes);
      recovered();
    }
    return turns;
  }

  save(turn: Turn): void {
    const file = this.store.sessionCopyPath(turn.sessionId);
    const stat = () => fs.statSync(file, { bigint: true });

    if (!copyExists(file)) {
      const initial = { ...turn, agents: undefined, notSaved: undefined };
      this.store.saveSessionTurns(turn.sessionId, [initial]);
      this.writers.set(turn, {
        generation: this.generation(file, stat()),
        writer: new TurnWriter(0, JSON.parse(JSON.stringify(initial))),
      });
      return;
    }
    let info = stat();
    let generation = this.generation(file, info);
    const cached = this.writers.get(turn);
    let writer = cached?.writer;
    if (!writer || cached?.generation !== generation) {
      const turns = this.store.readSavedTurns(turn.sessionId);
      const i = turns.findIndex((t) => t.id === turn.id);
      writer = new TurnWriter(i < 0 ? turns.length : i, turns[i]);
      info = stat();
      generation = this.generation(file, info);
    }
    writer.write(turn, Number(info.size), (record) => fs.appendFileSync(file, record));
    generation.version = transcriptVersion(file, stat());
    this.writers.set(turn, { generation, writer });
  }
}
