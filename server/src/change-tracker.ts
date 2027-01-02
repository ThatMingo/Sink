import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  countLineChanges,
  type ChangedFile,
  type FileDiff,
  type FilesChangedEntry,
  type LineCounts,
  type StepItem,
  type UndoPreview,
  type WorkspaceIfMatch,
} from '@sink/shared';
import { SavedFile } from './data-files.js';
import { writeFileAtomic } from './fs-utils.js';
import { gitBranches, gitCheckedOut, gitIgnored, runGit, splitNul } from './git.js';
import { WorkspaceCallError } from './workspace/errors.js';
import { workspaceHost } from './workspace/host.js';

/**
 * Follows which files a turn changed, with a copy from before and after, so a reply can list them
 * and Undo turn can reverse them. A change is credited only when the harness itself reports that its
 * agent wrote the file (an edit or write step that completed), never by watching the folder.
 *
 * The project's files are read and written by the workspace service, inside the project folder only (a folder on the
 * way that leads out of it is refused); the copies are Sink's own, in its data folder.
 */

const MAX_COPY_BYTES = 10 * 1024 * 1024;

/** null: the file isn't there. undefined: Sink has no copy (too big, not a plain file). */
type Copy = { hash: string; mode: number } | null | undefined;

interface FileRecord {
  path: string;
  before?: Copy;
  after?: Copy;
  /** What the harness reported, for a file Sink has no copy of. */
  reported: LineCounts;
  reportedStatus?: FileDiff['status'];
  /** Something else also changed the file while the turn was going. */
  mixed?: boolean;
  undone?: boolean;
}

interface BranchMove {
  name: string;
  before: string;
  after: string;
}

interface TurnRecord {
  turnId: string;
  projectPath: string;
  files: FileRecord[];
  branches: BranchMove[];
}

interface LiveTurn {
  sessionId: string;
  record: TurnRecord;
  /** Files as they were when a step started, by step and path. */
  starts: Map<string, Map<string, Copy>>;
  done: Set<string>;
  ignored: Map<string, boolean>;
  branchesBefore: Record<string, string>;
  /** The unignored files there were before the turn; null when unknown. */
  existed: Set<string> | null;
  ranCommand: boolean;
  /** Another session worked in the same folder, so a branch move can't be credited for sure. */
  shared: boolean;
  /** `branchesBefore` and `existed` are known. */
  ready: Promise<void>;
  /** The step changes still being read, in the order the harness told them. */
  work: Promise<void>;
}

const copyKey = (c: Copy): string => (c === undefined ? '?' : c === null ? '-' : c.hash);
const sameCopy = (a: Copy, b: Copy): boolean =>
  a !== undefined && b !== undefined && copyKey(a) === copyKey(b);

function isText(buf: Buffer): boolean {
  return !buf.subarray(0, 8000).includes(0);
}

/** The text before a diff, when the diff's every part is found exactly once in the text after it. */
export function reverseDiff(diff: FileDiff, after: string): string | null {
  if (!diff.lines || diff.lines.length === 0) return null;
  const crlf = after.includes('\r\n');
  const lines = after.replace(/\r\n/g, '\n').split('\n');
  const hunks: { oldLines: string[]; newLines: string[] }[] = [{ oldLines: [], newLines: [] }];
  for (const line of diff.lines) {
    if (line.content.startsWith('\\ No newline')) return null;
    if (line.type === 'hunk') hunks.push({ oldLines: [], newLines: [] });
    const hunk = hunks[hunks.length - 1];
    if (line.type === 'context' || line.type === 'remove') hunk.oldLines.push(line.content);
    if (line.type === 'context' || line.type === 'add') hunk.newLines.push(line.content);
  }
  let current = lines;
  for (const hunk of hunks.filter((h) => h.oldLines.length + h.newLines.length > 0).reverse()) {
    if (hunk.newLines.length === 0) return null;
    const found: number[] = [];
    for (let i = 0; i + hunk.newLines.length <= current.length; i += 1) {
      if (hunk.newLines.every((l, j) => current[i + j] === l)) found.push(i);
    }
    if (found.length !== 1) return null;
    current = [
      ...current.slice(0, found[0]),
      ...hunk.oldLines,
      ...current.slice(found[0] + hunk.newLines.length),
    ];
  }
  const text = current.join('\n');
  return crlf ? text.replace(/\n/g, '\r\n') : text;
}

