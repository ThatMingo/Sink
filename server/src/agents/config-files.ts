import crypto from 'node:crypto';
import path from 'node:path';
import type { WorkspaceIfMatch } from '@sink/shared';
import { WorkspaceCallError } from '../workspace/errors.js';
import { workspaceHost } from '../workspace/host.js';

/**
 * Sink reads harness settings files, and changes exactly one file of the owner's: Pi's permissions file, for the
 * Ask/Deny switch (DECISIONS.md), through {@link updateHarnessConfigFile}, which saves only over the exact text it read.
 * Every file Sink generates for a harness is ADDED to Sink's own place there (sink-place.ts `addSinkFile`): Sink never
 * writes over or deletes anything else in a harness folder (GPT's third M3 re-check). Those folders are on the agents' side: an agent may have put a link there that leads somewhere else,
 * for example into Sink's own data folder. So every read and write goes through the workspace service with `within`
 * the harness settings folder: the service resolves links on the way and refuses a path that really ends up outside
 * it.
 *
 * The files hold no keys (only the name of the variable that carries one). They are readable and writable by the
 * agents' group, so the harness can read them and any agent can set the harness up.
 */
export const HARNESS_CONFIG_FILE_MODE = 0o660;

const sha256 = (text: string) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

/** Harness settings files are small; a bigger one is not Sink's. */
const CONFIG_FILE_MAX_BYTES = 4 * 1024 * 1024;

export interface HarnessConfigPlace {
  /** The harness settings folder the file must stay inside (links resolved). */
  within: string;
}

function refusedOutside(file: string, err: unknown): Error {
  if (err instanceof WorkspaceCallError && err.kind === 'not_allowed') {
    return new Error(`Refusing to write ${file}: it leads outside the harness settings folder.`);
  }
  return err instanceof Error ? err : new Error(String(err));
}

/** The file's text, or null when it isn't there. Other failures (too big, a link out, unreachable) are thrown. */
export async function readHarnessConfigFile(
  file: string,
  place: HarnessConfigPlace,
): Promise<string | null> {
  const { client } = await workspaceHost();
  try {
    const { data } = await client.readBytes(file, CONFIG_FILE_MAX_BYTES, {
      within: place.within,
    });
    return data.toString('utf8');
  } catch (err) {
    if (err instanceof WorkspaceCallError && err.kind === 'not_found') return null;
    throw err;
  }
}

/**
 * A harness settings file that Sink shares with the user (Pi's permissions file) and can't take as it is: it can't be read right now, or it has a mistake in it. Sink leaves such a file exactly as it is and says why: it
 * is never taken for an empty file and written over (review M3, finding 4).
 */
export class HarnessConfigFileProblem extends Error {
  constructor(
    readonly file: string,
    message: string,
  ) {
    super(message);
    this.name = 'HarnessConfigFileProblem';
  }
}

/** How often a change is tried again when the file changed between Sink's read and its save. */
const UPDATE_TRIES = 5;

/** The changes waiting for each file in this Sink, so they run one after the other. */
const updating = new Map<string, Promise<unknown>>();

/**
 * Changes a harness settings file that the user may edit too, the one safe way (review M3, finding 4):
 * - no file: `change` gets null and starts from nothing;
 * - a file that can't be read now, or that `change` can't take (it throws `HarnessConfigFileProblem`): left exactly as
 *   it is, and the problem thrown;
 * - saved only if the file is still the one read, checked by the workspace service right before it saves (a harness
 *   or the user may have changed it in between): else read again and changed again;
 * - in this Sink one change at a time per file, whoever asks (a settings change, a harness that starts).
 * Nothing is written when the text stays the same, or when `change` gives back null (a harness may watch the file).
 * `beforeSave` runs right before each save, with the text about to be replaced (to keep a copy of it).
 */
