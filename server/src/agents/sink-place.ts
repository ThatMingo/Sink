// Sink's own place in a harness's settings folder, and the only way Sink puts a file there (GPT's second and third
// M3 re-checks, the owner's rules of 2026-12-20).
//
// The rules:
// - Sink owns only what it can prove it made, never what merely looks like Sink's. A harness's settings folder (Pi's,
//   Codex's, dsh's) is shared with the owner, their editors and the agents, and any of them can change it at any time.
// - In such a folder Sink only ever ADDS a file under a name that is free: it never writes over a file and never
//   deletes one. A check that a file is still Sink's and the change after it are two steps, and someone else's edit can
//   land between them; adding under a free name can't lose anything. So old files stay: a new one comes only with
//   new content, never at a mere start of a program. Codex's model list can be 12 MB (hundreds of models, each with
//   Codex's own instructions), so a second copy of the same content must never be made. A tidy-up the owner presses
//   and confirms is parked.
// - Sink adds files only in a folder it made itself (a fresh random name, made with a create that fails if anything
//   is there) and checks that it still is that folder each time, before adding: a real folder (not a link) holding
//   Sink's note with the secret word kept in Sink's own data folder. A folder put in its place, a link, or a folder
//   whose note is gone or changed is someone else's: Sink leaves it alone and makes a fresh place.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isWorkspaceAway, WorkspaceCallError } from '../workspace/errors.js';
import { workspaceHost } from '../workspace/host.js';
import { writeFileAtomic } from '../fs-utils.js';

/** Sink's record of the places it made, in its own data folder (never in a harness folder). */
const RECORD_FILE = 'harness-places.json';
const PLACE_NAME = /^sink-[0-9a-f]{16}$/;
const WORD = /^[0-9a-f]{32}$/;
const NOTE_FILE = 'MADE-BY-SINK.txt';
const noteText = (word: string) =>
  'Sink made this folder and adds the files it generates for this harness here.\n' +
  'Sink never changes or removes a file here; old ones can be deleted when no program of this harness runs.\n' +
  `Sink's mark: ${word}\n`;

/** The file mode of what Sink adds: the harness (agents' group) reads it. */
export const SINK_FILE_MODE = 0o660;
/** How many names one content can have: its first, and the next ones when someone changed the file at the one before. */
const NAMES_PER_CONTENT = 5;

interface Place {
  name: string;
  word: string;
}

/** One make-or-check at a time per harness folder (two at once would make two places). */
const busy = new Map<string, Promise<unknown>>();

function recordPath(dataDir: string): string {
  return path.join(dataDir, RECORD_FILE);
}

function readRecord(dataDir: string): Record<string, Place> {
  try {
    const doc = JSON.parse(fs.readFileSync(recordPath(dataDir), 'utf8')) as unknown;
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return {};
    const out: Record<string, Place> = {};
    for (const [folder, value] of Object.entries(doc as Record<string, unknown>)) {
      const place = value as Partial<Place> | null;
      // An entry of the older form (a name alone) can't be checked: a fresh place is made, the old one left alone.
      if (
        place &&
        typeof place === 'object' &&
        typeof place.name === 'string' &&
        typeof place.word === 'string'
      )
        if (PLACE_NAME.test(place.name) && WORD.test(place.word))
          out[folder] = { name: place.name, word: place.word };
    }
    return out;
  } catch {
    // No record yet, or one that can't be read: a new place is made (an old one is left as it is, never removed).
    return {};
  }
}