/** What undoing several turns one after the other, the newest first, leaves behind (`previewUndo`). */
export interface LeftByUndo {
  files: Map<string, Copy>;
  branches: Record<string, string>;
}

export class ChangeTracker {
  private readonly live = new Map<string, LiveTurn>();

  constructor(private readonly dataDir: string) {}

  // ---- Storage ---------------------------------------------------------------------------------

  private dir(sessionId: string): string {
    return path.join(this.dataDir, 'changes', sessionId.replace(/[^a-zA-Z0-9_-]/g, '_'));
  }

  private records(sessionId: string): SavedFile<TurnRecord[]> {
    const file = path.join(this.dir(sessionId), 'turns.json');
    return new SavedFile<TurnRecord[]>(file, () => [], Array.isArray, undefined, 0o600);
  }

  private load(sessionId: string): TurnRecord[] {
    return this.records(sessionId).readOrEmpty();
  }

  private save(sessionId: string, record: TurnRecord): void {
    const file = this.records(sessionId);
    const records = file.read();
    const at = records.findIndex((r) => r.turnId === record.turnId);
    if (at >= 0) records[at] = record;
    else records.push(record);
    fs.mkdirSync(this.dir(sessionId), { recursive: true, mode: 0o700 });
    file.save(records);
  }

  private store(sessionId: string, buf: Buffer, mode: number): Copy {
    const hash = crypto.createHash('sha256').update(buf).digest('hex');
    const file = path.join(this.dir(sessionId), hash);
    if (!fs.existsSync(file)) {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      writeFileAtomic(file, buf, { mode: 0o600 });
    }
    return { hash, mode };
  }

  private content(sessionId: string, copy: Copy): Buffer | null {
    if (!copy) return null;
    try {
      return fs.readFileSync(path.join(this.dir(sessionId), copy.hash));
    } catch {
      return null;
    }
  }

  /** Gives another chat the records of these turns (old id, new id), for Undo turn there. The copies share the disk. */
  copyTurns(fromId: string, toId: string, turnIds: ReadonlyMap<string, string>): void {
    for (const record of this.load(fromId)) {
      const turnId = turnIds.get(record.turnId);
      if (!turnId) continue;
      this.save(toId, { ...record, turnId });
      for (const { hash } of record.files.flatMap((f) => [f.before ?? [], f.after ?? []].flat())) {
        const [from, to] = [fromId, toId].map((id) => path.join(this.dir(id), hash));
        // A copy never changes: its name is its content. One that is gone is missing there too, and Undo says so.
        if (fs.existsSync(from!) && !fs.existsSync(to!)) fs.linkSync(from!, to!);
      }
    }
  }

  // ---- Files -----------------------------------------------------------------------------------

  /** The path inside the project, or null when it's outside it. */
  private inside(projectPath: string, raw: string, cwd?: string | null): string | null {
    const abs = path.resolve(cwd || projectPath, raw);
    const rel = path.relative(projectPath, abs);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    if (rel.split(path.sep)[0] === '.git') return null;
    return rel.split(path.sep).join('/');
  }

  /**
   * The file as it is now, from the Workspace. null: it isn't there. undefined: no copy (too big, a link or folder,
   * outside the project, or it can't be read).
   */
  private async read(
    projectPath: string,
    rel: string,
  ): Promise<{ buf: Buffer; mode: number } | null | undefined> {
    const abs = path.join(projectPath, rel);
    try {
      const { client } = await workspaceHost();
      const st = await client.stat(abs, { within: projectPath });
      if (st.type !== 'file' || st.size > MAX_COPY_BYTES) return undefined;
      const { data } = await client.readBytes(abs, MAX_COPY_BYTES, { within: projectPath });
      return { buf: data, mode: st.mode & 0o777 };
    } catch (err) {
      return err instanceof WorkspaceCallError && err.kind === 'not_found' ? null : undefined;
    }
  }

