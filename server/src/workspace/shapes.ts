import {
  WORKSPACE_COMMAND_MAX,
  WORKSPACE_LIST_MAX_ENTRIES,
  WORKSPACE_REALPATH_MAX,
  WORKSPACE_RUNNABLE_MAX,
  SYSTEM_PACKAGES_MAX,
  SYSTEM_PACKAGE_STATES,
  isPackageName,
  isWorkspaceErrorKind,
  type WorkspaceDiskSpace,
  type WorkspaceDiskUsage,
  type WorkspaceEntry,
  type WorkspaceErrorBody,
  type WorkspaceFamilies,
  type WorkspaceHello,
  type WorkspaceList,
  type WorkspacePackages,
  type WorkspacePictures,
  type WorkspacePorts,
  type WorkspaceProcesses,
  type WorkspaceProgram,
  type WorkspaceProgramServerMessage,
  type WorkspacePrograms,
  type WorkspaceRunResult,
  type WorkspaceStat,
  type WorkspaceWatchMessage,
  type WorkspaceWritten,
  type WorkspaceZipProgress,
} from '@sink/shared';
import { badAnswer } from './errors.js';

/**
 * Every answer from the workspace service is checked before Sink uses it (SINK-ARCHITECTURE.md, section 5.7): the
 * Workspace may be taken over, so an answer is untrusted data. Each check builds a fresh value with only the known
 * fields, of the right type and within limits; anything else is refused as "an answer Sink can't read". Nothing is
 * passed on by reference, so an odd extra field (such as `__proto__`) never reaches Sink.
 */

const MAX_NAME = 4096;
const MAX_PATH = 16 * 1024;
const MAX_ARGS = 10_000;
const MAX_PROGRAMS = 10_000;
const MAX_PROCESSES = 100_000;
const MAX_PORTS_PER_PROCESS = 10_000;

type Obj = Record<string, unknown>;

function obj(value: unknown, what: string): Obj {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw badAnswer(`${what} is not an object`);
  return value as Obj;
}

function str(value: unknown, what: string, max: number): string {
  if (typeof value !== 'string') throw badAnswer(`${what} is not text`);
  if (value.length > max) throw badAnswer(`${what} is too long`);
  return value;
}

function num(value: unknown, what: string, opts: { int?: boolean; min?: number } = {}): number {
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw badAnswer(`${what} is not a number`);
  if (opts.int && !Number.isSafeInteger(value)) throw badAnswer(`${what} is not a whole number`);
  if (opts.min !== undefined && value < opts.min) throw badAnswer(`${what} is below ${opts.min}`);
  return value;
}

const count = (value: unknown, what: string) => num(value, what, { int: true, min: 0 });

function bool(value: unknown, what: string): boolean {
  if (typeof value !== 'boolean') throw badAnswer(`${what} is not true or false`);
  return value;
}

function list<T>(
  value: unknown,
  what: string,
  max: number,
  each: (item: unknown, i: number) => T,
): T[] {
  if (!Array.isArray(value)) throw badAnswer(`${what} is not a list`);
  if (value.length > max) throw badAnswer(`${what} has more than ${max} items`);
  return value.map((item, i) => each(item, i));
}

function oneOf<T extends string>(value: unknown, what: string, allowed: readonly T[]): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value))
    throw badAnswer(`${what} is not one of ${allowed.join(', ')}`);
  return value as T;
}

function nullable<T>(value: unknown, check: (v: unknown) => T): T | null {
  return value === null ? null : check(value);
}

/** A name inside a folder: no slashes, not `.` or `..`, nothing empty. */
function entryName(value: unknown, what: string): string {
  const name = str(value, what, MAX_NAME);
  if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\0'))
    throw badAnswer(`${what} is not a file name`);
  return name;
}

const ENTRY_TYPES = ['file', 'directory', 'other'] as const;

export function asHello(value: unknown): WorkspaceHello {
  const o = obj(value, 'hello');
  return {
    protocol: count(o.protocol, 'protocol'),
    build: str(o.build, 'build', 200),
    roots: list(o.roots, 'roots', 100, (r, i) => str(r, `root ${i}`, MAX_PATH)),
    contained: bool(o.contained, 'contained'),
    // A Workspace image older than Sink's doesn't say it.
    instance: o.instance === undefined ? '' : str(o.instance, 'instance', 100),
  };
}

