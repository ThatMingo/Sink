/**
 * The workspace service's language: what Core and the service in the Workspace box say to each other
 * (SINK-ARCHITECTURE.md, section 5). Both sides read this one file, so they can't drift apart.
 *
 * Plain web requests (HTTP) under `/v1/`. Every request carries the workspace token
 * (`Authorization: Bearer <token>`) and the protocol number (`X-Sink-Workspace-Protocol`). Every answer
 * carries the service's protocol number and build id in the same headers. A different protocol number gets
 * no work: the answer is 409 with the kind `version_mismatch`.
 */

/** Raised only when an older partner can no longer understand a newer message (section 5.6). */
export const WORKSPACE_PROTOCOL = 2;

export const WORKSPACE_PROTOCOL_HEADER = 'x-sink-workspace-protocol';
export const WORKSPACE_BUILD_HEADER = 'x-sink-workspace-build';
/**
 * The token on forwarded addresses (`/forward/<port>/…`), instead of `Authorization`, which then reaches the
 * program as the browser sent it. Removed before forwarding, with the protocol header.
 */
export const WORKSPACE_TOKEN_HEADER = 'x-sink-workspace-token';
/** On a file read: the file's last change, in milliseconds, so Core can tell whether it changed since. */
export const WORKSPACE_MTIME_HEADER = 'x-sink-workspace-mtime';

/**
 * The service's first line of output once it listens: `<this> <address>:<port> (build <build>)`. Core reads it when
 * it starts the service itself on any free port.
 */
export const WORKSPACE_LISTENING_LINE = 'Workspace service listening on';

/** The shortest workspace token the service accepts. Core makes 64 random characters. */
export const WORKSPACE_TOKEN_MIN_LENGTH = 32;

/**
 * Every failed answer is `{ error: { kind, message } }` with one of these kinds (section 5.7). `workspace_down`
 * is only ever said by Core, when the service doesn't answer at all.
 */
export const WORKSPACE_ERROR_KINDS = [
  'bad_token',
  'bad_request',
  'not_allowed',
  'not_found',
  'already_exists',
  'changed',
  'too_big',
  'timed_out',
  'version_mismatch',
  'failed',
  'port_closed',
  'workspace_down',
] as const;
export type WorkspaceErrorKind = (typeof WORKSPACE_ERROR_KINDS)[number];

export const WORKSPACE_ERROR_STATUS: Record<WorkspaceErrorKind, number> = {
  bad_token: 401,
  bad_request: 400,
  not_allowed: 403,
  not_found: 404,
  already_exists: 409,
  changed: 412,
  too_big: 413,
  timed_out: 504,
  version_mismatch: 409,
  failed: 500,
  port_closed: 502,
  workspace_down: 503,
};

export interface WorkspaceErrorBody {
  error: {
    kind: WorkspaceErrorKind;
    message: string;
    /** Only with `version_mismatch`: what the service speaks, so Core can say it in plain words. */
    protocol?: number;
    build?: string;
  };
}

export function isWorkspaceErrorKind(value: unknown): value is WorkspaceErrorKind {
  return (WORKSPACE_ERROR_KINDS as readonly string[]).includes(value as string);
}

/** `GET /v1/hello`: who answers. */
export interface WorkspaceHello {
  protocol: number;
  build: string;
  /** The folders the service works in. Every path outside them is refused. */
  roots: string[];
  /**
   * Whether everything a program starts is surely kept with it, so Stop ends all of it: each program has its own
   * control group (Linux). False: each program is only its own process group, and a process that leaves the group
   * on purpose is not reached (a Mac without Docker; docs/WORK/STOPPING-PROGRAMS.md).
   */
  contained: boolean;
  /** Another one at every start of the service, so Sink sees that it restarted. */
  instance: string;
}

export type WorkspaceEntryType = 'file' | 'directory' | 'symlink' | 'other';

/**
 * Every file call (`stat`, `list`, `read`, `write`, `rename`, `copy`, `delete`, `mkdir`) may name a `within` folder,
 * in the query or the request: the path must stay inside it with links resolved, or the answer is `not_allowed`. Core
 * names the project folder, so a link inside a project can't lead out of it. The `within` folder itself can't be
 * renamed, deleted or replaced.
 */