  private async snapshot(sessionId: string, projectPath: string, rel: string): Promise<Copy> {
    const now = await this.read(projectPath, rel);
    return now ? this.store(sessionId, now.buf, now.mode) : now;
  }

  /** The file's present state, without keeping a copy of it. */
  private async present(projectPath: string, rel: string): Promise<Copy> {
    const now = await this.read(projectPath, rel);
    if (!now) return now;
    return { hash: crypto.createHash('sha256').update(now.buf).digest('hex'), mode: now.mode };
  }

  private stepPaths(
    projectPath: string,
    step: Pick<StepItem, 'kind' | 'diff' | 'input' | 'target' | 'cwd'>,
  ): string[] {
    const out = new Set<string>();
    const add = (raw: unknown): void => {
      if (typeof raw !== 'string' || !raw) return;
      const rel = this.inside(projectPath, raw, step.cwd);
      if (rel) out.add(rel);
    };
    const diffs = Array.isArray(step.diff) ? step.diff : step.diff ? [step.diff] : [];
    for (const d of diffs) {
      add(d.path);
      add(d.oldPath);
    }
    if (out.size === 0 && (step.kind === 'edit' || step.kind === 'write')) {
      const input = (step.input ?? {}) as Record<string, unknown>;
      add(input.file_path ?? input.notebook_path ?? input.path ?? step.target);
    }
    return [...out];
  }

  // ---- A turn ----------------------------------------------------------------------------------

  /** Starts following a turn. Resolves once it is known how the folder was before it. */
  async startTurn(sessionId: string, turnId: string, projectPath: string): Promise<void> {
    await this.follow(sessionId, { turnId, projectPath, files: [], branches: [] }, []);
  }

  /**
   * The harness goes on with a turn that ended (a background subagent came back): what it changes now belongs to the
   * same turn, so its record goes on. The steps in `doneSteps` were worked through before.
   */
  resumeTurn(sessionId: string, turnId: string, projectPath: string, doneSteps: string[]): void {
    const record = this.load(sessionId).find((r) => r.turnId === turnId);
    void this.follow(
      sessionId,
      record ?? { turnId, projectPath, files: [], branches: [] },
      doneSteps,
    );
  }

  private follow(sessionId: string, record: TurnRecord, doneSteps: string[]): Promise<void> {
    const { projectPath } = record;
    const turn: LiveTurn = {
      sessionId,
      record,
      starts: new Map(),
      done: new Set(doneSteps),
      ignored: new Map(),
      branchesBefore: {},
      existed: null,
      ranCommand: false,
      shared: false,
      ready: Promise.resolve(),
      work: Promise.resolve(),
    };
    turn.ready = Promise.all([
      gitBranches(projectPath),
      runGit(projectPath, ['ls-files', '-co', '--exclude-standard', '-z'], { timeoutMs: 5000 }),
    ]).then(([branchesBefore, listing]) => {
      turn.branchesBefore = branchesBefore;
      turn.existed = listing.ok ? new Set(splitNul(listing.stdout)) : null;
    });
    for (const other of this.live.values()) {
      if (other.record.projectPath === projectPath) {
        other.shared = true;
        turn.shared = true;
      }
    }
    this.live.set(record.turnId, turn);
    return turn.ready;
  }

  /**
   * Call at every change of a step. The files are read right away, before the agent goes on; the changes of a turn
   * are worked through one after another, in the order they came.
   */
  stepChanged(turnId: string, step: StepItem): void {
    const turn = this.live.get(turnId);
    if (!turn) return;
    // A copy of the step as it is now: the harness's later updates change the same object.
    const now: StepItem = { ...step };
    turn.work = turn.work.then(() => this.stepChangedNow(turn, now));
  }

  /** Every step change told so far has been worked through. */
  private async settled(turn: LiveTurn): Promise<void> {
    for (let at = turn.work; ; at = turn.work) {
      await at.catch(() => undefined);
      if (at === turn.work) return;
    }
  }

