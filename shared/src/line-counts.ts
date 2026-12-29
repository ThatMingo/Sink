/** A file's lines. The text after the last newline is a line only when it isn't empty. */
export function splitFileLines(text: string): string[] {
  if (text.length === 0) return [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/**
 * How many lines were added and removed between two versions of a file. Myers' algorithm, counting
 * only. Two versions that share almost nothing count as a full replacement.
 */
export function countLineChanges(
  before: string,
  after: string,
): { additions: number; deletions: number } {
  const a = splitFileLines(before);
  const b = splitFileLines(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let aEnd = a.length;
  let bEnd = b.length;
  while (aEnd > start && bEnd > start && a[aEnd - 1] === b[bEnd - 1]) {
    aEnd -= 1;
    bEnd -= 1;
  }
  const n = aEnd - start;
  const m = bEnd - start;
  if (n === 0 || m === 0) return { additions: m, deletions: n };

  const maxD = Math.min(n + m, 4000);
  const v = new Int32Array(2 * maxD + 2);
  for (let d = 0; d <= maxD; d += 1) {
    for (let k = -d; k <= d; k += 2) {
      const i = k + maxD;
      let x = k === -d || (k !== d && v[i - 1] < v[i + 1]) ? v[i + 1] : v[i - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[start + x] === b[start + y]) {
        x += 1;
        y += 1;
      }
      v[i] = x;
      if (x >= n && y >= m) {
        // d edits turn n lines into m lines: additions - deletions = m - n.
        return { additions: (d + m - n) / 2, deletions: (d - m + n) / 2 };
      }
    }
  }
  return { additions: m, deletions: n };
}
