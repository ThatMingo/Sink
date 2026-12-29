import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  WORKSPACE_RUN_DEFAULT_MAX_BYTES,
  WORKSPACE_RUN_DEFAULT_TIMEOUT_MS,
  WORKSPACE_RUN_MAX_BYTES,
  WORKSPACE_RUN_MAX_TIMEOUT_MS,
  WORKSPACE_RUN_REQUEST_MAX_BYTES,
  WORKSPACE_RUNNABLE_MAX,
  WORKSPACE_SIGNALS,
  WORKSPACE_START_ID,
  type WorkspaceFamilies,
  type WorkspacePrograms,
  type WorkspaceRunnable,
  type WorkspaceSignal,
} from '@sink/shared';
import {
  WorkspaceError,
  envField,
  fromSystemError,
  optionalNumberField,
  readJson,
  sendJson,
  stringArrayField,
  stringField,
} from './http.js';
import { checkPath, type Roots } from './paths.js';
import type { Program, ProgramRegistry } from './programs/registry.js';

/** Starting, listing, signalling and stopping programs, and running one to its end (SINK-ARCHITECTURE.md, 5.1). */

const MAX_LABEL = 200;

/** The folder a program starts in: inside the workspace folders, and a folder. */
async function checkCwd(roots: Roots, raw: string): Promise<string> {
  const { abs } = checkPath(roots, raw, { follow: true });
  const st = await fsp.stat(abs).catch((err: unknown) => {
    throw fromSystemError(err, raw);
  });
  if (!st.isDirectory()) throw new WorkspaceError('bad_request', `${raw}: not a folder`);
  return abs;
}

function commandOf(body: Record<string, unknown>): string {
  const command = stringField(body, 'command');
  if (command.includes('\0'))
    throw new WorkspaceError('bad_request', '"command" holds a zero byte');
  return command;
}

function argsOf(body: Record<string, unknown>): string[] {
  const args = stringArrayField(body, 'args');
  if (args.some((arg) => arg.includes('\0')))
    throw new WorkspaceError('bad_request', '"args" holds a zero byte');
  return args;
}

export async function startProgram(
  roots: Roots,
  programs: ProgramRegistry,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  // Core gave up waiting (its time limit) and closed the request: nobody will ever know this program's id, so it
  // must not keep running unattended (review M2 recheck). Watched from the first byte until the answer is out.
  let gone = false;
  const waiting = new AbortController();
  let started: Program | null = null;
  const gaveUp = () => {
    const program = started;
    if (!program) return;
    started = null;
    // Forgotten once it ended; what it started stays kept and is stopped (registry.ts).
    programs.giveUp(program);
  };
  res.once('close', () => {
    if (res.writableFinished) return;
    gone = true;
    // A start under way never lets its program run (`ProgramRegistry.start`).
    waiting.abort();
    gaveUp();
  });
  const body = await readJson(req);
  const command = commandOf(body);
  const args = argsOf(body);
  const cwd = await checkCwd(roots, stringField(body, 'cwd'));
  const env = envField(body, 'env');
  const label = body.label === undefined ? undefined : stringField(body, 'label');
  if (label && label.length > MAX_LABEL)
    throw new WorkspaceError('bad_request', `"label" is longer than ${MAX_LABEL} characters`);
  const startId = startIdOf(body);
  // Nobody is waiting any more: nothing starts.
  if (gone) return;
  started = await programs.start(
    {
      command,
      args,
      cwd,
      env,
      label,
      ...(startId === undefined ? {} : { startId }),
    },
    waiting.signal,
  );
  if (gone) {
    gaveUp();
    return;
  }
  sendJson(res, 200, started.info());
}

function startIdOf(body: Record<string, unknown>): string | undefined {
  if (body.startId === undefined) return undefined;
  const startId = stringField(body, 'startId');
  if (!WORKSPACE_START_ID.test(startId))
    throw new WorkspaceError('bad_request', '"startId" must be 16 to 64 letters, digits, - or _');
  return startId;
}

/**
 * `POST /v1/programs/abandon`: Core gave up waiting for a start (review M2, third check). Even a reply that was sent
 * may not have reached Core, so a start is only done once Core has its answer; until then Core can take it back.
 */
export async function abandonStart(
  programs: ProgramRegistry,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const startId = startIdOf(await readJson(req));
  if (startId === undefined) throw new WorkspaceError('bad_request', '"startId" is missing');
  programs.abandon(startId);
  sendJson(res, 200, { ok: true });
}