  private async stepChangedNow(turn: LiveTurn, step: StepItem): Promise<void> {
    if (turn.done.has(step.id)) return;
    if (step.kind !== 'edit' && step.kind !== 'write' && !step.diff) {
      if (step.kind !== 'read' && step.kind !== 'search' && step.kind !== 'web')
        turn.ranCommand = true;
      return;
    }
    const { projectPath } = turn.record;
    const starts = turn.starts.get(step.id) ?? new Map<string, Copy>();
    turn.starts.set(step.id, starts);
    if (step.status === 'running') {
      const fresh = this.stepPaths(projectPath, step).filter((rel) => !starts.has(rel));
      const copies = await Promise.all(
        fresh.map((rel) => this.snapshot(turn.sessionId, projectPath, rel)),
      );
      fresh.forEach((rel, i) => starts.set(rel, copies[i]));
      return;
    }
    turn.done.add(step.id);
    if (step.status !== 'completed') return;
    for (const rel of this.stepPaths(projectPath, step)) await this.credit(turn, step, rel, starts);
    this.save(turn.sessionId, turn.record);
  }

  private async credit(
    turn: LiveTurn,
    step: StepItem,
    rel: string,
    starts: Map<string, Copy>,
  ): Promise<void> {
    const { sessionId, record } = turn;
    const diffs = Array.isArray(step.diff) ? step.diff : step.diff ? [step.diff] : [];
    const diff = diffs.find((d) => this.inside(record.projectPath, d.path, step.cwd) === rel);
    const reported: LineCounts = {
      additions: diff?.additions ?? 0,
      deletions: diff?.deletions ?? 0,
    };
    const after = await this.snapshot(sessionId, record.projectPath, rel);
    const start = starts.get(rel);
    // The harness may have written the file before Sink heard that the step started.
    const raced = !starts.has(rel) || (sameCopy(start, after) && Boolean(diff?.lines?.length));

    await turn.ready;
    const known = record.files.find((f) => f.path === rel);
    if (known?.undone) {
      // Put back by Undo turn, and changed again after the harness went on: a change of its own.
      record.files.splice(record.files.indexOf(known), 1);
    } else if (known) {
      const untouched = raced
        ? sameCopy(this.reversed(sessionId, diff, after), known.after) ||
          sameCopy(after, known.after)
        : sameCopy(start, known.after);
      if (!untouched) known.mixed = true;
      known.after = after;
      known.reported = {
        additions: known.reported.additions + reported.additions,
        deletions: known.reported.deletions + reported.deletions,
      };
      return;
    }

    let before: Copy = raced ? this.reversed(sessionId, diff, after) : start;
    const wroteAll = step.kind === 'write' && !diff?.lines?.some((l) => l.type !== 'add');
    if (wroteAll && turn.existed && !turn.existed.has(rel) && (raced || sameCopy(start, after))) {
      // Wasn't there before the turn, and the harness wrote it.
      before = null;
    }
    if (sameCopy(before, after) && reported.additions + reported.deletions === 0) return;
    if (sameCopy(before, after)) before = undefined;
    record.files.push({ path: rel, before, after, reported, reportedStatus: diff?.status });
  }

  private reversed(sessionId: string, diff: FileDiff | undefined, after: Copy): Copy {
    const buf = this.content(sessionId, after);
    if (!diff || !after || !buf || !isText(buf)) return undefined;
    const text = reverseDiff(diff, buf.toString('utf8'));
    return text === null ? undefined : this.store(sessionId, Buffer.from(text, 'utf8'), after.mode);
  }

  private async updateIgnored(turn: LiveTurn): Promise<void> {
    const open = turn.record.files.map((f) => f.path).filter((p) => !turn.ignored.has(p));
    if (open.length === 0) return;
    const ignored = await gitIgnored(turn.record.projectPath, open);
    for (const p of open) turn.ignored.set(p, ignored.has(p));
  }

  private entry(sessionId: string, f: FileRecord): FilesChangedEntry {
    const counts =
      this.counts(sessionId, f.before, f.after, f.mixed ? f.reported : null) ?? f.reported;
    let status: FilesChangedEntry['status'] = 'modified';
    if (f.before === null) status = 'added';
    else if (f.before === undefined) status = f.reportedStatus ?? 'modified';
    else if (f.after === null) status = 'deleted';
    return { path: f.path, status, ...counts, ...(f.undone ? { undone: true } : {}) };
  }