function remember(dataDir: string, folder: string, place: Place): void {
  const record = readRecord(dataDir);
  record[folder] = place;
  writeFileAtomic(recordPath(dataDir), `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
}

function refusedOutside(folder: string, err: unknown): unknown {
  if (err instanceof WorkspaceCallError && err.kind === 'not_allowed')
    return new Error(`Refusing to use ${folder}: it leads outside the harness settings folder.`);
  return err;
}

/** Whether `full` is still the folder Sink made: a real folder (not a link) with Sink's note and its secret word. */
async function stillSinks(full: string, word: string, within: string): Promise<boolean> {
  const { client } = await workspaceHost();
  const st = await client.stat(full, { within }).catch(() => null);
  if (st?.type !== 'directory') return false;
  const note = path.join(full, NOTE_FILE);
  const noteSt = await client.stat(note, { within }).catch(() => null);
  if (noteSt?.type !== 'file') return false;
  const read = await client.readBytes(note, 4096, { within }).catch(() => null);
  return read?.data.toString('utf8') === noteText(word);
}

async function makePlace(dataDir: string, folder: string, within: string): Promise<string> {
  const { client } = await workspaceHost();
  await client.mkdir({ path: within, recursive: true });
  await client.mkdir({ path: folder, recursive: true, within });
  for (let tries = 1; ; tries++) {
    const place: Place = {
      name: `sink-${crypto.randomBytes(8).toString('hex')}`,
      word: crypto.randomBytes(16).toString('hex'),
    };
    const full = path.join(folder, place.name);
    try {
      // Not recursive: fails when anything is already there, so Sink never takes over what it didn't make.
      await client.mkdir({ path: full, within });
    } catch (err) {
      if (err instanceof WorkspaceCallError && err.kind === 'already_exists' && tries < 5) continue;
      throw err;
    }
    await client.write(path.join(full, NOTE_FILE), noteText(place.word), {
      within,
      exclusive: true,
      mode: 0o440,
    });
    remember(dataDir, folder, place);
    return full;
  }
}

/**
 * Sink's own folder in `harnessFolder`, checked now (made when there is none, or when the one Sink made is no longer
 * its own). `dataDir` is Sink's data folder, where the name and the secret word are kept. Throws when it can't be made
 * now (the Workspace is unreachable, or a link leads out of the settings folder).
 */
export function sinkPlace(dataDir: string, harnessFolder: string): Promise<string> {
  const folder = path.resolve(harnessFolder);
  const data = path.resolve(dataDir);
  // The harness settings folder this harness folder sits in (as config-files.ts's settingsFolderOf).
  const within = path.dirname(folder);
  const key = `${data}\0${folder}`;
  const run = (busy.get(key) ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () => {
      try {
        const recorded = readRecord(data)[folder];
        if (recorded) {
          const full = path.join(folder, recorded.name);
          if (await stillSinks(full, recorded.word, within)) return full;
        }
        return await makePlace(data, folder, within);
      } catch (err) {
        throw refusedOutside(folder, err);
      }
    });
  busy.set(key, run);
  void run
    .finally(() => {
      if (busy.get(key) === run) busy.delete(key);
    })
    .catch(() => undefined);
  return run;
}

const sha256 = (text: string) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

/**
 * Adds a file with `content` to Sink's own place in `harnessFolder` and returns its path. Sink never writes over or
 * deletes anything there: the file is named after its content and made with a create that fails when the name is
 * taken. A file already at that name is used only when it holds exactly `content`, whatever its size (programs
 * starting with the same settings share it). Anything else there is left alone and the content goes to its next name,
 * which follows from the content too, so the next start finds that file again instead of adding one more.
 * `stem` and `ext` make the name (`model-catalog`, `.json` → `model-catalog-<16 hex>.json`).
 */
export async function addSinkFile(
  dataDir: string,
  harnessFolder: string,
  stem: string,
  ext: string,
  content: string,
): Promise<string> {
  const folder = await sinkPlace(dataDir, harnessFolder);
  const within = path.dirname(path.resolve(harnessFolder));
  const { client } = await workspaceHost();
  const bytes = Buffer.from(content, 'utf8');
  for (let nth = 0; nth < NAMES_PER_CONTENT; nth++) {
    const id = sha256(nth === 0 ? content : `${nth}\0${content}`).slice(0, 16);
    const file = path.join(folder, `${stem}-${id}${ext}`);
    // Looked at first, so a list that is there already isn't sent again.
    if (await holdsExactly(file, bytes, within)) return file;
    try {
      await client.write(file, bytes, { within, exclusive: true, mode: SINK_FILE_MODE });
      return file;
    } catch (err) {
      if (!(err instanceof WorkspaceCallError && err.kind === 'already_exists'))
        throw refusedOutside(folder, err);
    }
    // Taken: by another start with the same content a moment ago, or by something else.
    if (await holdsExactly(file, bytes, within)) return file;
  }
  throw new Error(`Could not add a file of Sink's in ${folder}: every name tried was taken.`);
}

/**
 * Whether `file` is a plain file holding exactly `bytes`. When the Workspace doesn't answer, that is no "no": it
 * throws, so a slow moment never makes another copy.
 */
async function holdsExactly(file: string, bytes: Buffer, within: string): Promise<boolean> {
  const { client } = await workspaceHost();
  const unknown = (err: unknown) => {
    if (isWorkspaceAway(err)) throw err;
    return null;
  };
  const st = await client.stat(file, { within }).catch(unknown);
  if (st?.type !== 'file' || st.size !== bytes.length) return false;
  const read = await client.readBytes(file, bytes.length, { within }).catch(unknown);
  return read?.data.equals(bytes) ?? false;
}
