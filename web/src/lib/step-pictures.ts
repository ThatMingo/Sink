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