  private counts(
    sessionId: string,
    a: Copy,
    b: Copy,
    override: LineCounts | null,
  ): LineCounts | null {
    if (override) return override;
    if (a === undefined || b === undefined) return null;
    const before = a === null ? Buffer.alloc(0) : this.content(sessionId, a);
    const after = b === null ? Buffer.alloc(0) : this.content(sessionId, b);
    if (!before || !after) return null;
    if (!isText(before) || !isText(after)) return { additions: 0, deletions: 0 };
    return countLineChanges(before.toString('utf8'), after.toString('utf8'));
  }

  private listed(turn: LiveTurn): FileRecord[] {
    return turn.record.files.filter(
      (f) => turn.ignored.get(f.path) !== true && (f.mixed || !sameCopy(f.before, f.after)),
    );
  }

  /** The files the running turn changed so far. */
  async filesSoFar(turnId: string): Promise<FilesChangedEntry[] | null> {
    const turn = this.live.get(turnId);
    if (!turn) return null;
    await this.settled(turn);
    if (turn.record.files.length === 0) return null;
    await this.updateIgnored(turn);
    return this.listed(turn).map((f) => this.entry(turn.sessionId, f));
  }

  /** Ends a turn: what it changed, and whether there's anything to undo. */
  async finishTurn(
    turnId: string,
  ): Promise<{ files: FilesChangedEntry[]; canUndo: boolean } | null> {
    const turn = this.live.get(turnId);
    if (!turn) return null;
    await this.settled(turn);
    await turn.ready;
    await this.updateIgnored(turn);
    const { record, sessionId } = turn;
    record.files = this.listed(turn);
    if (turn.ranCommand && !turn.shared) {
      const now = await gitBranches(record.projectPath);
      for (const [name, before] of Object.entries(turn.branchesBefore)) {
        if (!now[name] || now[name] === before) continue;
        const known = record.branches.find((b) => b.name === name);
        if (!known) record.branches.push({ name, before, after: now[name] });
        // Moved on from where the turn itself left it. Moved by something else meanwhile, it stays as it was written
        // down, and Undo turn then says that the branch moved again.
        else if (known.after === before) known.after = now[name];
      }
    }
    this.live.delete(turnId);
    if (record.files.length + record.branches.length > 0) this.save(sessionId, record);
    const canUndo = record.files.some((f) => !f.undone) || record.branches.length > 0;
    return { files: record.files.map((f) => this.entry(sessionId, f)), canUndo };
  }

  // ---- The Changed Files Panel -----------------------------------------------------------------

  /** Each file's copy from before the session's first change to it that still stands. */
  private baselines(
    sessionId: string,
  ): Map<string, { projectPath: string; first: FileRecord; all: FileRecord[] }> {
    const out = new Map<string, { projectPath: string; first: FileRecord; all: FileRecord[] }>();
    for (const record of this.load(sessionId)) {
      for (const f of record.files) {
        if (f.undone) continue;
        const known = out.get(f.path);
        if (known) known.all.push(f);
        else out.set(f.path, { projectPath: record.projectPath, first: f, all: [f] });
      }
    }
    return out;
  }

  async changedFiles(sessionId: string): Promise<ChangedFile[]> {
    const base = this.baselines(sessionId);
    const projectPath = [...base.values()][0]?.projectPath;
    if (!projectPath) return [];
    const ignored = await gitIgnored(projectPath, [...base.keys()]);
    const shown = [...base].filter(([rel]) => !ignored.has(rel));
    const { client } = await workspaceHost();
    // Gone = the Workspace says so; a file it can't look at (a link out) is still listed.
    const gones = await Promise.all(
      shown.map(([rel, b]) =>
        client.stat(path.join(b.projectPath, rel), { within: b.projectPath }).then(
          () => false,
          (err: unknown) => err instanceof WorkspaceCallError && err.kind === 'not_found',
        ),
      ),
    );
    const out: ChangedFile[] = [];
    for (const [i, [rel, b]] of shown.entries()) {
      const gone = gones[i]!;
      const isNew = b.first.before === null;
      // Made and removed again: nothing is left to show.
      if (gone && isNew) continue;
      out.push({ path: rel, status: gone ? 'deleted' : isNew ? 'added' : 'modified' });
    }
    return out;
  }