export function listPrograms(programs: ProgramRegistry, res: ServerResponse): void {
  const answer: WorkspacePrograms = { programs: programs.list().map((p) => p.info()) };
  sendJson(res, 200, answer);
}

export async function signalProgram(
  programs: ProgramRegistry,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const body = await readJson(req);
  const program = programs.get(stringField(body, 'id'));
  const signal = stringField(body, 'signal');
  if (!(WORKSPACE_SIGNALS as readonly string[]).includes(signal))
    throw new WorkspaceError(
      'bad_request',
      `"signal" must be one of ${WORKSPACE_SIGNALS.join(', ')}`,
    );
  program.signalGroup(signal as WorkspaceSignal);
  sendJson(res, 200, program.info());
}

export async function stopProgram(
  programs: ProgramRegistry,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const body = await readJson(req);
  const program = programs.get(stringField(body, 'id'));
  const problem = await program.stop(optionalNumberField(body, 'graceMs', 0, 60_000) ?? 5000);
  if (problem)
    throw new WorkspaceError('failed', `Program ${program.id} could not be stopped: ${problem}`);
  sendJson(res, 200, program.info());
}

export async function forgetProgram(
  programs: ProgramRegistry,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const body = await readJson(req);
  programs.forget(stringField(body, 'id'));
  sendJson(res, 200, { ok: true });
}

export async function runProgram(
  roots: Roots,
  programs: ProgramRegistry,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  // Core cut the request (its own time limit, or the caller gave up): nothing is left running. Watched from the first
  // byte (review M3, finding 11: a request cut while the folder was checked was missed), and remembered by the run.
  const gone = new AbortController();
  res.once('close', () => {
    if (!res.writableFinished) gone.abort();
  });
  const body = await readJson(req, WORKSPACE_RUN_REQUEST_MAX_BYTES);
  const command = commandOf(body);
  const args = argsOf(body);
  const cwd = await checkCwd(roots, stringField(body, 'cwd'));
  const env = envField(body, 'env');
  let stdin: Buffer | undefined;
  if (body.stdin !== undefined) {
    const raw = body.stdin;
    if (typeof raw !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(raw))
      throw new WorkspaceError('bad_request', '"stdin" must be base64');
    stdin = Buffer.from(raw, 'base64');
  }
  const result = await programs.runToEnd({
    signal: gone.signal,
    command,
    args,
    cwd,
    env,
    stdin,
    timeoutMs:
      optionalNumberField(body, 'timeoutMs', 1, WORKSPACE_RUN_MAX_TIMEOUT_MS) ??
      WORKSPACE_RUN_DEFAULT_TIMEOUT_MS,
    maxBytes:
      optionalNumberField(body, 'maxBytes', 1, WORKSPACE_RUN_MAX_BYTES) ??
      WORKSPACE_RUN_DEFAULT_MAX_BYTES,
  });
  sendJson(res, 200, result);
}

/** Whether this user can run the file: a file (links followed) with run permission. */
async function canRun(file: string): Promise<boolean> {
  try {
    if (!(await fsp.stat(file)).isFile()) return false;
    await fsp.access(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export async function runnablePaths(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // A full path is at most 4096 bytes, written as JSON text.
  const body = await readJson(req, WORKSPACE_RUNNABLE_MAX * 4200);
  const paths = stringArrayField(body, 'paths');
  if (paths.length > WORKSPACE_RUNNABLE_MAX)
    throw new WorkspaceError('too_big', `At most ${WORKSPACE_RUNNABLE_MAX} paths at once`);
  for (const p of paths) {
    if (!path.isAbsolute(p) || p.includes('\0'))
      throw new WorkspaceError('bad_request', `Not a full path: ${p.slice(0, 200)}`);
  }
  const answer: WorkspaceRunnable = { runnable: await Promise.all(paths.map(canRun)) };
  sendJson(res, 200, answer);
}

/** `GET /v1/programs/families`: each program kept track of, with every process of its family (issue 217). */
export async function listFamilies(programs: ProgramRegistry, res: ServerResponse): Promise<void> {
  const answer: WorkspaceFamilies = { families: await programs.families() };
  sendJson(res, 200, answer);
}

/** `POST /v1/programs/stop-process`: one process of a program's family, or the whole family. */
export async function stopFamilyProcess(
  programs: ProgramRegistry,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const body = await readJson(req);
  const id = stringField(body, 'id');
  const pid = optionalNumberField(body, 'pid', 2, 2 ** 31 - 1);
  await programs.stopProcess(id, pid, optionalNumberField(body, 'graceMs', 0, 60_000) ?? 1500);
  sendJson(res, 200, { ok: true });
}
