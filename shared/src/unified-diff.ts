import type { DiffLine } from './types.js';

export interface ParsedUnifiedDiff {
  lines: DiffLine[];
  additions: number;
  deletions: number;
}

const FILE_HEADER =
  /^(diff --git |index |--- |\+\+\+ |new file mode |deleted file mode |old mode |new mode |similarity index |rename from |rename to |copy from |copy to )/;

/**
 * Reads a unified diff. Inside a hunk the header's line counts say which lines belong to it, so a
 * changed line that looks like a file header, such as `--- x`, is shown as the change it is
 * (SINK-64).
 */
export function parseUnifiedDiff(unifiedDiff: string): ParsedUnifiedDiff {
  const rawLines = unifiedDiff.split(/\r?\n/);
  // The text after the last newline isn't a line.
  if (rawLines[rawLines.length - 1] === '') rawLines.pop();

  const lines: DiffLine[] = [];
  let additions = 0;
  let deletions = 0;
  // Next line numbers; null while the diff hasn't named any.
  let oldNum: number | null = null;
  let newNum: number | null = null;
  let oldLeft = 0;
  let newLeft = 0;

  const add = (content: string): void => {
    additions += 1;
    newLeft -= 1;
    lines.push({ type: 'add', content, oldLineNumber: null, newLineNumber: newNum });
    if (newNum !== null) newNum += 1;
  };
  const remove = (content: string): void => {
    deletions += 1;
    oldLeft -= 1;
    lines.push({ type: 'remove', content, oldLineNumber: oldNum, newLineNumber: null });
    if (oldNum !== null) oldNum += 1;
  };
  const context = (content: string): void => {
    oldLeft -= 1;
    newLeft -= 1;
    lines.push({ type: 'context', content, oldLineNumber: oldNum, newLineNumber: newNum });
    if (oldNum !== null) oldNum += 1;
    if (newNum !== null) newNum += 1;
  };

  for (const line of rawLines) {
    const insideHunk = oldLeft > 0 || newLeft > 0;
    if (line.startsWith('\\')) {
      // "\ No newline at end of file" belongs to no line.
      lines.push({ type: 'context', content: line, oldLineNumber: null, newLineNumber: null });
      continue;
    }
    if (!insideHunk) {
      const hunk = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/.exec(line);
      if (hunk) {
        oldNum = Number(hunk[1]);
        newNum = Number(hunk[3]);
        oldLeft = hunk[2] === undefined ? 1 : Number(hunk[2]);
        newLeft = hunk[4] === undefined ? 1 : Number(hunk[4]);
        lines.push({ type: 'hunk', content: line, oldLineNumber: null, newLineNumber: null });
        continue;
      }
      if (FILE_HEADER.test(line)) {
        oldNum = null;
        newNum = null;
        continue;
      }
    }
    if (line.startsWith('+')) add(line.slice(1));
    else if (line.startsWith('-')) remove(line.slice(1));
    else if (line.startsWith(' ')) context(line.slice(1));
    else if (line === '' && insideHunk) context('');
    else if (line.length > 0) {
      lines.push({ type: 'context', content: line, oldLineNumber: null, newLineNumber: null });
    }
  }

  return { lines, additions, deletions };
}