  /** Worked out only for the files asked for, which are the ones on screen. */
  async changedFileCounts(sessionId: string, paths: string[]): Promise<Record<string, LineCounts>> {
    const base = this.baselines(sessionId);
    const out: Record<string, LineCounts> = {};
    const asked = paths.filter((rel) => base.has(rel));
    const nows = await Promise.all(asked.map((rel) => this.read(base.get(rel)!.projectPath, rel)));
    for (const [i, rel] of asked.entries()) {
      const b = base.get(rel)!;
      const now = nows[i];
      const before =
        b.first.before === null ? Buffer.alloc(0) : this.content(sessionId, b.first.before);
      if (before && now !== undefined) {
        const after = now?.buf ?? Buffer.alloc(0);
        out[rel] =
          isText(before) && isText(after)
            ? countLineChanges(before.toString('utf8'), after.toString('utf8'))
            : { additions: 0, deletions: 0 };
      } else {
        out[rel] = b.all.reduce(
          (sum, f) => ({
            additions: sum.additions + f.reported.additions,
            deletions: sum.deletions + f.reported.deletions,
          }),
          { additions: 0, deletions: 0 },
        );
      }
    }
    return out;
  }

  /** The file before the session's first change, or before and after one turn. */
  fileVersions(
    sessionId: string,
    rel: string,
    turnId?: string,
  ): { before: Buffer | null; after: Buffer | null } | null {
    if (turnId) {
      const f = this.load(sessionId)
        .find((r) => r.turnId === turnId)
        ?.files.find((x) => x.path === rel);
      return f
        ? { before: this.content(sessionId, f.before), after: this.content(sessionId, f.after) }
        : null;
    }
    const b = this.baselines(sessionId).get(rel);
    if (!b) return null;
    const last = [...b.all].reverse().find((f) => f.after) ?? b.first;
    return {
      before: this.content(sessionId, b.first.before),
      after: this.content(sessionId, last.after) ?? this.content(sessionId, last.before),
    };
  }

  // ---- Undo turn -------------------------------------------------------------------------------

  private async checkFile(
    record: TurnRecord,
    sessionId: string,
    f: FileRecord,
    left?: LeftByUndo,
  ): Promise<string | null> {
    if (f.undone) return 'already undone';
    const now = left?.files.has(f.path)
      ? left.files.get(f.path)
      : await this.present(record.projectPath, f.path);
    // Already as it was before the turn, such as after the harness's own undo.
    if (sameCopy(now, f.before)) return null;
    if (f.mixed) return 'something else changed it during the turn';
    if (f.before === undefined || f.after === undefined)
      return 'Sink has no copy from before the turn';
    if (f.before && !this.content(sessionId, f.before))
      return 'Sink has no copy from before the turn';
    if (now === undefined || copyKey(now) !== copyKey(f.after))
      return 'changed again since the turn';
    return null;
  }

  /** `left`: how the undo of the turns after this one leaves the files and branches; this one's is added to it. */
  async previewUndo(
    sessionId: string,
    turnId: string,
    left?: LeftByUndo,
  ): Promise<UndoPreview | null> {
    const record = this.load(sessionId).find((r) => r.turnId === turnId);
    if (!record) return null;
    const out: UndoPreview = { files: [], skippedFiles: [], branches: [], skippedBranches: [] };
    const ignored = await gitIgnored(
      record.projectPath,
      record.files.map((f) => f.path),
    );
    for (const f of record.files) {
      if (f.undone) continue;
      const reason = ignored.has(f.path)
        ? 'Git ignores it'
        : await this.checkFile(record, sessionId, f, left);
      if (reason) out.skippedFiles.push({ name: f.path, reason });
      else {
        const action = f.before === null ? 'remove' : f.after === null ? 'bring back' : 'restore';
        out.files.push({ name: f.path, action });
        left?.files.set(f.path, f.before);
      }
    }
    const now = {
      ...(record.branches.length > 0 ? await gitBranches(record.projectPath) : {}),
      ...left?.branches,
    };
    for (const b of record.branches) {
      if (now[b.name] !== b.after) {
        out.skippedBranches.push({ name: b.name, reason: 'moved again since the turn' });
        continue;
      }
      const commit = await runGit(record.projectPath, ['cat-file', '-e', `${b.before}^{commit}`]);
      if (commit.ok) {
        out.branches.push({ name: b.name, action: 'move back' });
        if (left) left.branches[b.name] = b.before;
      } else
        out.skippedBranches.push({
          name: b.name,
          reason: 'its commit from before the turn no longer exists',
        });
    }
    return out;
  }