export function asStat(value: unknown): WorkspaceStat {
  const o = obj(value, 'file details');
  const stat: WorkspaceStat = {
    type: oneOf(o.type, 'type', ['file', 'directory', 'symlink', 'other']),
    size: count(o.size, 'size'),
    mtimeMs: num(o.mtimeMs, 'mtimeMs'),
    mode: count(o.mode, 'mode'),
  };
  if (o.target !== undefined) {
    const t = obj(o.target, 'target');
    stat.target = {
      type: oneOf(t.type, 'target type', ENTRY_TYPES),
      size: count(t.size, 'target size'),
      mtimeMs: num(t.mtimeMs, 'target mtimeMs'),
    };
  }
  return stat;
}

function asEntry(value: unknown, i: number): WorkspaceEntry {
  const o = obj(value, `entry ${i}`);
  const entry: WorkspaceEntry = {
    name: entryName(o.name, `entry ${i} name`),
    type: oneOf(o.type, `entry ${i} type`, ENTRY_TYPES),
    size: count(o.size, `entry ${i} size`),
    mtimeMs: num(o.mtimeMs, `entry ${i} mtimeMs`),
  };
  if (o.symlink !== undefined) {
    if (o.symlink !== true) throw badAnswer(`entry ${i} symlink`);
    entry.symlink = true;
  }
  if (o.broken !== undefined) {
    if (o.broken !== true) throw badAnswer(`entry ${i} broken`);
    entry.broken = true;
  }
  return entry;
}

export function asList(value: unknown): WorkspaceList {
  const o = obj(value, 'folder list');
  const entries = list(o.entries, 'entries', WORKSPACE_LIST_MAX_ENTRIES, asEntry);
  const seen = new Set<string>();
  for (const e of entries) {
    if (seen.has(e.name)) throw badAnswer(`the name ${e.name} is listed twice`);
    seen.add(e.name);
  }
  return { entries };
}

export function asWritten(value: unknown): WorkspaceWritten {
  const o = obj(value, 'save answer');
  return { size: count(o.size, 'size'), mtimeMs: num(o.mtimeMs, 'mtimeMs') };
}

export function asOk(value: unknown): void {
  if (obj(value, 'answer').ok !== true) throw badAnswer('the answer is not "ok"');
}

/** Where paths really lead: one full path (or null) for each path asked about, in the same order. */
export function asRealPaths(value: unknown, asked: number): Array<string | null> {
  const real = list(obj(value, 'real paths').real, 'real', WORKSPACE_REALPATH_MAX, (item, i) => {
    if (item === null) return null;
    const p = str(item, `real path ${i}`, 4096);
    if (!p.startsWith('/') || p.includes('\0'))
      throw badAnswer(`real path ${i} is not a full path`);
    return p;
  });
  if (real.length !== asked) throw badAnswer('real paths: not one for each path');
  return real;
}

export function asPictures(value: unknown, asked: number): WorkspacePictures['pictures'] {
  const pictures = list(obj(value, 'pictures').pictures, 'pictures', asked, (item, i) => {
    if (item === null) return null;
    const found = obj(item, `picture ${i}`);
    return { size: count(found.size, 'size'), mtimeMs: num(found.mtimeMs, 'mtimeMs', { min: 0 }) };
  });
  if (pictures.length !== asked) throw badAnswer('pictures: not one for each path');
  return pictures;
}

export function asRunnable(value: unknown, asked: number): boolean[] {
  const runnable = list(
    obj(value, 'runnable').runnable,
    'runnable',
    WORKSPACE_RUNNABLE_MAX,
    (item, i) => bool(item, `runnable ${i}`),
  );
  if (runnable.length !== asked) throw badAnswer('runnable: not one for each path');
  return runnable;
}

export function asDiskUsage(value: unknown): WorkspaceDiskUsage {
  return { bytes: count(obj(value, 'folder size').bytes, 'bytes') };
}

export function asDiskSpace(value: unknown): WorkspaceDiskSpace {
  const o = obj(value, 'disk space');
  return {
    totalBytes: count(o.totalBytes, 'totalBytes'),
    freeBytes: count(o.freeBytes, 'freeBytes'),
    availableBytes: count(o.availableBytes, 'availableBytes'),
  };
}