/** `GET /v1/fs/stat?path=`: one file or folder, without following a link at the end of the path. */
export interface WorkspaceStat {
  type: WorkspaceEntryType;
  size: number;
  mtimeMs: number;
  /** Unix permission bits, such as 0o644. */
  mode: number;
  /** For a link: what it leads to, followed. Missing when the link is broken. */
  target?: { type: Exclude<WorkspaceEntryType, 'symlink'>; size: number; mtimeMs: number };
}

/** One entry of `GET /v1/fs/list?path=`. Links are followed for `type` and `size`; `symlink` says it was one. */
export interface WorkspaceEntry {
  name: string;
  type: Exclude<WorkspaceEntryType, 'symlink'>;
  size: number;
  mtimeMs: number;
  symlink?: true;
  /** A link that leads nowhere. Its `type` is then `other`. */
  broken?: true;
}

export interface WorkspaceList {
  entries: WorkspaceEntry[];
}

/** A folder with more entries than this answers `too_big`, so a huge folder can't swamp Core. */
export const WORKSPACE_LIST_MAX_ENTRIES = 50_000;

/**
 * A condition on a change (`ifMatch` of a write or a delete; review M2, finding 2): the change is made only if the
 * file is still as Sink last saw it, checked by the service right before the change, like HTTP's `If-Match`.
 * `missing`: there is no file. `sha256`: a plain file with exactly this content. `mtimeMs` (and `size`): a plain file
 * last changed then (within 5 ms, as the Code Editor always compared). Anything else, or a file whose state can't be
 * read, is refused with the kind `changed`.
 */
export type WorkspaceIfMatch =
  { missing: true } | { sha256: string } | { mtimeMs: number; size?: number };

/** `PUT /v1/fs/write?path=` answers this. */
export interface WorkspaceWritten {
  size: number;
  mtimeMs: number;
}

/** `POST /v1/fs/rename`. Without `overwrite`, an existing `to` answers `already_exists`. */
export interface WorkspaceRenameRequest {
  from: string;
  to: string;
  overwrite?: boolean;
  within?: string;
}

/** `POST /v1/fs/copy`: a file or a whole folder. Never overwrites. */
export interface WorkspaceCopyRequest {
  from: string;
  to: string;
  within?: string;
}

/** `POST /v1/fs/delete`. A folder with something in it needs `recursive`. */
export interface WorkspaceDeleteRequest {
  path: string;
  recursive?: boolean;
  within?: string;
  ifMatch?: WorkspaceIfMatch;
}

/** `POST /v1/fs/mkdir`. With `recursive`, missing parents are made and an existing folder is fine. */
export interface WorkspaceMkdirRequest {
  path: string;
  recursive?: boolean;
  within?: string;
}

/**
 * `POST /v1/fs/realpath` with `{ paths }`: where each path really leads, links resolved for the part that exists
 * and the rest added back, in the same order. Null when that is outside the workspace folders or can't be read.
 */
export interface WorkspaceRealPaths {
  real: Array<string | null>;
}

/** At most this many paths in one `realpath` request (Core asks in parts). */
export const WORKSPACE_REALPATH_MAX = 1000;

/**
 * `POST /v1/fs/pictures` with `{ paths }`: each picture's size and time, in the same order; null for what is no picture.
 * Any full path may be asked, and `GET /v1/fs/picture?path=` reads one: only what is a picture by its content.
 */
export interface WorkspacePictures {
  pictures: Array<{ size: number; mtimeMs: number } | null>;
}
export const WORKSPACE_PICTURES_MAX = 300;

/** `GET /v1/fs/du?path=`: how much room a folder takes on the disk. */
export interface WorkspaceDiskUsage {
  bytes: number;
}

/** `GET /v1/disk?path=`: the disk that holds this path. */
export interface WorkspaceDiskSpace {
  totalBytes: number;
  freeBytes: number;
  /** What a normal user may still write (free minus the part kept for root). */
  availableBytes: number;
}