  async undo(sessionId: string, turnId: string): Promise<UndoPreview | null> {
    const plan = await this.previewUndo(sessionId, turnId);
    const record = this.load(sessionId).find((r) => r.turnId === turnId);
    if (!plan || !record) return null;
    const done: UndoPreview = { ...plan, files: [], branches: [] };
    for (const item of plan.files) {
      const f = record.files.find((x) => x.path === item.name)!;
      // Looked at again right before writing, so nothing newer is overwritten.
      const reason =
        (await this.checkFile(record, sessionId, f)) ?? (await this.restore(record, sessionId, f));
      if (reason) done.skippedFiles.push({ name: f.path, reason });
      else {
        f.undone = true;
        done.files.push(item);
      }
    }
    for (const item of plan.branches) {
      const b = record.branches.find((x) => x.name === item.name)!;
      const reason = await this.moveBack(record.projectPath, b);
      if (reason) done.skippedBranches.push({ name: b.name, reason });
      else done.branches.push(item);
    }
    // The branch record is kept only as long as its turn can still be undone.
    record.branches = [];
    this.save(sessionId, record);
    return done;
  }

  private async restore(
    record: TurnRecord,
    sessionId: string,
    f: FileRecord,
  ): Promise<string | null> {
    const abs = path.join(record.projectPath, f.path);
    const within = record.projectPath;
    try {
      if (sameCopy(await this.present(record.projectPath, f.path), f.before)) return null;
      const { client } = await workspaceHost();
      // The service changes the file only if it is still exactly as the turn left it, checked right before the
      // change: an edit made meanwhile is never overwritten or deleted (review M2, finding 2).
      if (f.after === undefined) return 'changed again since the turn';
      const ifMatch: WorkspaceIfMatch = f.after ? { sha256: f.after.hash } : { missing: true };
      if (!f.before) {
        await client.delete({ path: abs, within, ifMatch });
        return null;
      }
      const buf = this.content(sessionId, f.before);
      if (!buf) return 'Sink has no copy from before the turn';
      // Written inside the project only: a folder on the way that now leads out of it is refused.
      await client.write(abs, buf, { within, mkdirs: true, mode: f.before.mode, ifMatch });
      return null;
    } catch (err) {
      if (err instanceof WorkspaceCallError && err.kind === 'changed')
        return 'changed again since the turn';
      if (err instanceof WorkspaceCallError && err.kind === 'not_allowed')
        return 'its folder now leads out of the project';
      return `could not be written (${(err as Error).message})`;
    }
  }

  private async moveBack(projectPath: string, b: BranchMove): Promise<string | null> {
    const folder = (await gitCheckedOut(projectPath))[b.name];
    const changed = folder
      ? await runGit(projectPath, [
          'diff-tree',
          '-r',
          '-z',
          '--name-only',
          '--no-renames',
          b.before,
          b.after,
        ])
      : null;
    // Moves the branch only if it's still where the turn left it.
    const move = await runGit(projectPath, [
      'update-ref',
      `refs/heads/${b.name}`,
      b.before,
      b.after,
    ]);
    if (!move.ok) return 'moved again since the turn';
    if (!folder || !changed?.ok) return null;
    // What the turn committed is no longer committed, so it must not stay staged either. Anything
    // staged since then stays as it is.
    const paths = splitNul(changed.stdout);
    const staged = await runGit(folder, [
      'diff-index',
      '--cached',
      '-z',
      '--name-only',
      '--no-renames',
      b.after,
      '--',
      ...paths,
    ]);
    const touched = new Set(splitNul(staged.stdout));
    const reset = paths.filter((p) => !touched.has(p));
    if (reset.length > 0) await runGit(folder, ['reset', '-q', '--', ...reset]);
    return null;
  }
}