export function asProcesses(value: unknown): WorkspaceProcesses {
  const o = obj(value, 'processes');
  return {
    processes: list(o.processes, 'processes', MAX_PROCESSES, (p, i) => {
      const q = obj(p, `process ${i}`);
      return {
        pid: count(q.pid, 'pid'),
        ppid: count(q.ppid, 'ppid'),
        rssKb: count(q.rssKb, 'rssKb'),
        command: str(q.command, 'command', WORKSPACE_COMMAND_MAX),
      };
    }),
  };
}

export function asPorts(value: unknown): WorkspacePorts {
  const o = obj(value, 'ports');
  return {
    ports: list(o.ports, 'ports', MAX_PROCESSES, (p, i) => {
      const q = obj(p, `ports ${i}`);
      return {
        pid: count(q.pid, 'pid'),
        ports: list(q.ports, 'ports', MAX_PORTS_PER_PROCESS, (n) => {
          const port = count(n, 'port');
          if (port < 1 || port > 65535) throw badAnswer(`port ${port}`);
          return port;
        }),
      };
    }),
  };
}

function packageName(value: unknown): string {
  if (!isPackageName(value)) throw badAnswer('a package has a name Debian does not allow');
  return value;
}

export function asPackages(value: unknown): WorkspacePackages {
  const o = obj(value, 'packages');
  return {
    report: nullable(o.report, (r) => {
      const q = obj(r, 'report');
      return {
        revision: count(q.revision, 'revision'),
        // Those on the list, and those being removed.
        packages: list(q.packages, 'packages', 2 * SYSTEM_PACKAGES_MAX, (p) => {
          const one = obj(p, 'package');
          return {
            name: packageName(one.name),
            state: oneOf(one.state, 'state', SYSTEM_PACKAGE_STATES),
            ...(one.message === undefined ? {} : { message: str(one.message, 'message', 2000) }),
          };
        }),
      };
    }),
    byHand: list(o.byHand, 'byHand', MAX_PROGRAMS, packageName),
  };
}

export function asFamilies(value: unknown): WorkspaceFamilies {
  const o = obj(value, 'families');
  return {
    families: list(o.families, 'families', MAX_PROGRAMS, (f, i) => {
      const q = obj(f, `family ${i}`);
      return {
        id: str(q.id, 'id', 200),
        pid: count(q.pid, 'pid'),
        label: str(q.label, 'label', MAX_NAME),
        command: str(q.command, 'command', WORKSPACE_COMMAND_MAX),
        cwd: str(q.cwd, 'cwd', MAX_PATH),
        kind: oneOf(q.kind, 'kind', ['program', 'run']),
        running: bool(q.running, 'running'),
        known: bool(q.known, 'known'),
        processes: list(q.processes, 'processes', MAX_PROCESSES, (p, j) => {
          const r = obj(p, `process ${j}`);
          return {
            pid: count(r.pid, 'pid'),
            ppid: count(r.ppid, 'ppid'),
            command: str(r.command, 'command', WORKSPACE_COMMAND_MAX),
            memoryBytes: count(r.memoryBytes, 'memoryBytes'),
          };
        }),
      };
    }),
  };
}

export function asProgram(value: unknown): WorkspaceProgram {
  const o = obj(value, 'program');
  return {
    id: str(o.id, 'id', 200),
    pid: count(o.pid, 'pid'),
    label: str(o.label, 'label', MAX_NAME),
    command: str(o.command, 'command', MAX_PATH),
    args: list(o.args, 'args', MAX_ARGS, (a, i) => str(a, `arg ${i}`, MAX_PATH)),
    cwd: str(o.cwd, 'cwd', MAX_PATH),
    startedAt: num(o.startedAt, 'startedAt'),
    running: bool(o.running, 'running'),
    exitCode: nullable(o.exitCode, (v) => num(v, 'exitCode', { int: true })),
    signal: nullable(o.signal, (v) => str(v, 'signal', 50)),
    exitedAt: nullable(o.exitedAt, (v) => num(v, 'exitedAt')),
    closedAt: nullable(o.closedAt, (v) => num(v, 'closedAt')),
    gone: bool(o.gone, 'gone'),
    outputEnd: count(o.outputEnd, 'outputEnd'),
  };
}