/**
 * `GET /v1/processes`: every process in the Workspace, for the Run Panel's memory numbers and the Terminal's
 * "running now" line. `command` is the command line, cut to `WORKSPACE_COMMAND_MAX` characters.
 */
export interface WorkspaceProcesses {
  processes: Array<{ pid: number; ppid: number; rssKb: number; command: string }>;
}

export const WORKSPACE_COMMAND_MAX = 1000;

/** `GET /v1/ports`: which process listens on which TCP ports, for Preview and the Run Panel. */
export interface WorkspacePorts {
  ports: Array<{ pid: number; ports: number[] }>;
}

/**
 * `GET /v1/programs/families`: every program the service keeps track of, with each process of its family still
 * running (the program itself, and everything it started; review M2 recheck and issue 217). `known` is false for a
 * program Core forgot, or a short run, that left something running: Core no longer has it, but it is listed and
 * stopped like the rest.
 */
export interface WorkspaceFamilies {
  families: WorkspaceFamily[];
}

export interface WorkspaceFamily {
  id: string;
  /** The program's first process (its group's number). */
  pid: number;
  label: string;
  command: string;
  cwd: string;
  /**
   * `program`: one Core started to keep running (harness programs, the Terminal, Run and Test). `run`: one run to its
   * end (Git, version checks), which ends by itself within its time limit.
   */
  kind: 'program' | 'run';
  /** Whether the program's first process still runs. */
  running: boolean;
  known: boolean;
  processes: WorkspaceFamilyProcess[];
}

export interface WorkspaceFamilyProcess {
  pid: number;
  ppid: number;
  /** Its command line, cut to `WORKSPACE_COMMAND_MAX` characters. */
  command: string;
  memoryBytes: number;
}

/**
 * `POST /v1/programs/stop-process`: a polite stop, then a forced one after `graceMs`, for one process of a
 * program's family (`pid`), or for the whole family (no `pid`). A process that is not of that family is refused.
 */
export interface WorkspaceStopProcess {
  id: string;
  pid?: number;
  graceMs?: number;
}

/** Biggest JSON body the service reads (rename, delete…). File contents go through `fs/write` as a stream. */
export const WORKSPACE_JSON_MAX_BYTES = 64 * 1024;

// ---- Programs (M1 part 2) -----------------------------------------------------------------------------------------

/**
 * `POST /v1/programs`: start a program and keep it running, as its own process group. The answer is its id; its
 * input and output go over one live connection (`GET /v1/programs/connect?id=`, a WebSocket). Core passes the whole
 * environment: the service adds nothing of its own.
 */
export interface WorkspaceProgramStart {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  /** Core's own name for it (for example the Terminal's id), so Core can find it again after a restart. */
  label?: string;
  /**
   * Core's name for this one start request (`WORKSPACE_START_ID`), so Core can take the start back with
   * `POST /v1/programs/abandon` when it gave up waiting for the answer (review M2, third check).
   */
  startId?: string;
}

/** What a start's name looks like: 16 to 64 letters, digits, `-` or `_`. */
export const WORKSPACE_START_ID = /^[A-Za-z0-9_-]{16,64}$/;

/**
 * `POST /v1/programs/abandon`: Core gave up waiting for the start named `startId`. A program it started is stopped
 * with everything it started and forgotten; a start that hasn't come yet is refused when it does.
 */
export interface WorkspaceProgramAbandon {
  startId: string;
}

export interface WorkspaceProgram {
  id: string;
  pid: number;
  label: string;
  command: string;
  args: string[];
  cwd: string;
  startedAt: number;
  /**
   * A program's life has three ends, each its own moment (review M3, findings 1 and 6): the program itself (its first
   * process) ends, its output closes (what it started may keep that open), and the last of everything it started
   * ends. `running`: the program itself still runs.
   */
  running: boolean;
  /** Set once the program itself ended: its exit code, or the signal that ended it, and when. */
  exitCode: number | null;
  signal: string | null;
  exitedAt: number | null;
  /** When its output closed: all its output was given. */
  closedAt: number | null;
  /** Nothing of it runs any more: neither the program itself nor anything it started. */
  gone: boolean;
  /** How many bytes of output it gave so far (stdout and stderr together): the number the next output starts at. */
  outputEnd: number;
}

