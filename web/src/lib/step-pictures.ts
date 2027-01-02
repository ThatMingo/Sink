import { PICTURE_FILE, type Turn } from '@sink/shared';
import { api } from '../state/api';

/** How the server names a picture in a tool's answer (`server/src/embedded-files.ts`), on a line of its own. */
const NOTE = /^\[Picture: [^\]\n]{1,60}\]$/;

/**
 * A step's output, with the lines that stand for a picture taken out, and how many pictures there are. `missing` are
 * those that can't be shown: their line stays.
 */
export function outputAndPictures(
  output: string,
  missing: ReadonlySet<number>,
): { text: string; pictures: number[] } {
  const pictures: number[] = [];
  let n = -1;
  const text = output
    .split('\n')
    .filter((line) => {
      if (!NOTE.test(line)) return true;
      n += 1;
      if (missing.has(n)) return true;
      pictures.push(n);
      return false;
    })
    .join('\n');
  return { text, pictures };
}

/** The address of a picture that came with a step's answer: the first, second… of them. */
export function stepPictureUrl(sessionId: string, stepId: string, index: number): string {
  return `/api/sessions/${encodeURIComponent(sessionId)}/steps/${encodeURIComponent(stepId)}/pictures/${index}`;
}

/** The address of a picture the agent made in a turn. With its time: a file written anew is another picture. */
export function turnPictureUrl(turn: Turn, index: number): string {
  const time = turn.pictures?.[index]?.mtimeMs ?? 0;
  return `/api/sessions/${encodeURIComponent(turn.sessionId)}/turns/${encodeURIComponent(turn.id)}/pictures/${index}?at=${time}`;
}

const nameOf = (file: string) => file.slice(file.lastIndexOf('/') + 1);

interface PictureAt {
  pictures: { url: string; name: string }[];
  at: number;
}

/** All pictures the agent made in a turn. */
export const turnPictures = (turn: Turn): PictureAt['pictures'] =>
  (turn.pictures ?? []).map((p, i) => ({ url: turnPictureUrl(turn, i), name: nameOf(p.path) }));

/**
 * The picture outside the project (most are in /tmp) that a link in the chat leads to, when the agent made it or looked
 * at it there, among the others of its reply; the newest wins. Null for any other link.
 */
export function agentPictureFor(href: string, turns: Turn[]): PictureAt | null {
  let file = href.trim().replace(/^file:\/\//, '');
  try {
    file = decodeURIComponent(file);
  } catch {
    // Keep a literal percent sign.
  }
  if (!file.startsWith('/') || !PICTURE_FILE.test(file)) return null;
  const name = nameOf(file);
  for (const turn of [...turns].reverse()) {
    const made = turn.pictures?.findIndex((p) => p.path === file) ?? -1;
    if (made >= 0) return { pictures: turnPictures(turn), at: made };
    for (const item of [...turn.workItems].reverse()) {
      if (item.type !== 'step' || !item.step.output) continue;
      const { step } = item;
      const input = (step.input ?? {}) as { file_path?: unknown; path?: unknown };
      if (![step.target, input.file_path, input.path].includes(file)) continue;
      if (outputAndPictures(step.output!, new Set()).pictures.length > 0)
        return { pictures: [{ url: stepPictureUrl(step.sessionId, step.id, 0), name }], at: 0 };
    }
  }
  return null;
}

/**
 * A picture in the project, as its file is now, among the others of the reply the agent made it in. Null for a file
 * that isn't a picture.
 */
export function projectPictureFor(
  projectId: string,
  path: string,
  turns: Turn[],
): PictureAt | null {
  if (!PICTURE_FILE.test(path)) return null;
  const now = { url: api.getFsRawUrl(projectId, path), name: nameOf(path) };
  const turn = turns.findLast((t) => t.pictures?.some((p) => p.path === path));
  if (!turn) return { pictures: [now], at: 0 };
  const at = turn.pictures!.findIndex((p) => p.path === path);
  return { pictures: turnPictures(turn).map((p, i) => (i === at ? now : p)), at };
}