export function asPrograms(value: unknown): WorkspacePrograms {
  return { programs: list(obj(value, 'programs').programs, 'programs', MAX_PROGRAMS, asProgram) };
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

function base64(value: unknown, what: string, max: number): string {
  const text = str(value, what, max);
  if (text.length % 4 !== 0 || !BASE64.test(text)) throw badAnswer(`${what} is not base64`);
  return text;
}

export function asRunResult(value: unknown, maxBytes: number): WorkspaceRunResult {
  const o = obj(value, 'run answer');
  // base64 makes 4 characters of every 3 bytes.
  const maxText = Math.ceil(maxBytes / 3) * 4 + 4;
  return {
    exitCode: nullable(o.exitCode, (v) => num(v, 'exitCode', { int: true })),
    signal: nullable(o.signal, (v) => str(v, 'signal', 50)),
    stdout: base64(o.stdout, 'stdout', maxText),
    stderr: base64(o.stderr, 'stderr', maxText),
    timedOut: bool(o.timedOut, 'timedOut'),
    tooBig: bool(o.tooBig, 'tooBig'),
  };
}

export function asZipProgress(value: unknown): WorkspaceZipProgress {
  const o = obj(value, 'zip progress');
  const progress: WorkspaceZipProgress = {
    bytesRead: count(o.bytesRead, 'bytesRead'),
    totalBytes: count(o.totalBytes, 'totalBytes'),
    skippedUnreadable: count(o.skippedUnreadable, 'skippedUnreadable'),
    done: bool(o.done, 'done'),
  };
  if (o.error !== undefined) progress.error = str(o.error, 'error', 2000);
  return progress;
}

/** A failed answer's body; null when it isn't one (then Sink says what the status was). */
export function asErrorBody(value: unknown): WorkspaceErrorBody['error'] | null {
  if (typeof value !== 'object' || value === null) return null;
  const e = (value as Obj).error;
  if (typeof e !== 'object' || e === null) return null;
  const { kind, message, protocol, build } = e as Obj;
  if (!isWorkspaceErrorKind(kind) || typeof message !== 'string') return null;
  return {
    kind,
    message: message.slice(0, 2000),
    ...(typeof protocol === 'number' && Number.isSafeInteger(protocol) ? { protocol } : {}),
    ...(typeof build === 'string' ? { build: build.slice(0, 200) } : {}),
  };
}

/** One message on a program's live connection. `maxData` limits a piece of output (base64 text). */
export function asProgramMessage(value: unknown, maxData: number): WorkspaceProgramServerMessage {
  const o = obj(value, 'message');
  switch (o.type) {
    case 'hello':
      return {
        type: 'hello',
        protocol: count(o.protocol, 'protocol'),
        build: str(o.build, 'build', 200),
        program: asProgram(o.program),
      };
    case 'output':
      return {
        type: 'output',
        stream: oneOf(o.stream, 'stream', ['stdout', 'stderr']),
        at: count(o.at, 'at'),
        data: base64(o.data, 'data', maxData),
      };
    case 'lost': {
      const from = count(o.from, 'from');
      const to = count(o.to, 'to');
      if (to < from) throw badAnswer('"lost" ends before it starts');
      return { type: 'lost', from, to };
    }
    case 'exited':
      return {
        type: 'exited',
        exitCode: nullable(o.exitCode, (v) => num(v, 'exitCode', { int: true })),
        signal: nullable(o.signal, (v) => str(v, 'signal', 50)),
      };
    case 'closed':
      return { type: 'closed' };
    case 'gone':
      return { type: 'gone' };
    default:
      throw badAnswer('unknown message type');
  }
}

/** One message on a watch's live connection. */
export function asWatchMessage(value: unknown, maxNames: number): WorkspaceWatchMessage {
  const o = obj(value, 'message');
  switch (o.type) {
    case 'ready':
      return {
        type: 'ready',
        protocol: count(o.protocol, 'protocol'),
        build: str(o.build, 'build', 200),
      };
    case 'changes':
      return {
        type: 'changes',
        names: list(o.names, 'names', maxNames, (n, i) => {
          const name = str(n, `name ${i}`, MAX_PATH);
          if (name.includes('\0') || name.startsWith('/') || name.split('/').includes('..'))
            throw badAnswer(`name ${i} leaves the folder`);
          return name;
        }),
      };
    case 'gone':
      return { type: 'gone', message: str(o.message, 'message', 2000) };
    default:
      throw badAnswer('unknown message type');
  }
}