/**
 * `POST /v1/programs/runnable` with `{ paths }`: for each full path, whether the service's user can run it (a file,
 * links followed, with run permission), in the same order. Any path in the Workspace may be asked, as any may be
 * started: it is how Core finds a harness program or a shell. It says yes or no, nothing else.
 */
export interface WorkspaceRunnable {
  runnable: boolean[];
}

/** At most this many paths in one `runnable` request (Core asks in parts). */
export const WORKSPACE_RUNNABLE_MAX = 1000;

/** `GET /v1/programs`: every program the service knows, running or recently ended. */
export interface WorkspacePrograms {
  programs: WorkspaceProgram[];
}

/** `POST /v1/programs/signal`: send a signal to the program's whole process group. */
export interface WorkspaceProgramSignal {
  id: string;
  signal: WorkspaceSignal;
}

/** `POST /v1/programs/stop`: a polite stop (SIGTERM), then a forced one (SIGKILL) after `graceMs`, for the whole group. */
export interface WorkspaceProgramStop {
  id: string;
  graceMs?: number;
}

export const WORKSPACE_SIGNALS = [
  'SIGINT',
  'SIGTERM',
  'SIGKILL',
  'SIGHUP',
  'SIGQUIT',
  'SIGUSR1',
  'SIGUSR2',
] as const;
export type WorkspaceSignal = (typeof WORKSPACE_SIGNALS)[number];

/** Biggest message Core may send on a program's live connection (a piece of input, as JSON). */
export const WORKSPACE_PROGRAM_MESSAGE_MAX = 1024 * 1024;
/**
 * Input is sent in pieces of at most this many bytes: written as Base64 in JSON, a piece stays well under
 * `WORKSPACE_PROGRAM_MESSAGE_MAX`, however big the input (such as a Chat image written to a harness in one line).
 */
export const WORKSPACE_STDIN_PIECE_BYTES = 256 * 1024;
/** Output kept per program for reconnects (SINK-ARCHITECTURE.md, section 5.3). */
export const WORKSPACE_REPLAY_BYTES = 4 * 1024 * 1024;
/** An ended program is forgotten this long after it ended, unless Core forgets it sooner. */
export const WORKSPACE_ENDED_KEEP_MS = 10 * 60_000;
/** At most this many programs at once (running or ended and not yet forgotten). */
export const WORKSPACE_MAX_PROGRAMS = 512;

/**
 * Messages on a program's live connection, all JSON text. The service sends `hello` first, then the output from the
 * asked-for position (`?from=`, a byte count), then new output as it comes. The program's three ends come in this
 * order, each once (and again after a reconnect): `exited` when the program itself ended (output may still come,
 * from what it started), `closed` once all its output was sent, `gone` once nothing it started runs any more (at
 * once for most programs; never before `closed`). If output before `from` is no longer kept, `lost` says which bytes
 * are missing, before the rest.
 */
export type WorkspaceProgramServerMessage =
  | { type: 'hello'; protocol: number; build: string; program: WorkspaceProgram }
  | { type: 'output'; stream: 'stdout' | 'stderr'; at: number; data: string /* base64 */ }
  | { type: 'lost'; from: number; to: number }
  | { type: 'exited'; exitCode: number | null; signal: string | null }
  | { type: 'closed' }
  | { type: 'gone' };

/** What Core sends on the live connection: input, and the end of input. */
export type WorkspaceProgramClientMessage =
  { type: 'stdin'; data: string /* base64 */ } | { type: 'stdin_end' };

/** Close codes of the live connection, besides the standard ones. */
export const WORKSPACE_CLOSE_REPLACED = 4000; // Another connection to the same program took over.
export const WORKSPACE_CLOSE_TOO_SLOW = 4001; // Core read too slowly; reconnect from the last position.

