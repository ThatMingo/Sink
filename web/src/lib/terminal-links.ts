export interface TerminalDetectedLink {
  kind: 'url' | 'file';
  text: string;
  startIndex: number; // 0-based inclusive
  endIndex: number; // 0-based exclusive
  filePath?: string;
  line?: number;
  column?: number;
}

const URL_RE = /https?:\/\/[^\s"'<>)\]}]+/g;
// Matches relative or absolute paths with a slash or extension, optionally with :line or :line:col
const FILE_RE =
  /(?:^|[\s"'([{])((?:\.{0,2}\/)?(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.[A-Za-z0-9]{1,12}(?::(\d+)(?::(\d+))?)?)(?=$|[\s"'),\]}:;])/g;

/**
 * Finds web URLs and file paths in a single visible terminal line (`TERMINAL.md` lines 34–36).
 */
export function findTerminalLineLinks(lineText: string): TerminalDetectedLink[] {
  const results: TerminalDetectedLink[] = [];
  const occupied: Array<[number, number]> = [];

  URL_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = URL_RE.exec(lineText)) !== null) {
    let raw = m[0];
    while (/[.,;:!?]$/.test(raw)) raw = raw.slice(0, -1);
    const start = m.index;
    const end = start + raw.length;
    occupied.push([start, end]);
    results.push({ kind: 'url', text: raw, startIndex: start, endIndex: end });
  }

  FILE_RE.lastIndex = 0;
  while ((m = FILE_RE.exec(lineText)) !== null) {
    const token = m[1];
    if (!token) continue;
    const offsetInMatch = m[0].indexOf(token);
    const start = m.index + offsetInMatch;
    const end = start + token.length;
    if (occupied.some(([a, b]) => start < b && end > a)) continue;
    // Skip version numbers like v6.0.3 or IP addresses like 192.168.1.24
    if (/^v?\d+(?:\.\d+)+$/.test(token)) continue;
    const lineNum = m[2] ? Number.parseInt(m[2], 10) : undefined;
    const colNum = m[3] ? Number.parseInt(m[3], 10) : undefined;
    const cleanPath = token.replace(/:\d+(?::\d+)?$/, '').replace(/^\.\//, '');
    if (!cleanPath || cleanPath.startsWith('..')) continue;
    results.push({
      kind: 'file',
      text: token,
      startIndex: start,
      endIndex: end,
      filePath: cleanPath,
      line: lineNum,
      column: colNum,
    });
  }

  return results.sort((a, b) => a.startIndex - b.startIndex);
}