export function updateHarnessConfigFile(
  file: string,
  place: HarnessConfigPlace,
  change: (current: string | null) => string | null,
  mode = HARNESS_CONFIG_FILE_MODE,
  beforeSave?: (current: string | null) => Promise<void>,
): Promise<void> {
  const key = path.resolve(file);
  const before = updating.get(key) ?? Promise.resolve();
  const run = before
    .catch(() => undefined)
    .then(() => updateNow(file, place, change, mode, beforeSave));
  updating.set(key, run);
  void run
    .catch(() => undefined)
    .then(() => {
      if (updating.get(key) === run) updating.delete(key);
    });
  return run;
}

async function updateNow(
  file: string,
  place: HarnessConfigPlace,
  change: (current: string | null) => string | null,
  mode: number,
  beforeSave?: (current: string | null) => Promise<void>,
): Promise<void> {
  for (let tries = 1; ; tries++) {
    let current: string | null;
    try {
      current = await readHarnessConfigFile(file, place);
    } catch (err) {
      throw new HarnessConfigFileProblem(
        file,
        `${file} can't be read now (${err instanceof Error ? err.message : String(err)}). Sink leaves it as it is.`,
      );
    }
    const next = change(current);
    if (next === null || next === current) return;
    await beforeSave?.(current);
    const ifMatch: WorkspaceIfMatch =
      current === null ? { missing: true } : { sha256: sha256(current) };
    try {
      const { client } = await workspaceHost();
      await ensureHarnessSettingsFolder(place);
      await client.write(file, next, { within: place.within, mkdirs: true, mode, ifMatch });
      return;
    } catch (err) {
      if (err instanceof WorkspaceCallError && err.kind === 'changed' && tries < UPDATE_TRIES)
        continue;
      if (err instanceof WorkspaceCallError && err.kind === 'changed')
        throw new HarnessConfigFileProblem(
          file,
          `${file} kept changing while Sink saved it. Sink leaves it as it is; it tries again with the next change.`,
        );
      throw refusedOutside(file, err);
    }
  }
}

/**
 * `updateHarnessConfigFile` for a JSON settings file whose top level is an object: `change` gets a copy of it (an empty
 * one when there is no file) and gives back the object to save. A file with a mistake in it is left as it is, and the
 * problem names it, in `what` ("Pi's models file") words, with what to do.
 */
export function updateHarnessJsonFile(
  file: string,
  place: HarnessConfigPlace,
  what: string,
  change: (doc: Record<string, unknown>) => Record<string, unknown>,
  mode = HARNESS_CONFIG_FILE_MODE,
): Promise<void> {
  return updateHarnessConfigFile(
    file,
    place,
    (current) => {
      let doc: Record<string, unknown> = {};
      if (current !== null) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(current) as unknown;
        } catch (err) {
          throw new HarnessConfigFileProblem(
            file,
            `${what} (${file}) has a mistake in it: ${err instanceof Error ? err.message : String(err)}. Sink leaves it as it is: fix the mistake or delete the file.`,
          );
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
          throw new HarnessConfigFileProblem(
            file,
            `${what} (${file}) is not a JSON object. Sink leaves it as it is: fix it or delete the file.`,
          );
        doc = { ...(parsed as Record<string, unknown>) };
      }
      const next = `${JSON.stringify(change(doc), null, 2)}\n`;
      // The same settings, written another way (spaces, order): left as the user wrote them.
      return current !== null && sameJson(current, next) ? current : next;
    },
    mode,
  );
}

function sameJson(a: string, b: string): boolean {
  try {
    return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b));
  } catch {
    return false;
  }
}

/** Makes the harness settings folder when it isn't there yet (a fresh Sink), so calls can stay inside it. */
export async function ensureHarnessSettingsFolder(place: HarnessConfigPlace): Promise<void> {
  const { client } = await workspaceHost();
  await client.mkdir({ path: place.within, recursive: true });
}

/** The harness settings folder a harness folder (Pi's, Codex's, dsh's) sits in (agents/paths.ts). */
export function settingsFolderOf(harnessFolder: string): HarnessConfigPlace {
  return { within: path.dirname(path.resolve(harnessFolder)) };
}