/**
 * `POST /v1/run`: run a program to its end and get all its output at once (Git, version checks). Output beyond
 * `maxBytes` (per stream) stops the program; so does `timeoutMs`.
 */
export interface WorkspaceRunRequest {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  /** Input for the program, base64. */
  stdin?: string;
  timeoutMs?: number;
  maxBytes?: number;
}

export interface WorkspaceRunResult {
  exitCode: number | null;
  signal: string | null;
  /** base64 */
  stdout: string;
  /** base64 */
  stderr: string;
  timedOut: boolean;
  tooBig: boolean;
}

export const WORKSPACE_RUN_DEFAULT_TIMEOUT_MS = 60_000;
export const WORKSPACE_RUN_MAX_TIMEOUT_MS = 30 * 60_000;
export const WORKSPACE_RUN_DEFAULT_MAX_BYTES = 16 * 1024 * 1024;
export const WORKSPACE_RUN_MAX_BYTES = 64 * 1024 * 1024;
/** Biggest `/v1/run` request (its input travels inside, as base64). */
export const WORKSPACE_RUN_REQUEST_MAX_BYTES = 48 * 1024 * 1024;

// ---- Zips (M1 part 3) ---------------------------------------------------------------------------------------------

/**
 * `POST /v1/fs/zip`: a zip of folders and files, streamed while it is made. The answer's headers come once the list
 * of files is known and carry its size (`x-sink-zip-total-bytes`, the files before packing) and how many files
 * couldn't be read (`x-sink-zip-skipped`). With `progressId`, `GET /v1/fs/zip-progress?id=` tells how far it is.
 */
export interface WorkspaceZipRequest {
  /** What goes in: a folder is packed with everything in it, under `zipPath`. */
  items: Array<{ path: string; zipPath: string }>;
  /** Links are followed only to files inside this folder (the project); linked folders are left out. */
  within: string;
  /** Folders with these names are left out at any depth (not a chosen item itself). */
  skipNames: string[];
  /** Left out whatever they are: Core's private files. */
  privateFiles?: WorkspacePrivateFiles;
  progressId?: string;
}

/** Core's private-file rules, as data (the Files Panel's sign-in names and folders). */
export interface WorkspacePrivateFiles {
  /** Folders whose names and sub-paths below count. */
  under: string;
  /** Names that are private at any depth below `under`. */
  names: string[];
  /** Pairs of names in a row that are private (such as `.config` then `gh`). */
  subpaths: Array<[string, string]>;
  /** Whole folders that are private wherever they are reached from. */
  paths: string[];
}

export interface WorkspaceZipProgress {
  bytesRead: number;
  totalBytes: number;
  skippedUnreadable: number;
  done: boolean;
  error?: string;
}

/** At most this many chosen items in one zip, in a request of at most `WORKSPACE_ZIP_REQUEST_MAX_BYTES`. */
export const WORKSPACE_ZIP_MAX_ITEMS = 10_000;
export const WORKSPACE_ZIP_REQUEST_MAX_BYTES = 8 * 1024 * 1024;

export const WORKSPACE_ZIP_TOTAL_HEADER = 'x-sink-zip-total-bytes';
export const WORKSPACE_ZIP_SKIPPED_HEADER = 'x-sink-zip-skipped';

// ---- Watching folders (M2) ----------------------------------------------------------------------------------------

/**
 * `GET /v1/fs/watch?path=&recursive=1`, a live connection: the service watches a folder (with what is inside it
 * when `recursive`) and sends the names that changed, gathered for a moment so a burst of changes is one message.
 * A name is relative to the watched folder; an empty name means "something changed, not known what". The
 * connection ends when the folder can't be watched any more (`gone`); Core then watches again or stops.
 */
export type WorkspaceWatchMessage =
  | { type: 'ready'; protocol: number; build: string }
  | { type: 'changes'; names: string[] }
  | { type: 'gone'; message: string };

/** How long the service gathers changes before it sends them. */
export const WORKSPACE_WATCH_GATHER_MS = 100;
/** At most this many names in one message; more become one empty name ("something changed"). */
export const WORKSPACE_WATCH_MAX_NAMES = 1000;
