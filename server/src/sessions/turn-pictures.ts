// The pictures an agent made in a turn (CHAT.md, "Pictures from agents"): found once, when the turn ends, and remembered
// by their place. Sink keeps no copies. Most screenshots lie in /tmp, so a picture may be outside the project: the
// browser gets one only by its number in this list, and only while the file is the one the turn left.
import path from 'node:path';
import { buffer } from 'node:stream/consumers';
import {
  PICTURE_FILE,
  PICTURE_MAX_BYTES,
  pictureType,
  type StepItem,
  type Turn,
  type TurnPicture,
  WORKSPACE_PICTURES_MAX,
} from '@sink/shared';
import type { SessionManager } from '../session-manager.js';
import { StoreError } from '../store-error.js';
import { workspaceHost } from '../workspace/host.js';

const KEEP = 24;
/** As much of one text as is looked through: a listing can be megabytes long. */
const LOOK_CHARS = 200_000;
const EXT = '\\.(?:png|jpe?g|gif|webp|avif|svg)';
/** In quotes, backticks or a Markdown link a name may hold spaces; elsewhere it ends at one. */
const NAMES = new RegExp(
  `["'\`(<]([^"'\`()<>\\n]{1,400}${EXT})["'\`)>]|([^\\s"'\`()<>|,;:=\\[\\]{}]{1,400}${EXT})(?![\\w/-])`,
  'gi',
);
const SHOWN = /!\[[^\]\n]*\]\(<?([^()<>\n]{1,400}?)>?\)/g;

/** Full paths of what a text names as pictures, in order. */
export function picturesNamed(text: string, folder: string, pattern: RegExp = NAMES): string[] {
  const found: string[] = [];
  for (const match of text.slice(0, LOOK_CHARS).matchAll(pattern)) {
    const name = (match[1] ?? match[2]).trim().replace(/^(?:file:)?\/\/(?=\/)/, '');
    // An address on the web, a pattern or a variable is no file. In quotes there may be a whole command.
    if (/:\/\/|^\/\/|[*?$~\0]/.test(name) || !PICTURE_FILE.test(name)) continue;
    const last =
      name.startsWith('/') || !/\s\//.test(name) ? name : name.replace(/^.*\s(?=\/)/, '');
    found.push(path.resolve(folder, last));
    const tail = last.split(/\s/).pop()!;
    if (tail !== last) found.push(path.resolve(folder, tail));
  }
  return found;
}

function* textsIn(value: unknown, depth = 0): Generator<string> {
  if (typeof value === 'string') yield value;
  else if (value && typeof value === 'object' && depth < 4)
    for (const part of Object.values(value)) yield* textsIn(part, depth + 1);
}

function namedInStep(step: StepItem, folder: string): string[] {
  const from = step.cwd ?? folder;
  return [
    ...(step.target && PICTURE_FILE.test(step.target) ? [path.resolve(from, step.target)] : []),
    ...[...textsIn(step.input), step.output ?? ''].flatMap((text) => picturesNamed(text, from)),
  ];
}

/**
 * What the reply names comes first, then the newest. A picture counts when its file changed during the turn, so one the
 * agent only looked at doesn't, unless the reply shows it (`![…](…)`).
 */
export async function findMadePictures(
  turn: Turn,
  projectPath: string,
): Promise<TurnPicture[] | undefined> {
  const replies = [turn.answerText, turn.preWorkText];
  const steps: string[] = [];
  for (const item of turn.workItems) {
    if (item.type === 'step') steps.push(...namedInStep(item.step, projectPath));
    else if (item.type === 'prose' || item.type === 'subagent_prose') replies.push(item.text);
  }
  const shown = new Set(replies.flatMap((text) => picturesNamed(text, projectPath, SHOWN)));
  const named = new Set([...shown, ...replies.flatMap((text) => picturesNamed(text, projectPath))]);
  const changed = (turn.filesChanged ?? [])
    .filter((f) => f.status !== 'deleted' && PICTURE_FILE.test(f.path))
    .map((f) => path.resolve(projectPath, f.path));
  // The newest steps first: a long turn can name more than are asked about.
  const all = [...new Set([...named, ...changed, ...steps.reverse()])].slice(
    0,
    WORKSPACE_PICTURES_MAX,
  );
  if (all.length === 0) return undefined;
  const { client } = await workspaceHost();
  const files = await client.pictures(all, { timeoutMs: 10_000 });
  const since = Date.parse(turn.startedAt);
  const made = all.flatMap((file, i) => {
    const found = files[i];
    if (!found || (found.mtimeMs < since && !shown.has(file))) return [];
    const inside = path.relative(projectPath, file);
    const name = inside.startsWith('..') ? file : inside;
    return [{ path: name, mtimeMs: found.mtimeMs, named: named.has(file) }];
  });
  const rest = made.filter((p) => !p.named).sort((a, b) => b.mtimeMs - a.mtimeMs);
  const pictures = [...made.filter((p) => p.named), ...rest]
    .slice(0, KEEP)
    .map(({ path, mtimeMs }) => ({ path, mtimeMs }));
  return pictures.length > 0 ? pictures : undefined;
}

/** One of them, as long as its file is still the one the turn left. An SVG comes without a type (`null`). */
export async function getTurnPicture(
  sm: SessionManager,
  sessionId: string,
  turnId: string,
  index: number,
): Promise<{ mimeType: string | null; data: Buffer }> {
  const session = sm.store.getSession(sessionId);
  const project = session && sm.store.getProject(session.projectId);
  const turn = sm.store.getSessionTurns(sessionId).find((t) => t.id === turnId);
  const picture = turn?.pictures?.[index];
  const gone = () => new StoreError('This picture was changed or deleted since', 404);
  if (!project || !picture) throw gone();
  const { client } = await workspaceHost();
  const file = path.resolve(project.path, picture.path);
  const [now] = await client.pictures([file]);
  if (now?.mtimeMs !== picture.mtimeMs) throw gone();
  const { body } = await client.read(file, { picture: true, maxBytes: PICTURE_MAX_BYTES });
  const data = await buffer(body);
  return { mimeType: pictureType(data), data };
}
