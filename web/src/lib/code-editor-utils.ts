import type { FileDiff } from '@sink/shared';

export interface MergeConflictBlock {
  index: number;
  startLine: number; // 1-based line of <<<<<<<
  sepLine: number; // 1-based line of =======
  endLine: number; // 1-based line of >>>>>>>
  mineLabel: string;
  theirsLabel: string;
  mineText: string;
  theirsText: string;
}

/**
 * Parses standard Git conflict markers (`<<<<<<<`, `=======`, `>>>>>>>`) from LF text.
 */
export function parseMergeConflicts(content: string): MergeConflictBlock[] {
  const lines = content.split('\n');
  const blocks: MergeConflictBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].startsWith('<<<<<<<')) {
      const start = i;
      const mineLabel = lines[i].slice(7).trim();
      let sep = -1;
      let end = -1;
      for (let j = i + 1; j < lines.length; j += 1) {
        if (sep === -1 && lines[j].startsWith('=======')) {
          sep = j;
        } else if (sep !== -1 && lines[j].startsWith('>>>>>>>')) {
          end = j;
          break;
        }
      }
      if (sep !== -1 && end !== -1) {
        blocks.push({
          index: blocks.length,
          startLine: start + 1,
          sepLine: sep + 1,
          endLine: end + 1,
          mineLabel,
          theirsLabel: lines[end].slice(7).trim(),
          mineText: lines.slice(start + 1, sep).join('\n'),
          theirsText: lines.slice(sep + 1, end).join('\n'),
        });
        i = end + 1;
        continue;
      }
    }
    i += 1;
  }
  return blocks;
}

/**
 * Resolves the conflict block at `conflictIndex` with `'mine'`, `'theirs'`, or `'both'`.
 */
export function resolveMergeConflict(
  content: string,
  conflictIndex: number,
  choice: 'mine' | 'theirs' | 'both',
): string {
  const blocks = parseMergeConflicts(content);
  const block = blocks[conflictIndex];
  if (!block) return content;

  const lines = content.split('\n');
  const mineLines = lines.slice(block.startLine, block.sepLine - 1);
  const theirsLines = lines.slice(block.sepLine, block.endLine - 1);
  const replacement =
    choice === 'mine'
      ? mineLines
      : choice === 'theirs'
        ? theirsLines
        : [...mineLines, ...theirsLines];

  const next = [
    ...lines.slice(0, block.startLine - 1),
    ...replacement,
    ...lines.slice(block.endLine),
  ];
  return next.join('\n');
}

export interface ParsedLocalFileLink {
  path: string;
  line?: number;
  column?: number;
}

/**
 * Parses a local file href from Markdown (e.g. `src/Nav.tsx`, `./src/Nav.tsx:42`,
 * `src/Nav.tsx#L42`, `file:///abs/path/src/Nav.tsx:10:2`) into a project-relative path + line.
 */
export function parseLocalFileHref(
  href: string,
  projectRoot?: string | null,
): ParsedLocalFileLink | null {
  let raw = href.trim();
  if (!raw) return null;
  if (/^(https?:\/\/|mailto:|tel:|data:|javascript:)/i.test(raw)) return null;

  let line: number | undefined;
  let column: number | undefined;

  // Strip #L12 or #L12-L20 or #L12C4
  const hashMatch = /#L(\d+)(?:C(\d+))?(?:-L?\d+)?$/i.exec(raw);
  if (hashMatch) {
    line = Number.parseInt(hashMatch[1], 10);
    if (hashMatch[2]) column = Number.parseInt(hashMatch[2], 10);
    raw = raw.slice(0, hashMatch.index);
  } else if (raw.includes('#')) {
    raw = raw.slice(0, raw.indexOf('#'));
  }

  // Strip :line, :line:col or :line-line suffix
  const colonMatch = /:(\d+)(?::(\d+)|-\d+)?$/.exec(raw);
  if (colonMatch) {
    if (line === undefined) line = Number.parseInt(colonMatch[1], 10);
    if (column === undefined && colonMatch[2]) column = Number.parseInt(colonMatch[2], 10);
    raw = raw.slice(0, colonMatch.index);
  }

  if (raw.startsWith('file://')) {
    try {
      raw = decodeURIComponent(new URL(raw).pathname);
    } catch {
      raw = raw.slice('file://'.length);
    }
  }

  // Convert absolute path under projectRoot to relative POSIX path
  if (raw.startsWith('/')) {
    if (!projectRoot) return null;
    const normRoot = projectRoot.replace(/\/+$/, '');
    if (raw === normRoot || !raw.startsWith(`${normRoot}/`)) return null;
    raw = raw.slice(normRoot.length + 1);
  }

  raw = raw.replace(/^\.\//, '').replace(/^\/+|\/+$/g, '');
  if (!raw || raw.includes('..') || raw.includes('\0')) return null;

  return {
    path: raw,
    ...(line !== undefined && Number.isFinite(line) && line > 0 ? { line } : {}),
    ...(column !== undefined && Number.isFinite(column) && column > 0 ? { column } : {}),
  };
}

/** The project file that a clicked link opens: as `parseLocalFileHref`, with `%20` and the like read as in any link. */
export function linkedProjectFile(
  href: string,
  projectRoot?: string | null,
): ParsedLocalFileLink | null {
  const parsed = parseLocalFileHref(href, projectRoot);
  if (href.trim().startsWith('file://')) return parsed;
  try {
    if (!parsed) return parseLocalFileHref(decodeURIComponent(href), projectRoot);
    const path = decodeURIComponent(parsed.path);
    if (/^[\\/]/.test(path) || path.includes('\0') || path.split(/[\\/]/).includes('..'))
      return null;
    return { ...parsed, path };
  } catch {
    // Keep a literal percent sign.
    return parsed;
  }
}

/** A link to a file of the project that `linkedProjectFile` reads back, whatever characters its name has. */
export function projectFileHref({ path, line, column }: ParsedLocalFileLink): string {
  const place = line === undefined ? '' : `:${line}${column === undefined ? '' : `:${column}`}`;
  return path.split('/').map(encodeURIComponent).join('/') + place;
}

/**
 * Files eligible for "Open in Preview" (`CODE-EDITOR.md` line 21: Markdown, HTML, CSV).
 */
export function isPreviewableCodeFile(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  return (
    lower.endsWith('.md') ||
    lower.endsWith('.markdown') ||
    lower.endsWith('.html') ||
    lower.endsWith('.htm') ||
    lower.endsWith('.csv')
  );
}

const LANGUAGE_BY_EXT: Record<string, string> = {
  ts: 'TypeScript',
  tsx: 'TypeScript JSX',
  mts: 'TypeScript',
  cts: 'TypeScript',
  js: 'JavaScript',
  jsx: 'JavaScript JSX',
  mjs: 'JavaScript',
  cjs: 'JavaScript',
  json: 'JSON',
  css: 'CSS',
  scss: 'SCSS',
  less: 'Less',
  html: 'HTML',
  htm: 'HTML',
  xml: 'XML',
  svg: 'SVG',
  md: 'Markdown',
  markdown: 'Markdown',
  py: 'Python',
  rs: 'Rust',
  go: 'Go',
  java: 'Java',
  c: 'C',
  h: 'C/C++',
  cpp: 'C++',
  cc: 'C++',
  hpp: 'C++',
  sh: 'Shell',
  bash: 'Shell',
  zsh: 'Shell',
  yml: 'YAML',
  yaml: 'YAML',
  toml: 'TOML',
  sql: 'SQL',
  dockerfile: 'Dockerfile',
  csv: 'CSV',
  txt: 'Plain text',
};

export function detectLanguageLabel(filePath: string): string {
  const base = filePath.split('/').pop()?.toLowerCase() ?? '';
  if (base === 'dockerfile') return 'Dockerfile';
  if (base === 'makefile') return 'Makefile';
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return 'Plain text';
  const ext = base.slice(dot + 1);
  return LANGUAGE_BY_EXT[ext] ?? ext.toUpperCase();
}

export function formatAskAgentSnippet(
  filePath: string,
  startLine: number,
  endLine: number,
  selectedText: string,
): string {
  const range =
    startLine === endLine ? `${filePath}:${startLine}` : `${filePath}:${startLine}-${endLine}`;
  const ext = filePath.includes('.') ? filePath.slice(filePath.lastIndexOf('.') + 1) : '';
  return `${range}\n\`\`\`${ext}\n${selectedText}\n\`\`\`\n`;
}

/**
 * Extracts 1-based added line numbers and removed-line blocks anchored to new-file lines
 * from a parsed FileDiff so CodeMirror can color changes inline (`CODE-EDITOR.md` line 57).
 */
export function extractDiffLineHighlights(diff: FileDiff | null | undefined): {
  addedLines: Set<number>;
  removedBeforeLine: Map<number, string[]>;
} {
  const addedLines = new Set<number>();
  const removedBeforeLine = new Map<number, string[]>();
  if (!diff?.lines) return { addedLines, removedBeforeLine };

  let currentNewLine = 1;
  for (const l of diff.lines) {
    if (l.type === 'hunk') {
      if (typeof l.newLineNumber === 'number' && l.newLineNumber > 0) {
        currentNewLine = l.newLineNumber;
      }
      continue;
    }
    if (l.type === 'add') {
      const ln = l.newLineNumber ?? currentNewLine;
      addedLines.add(ln);
      currentNewLine = ln + 1;
    } else if (l.type === 'remove') {
      const anchor = Math.max(1, currentNewLine);
      const list = removedBeforeLine.get(anchor) ?? [];
      list.push(l.content);
      removedBeforeLine.set(anchor, list);
    } else {
      const ln = l.newLineNumber ?? currentNewLine;
      currentNewLine = ln + 1;
    }
  }

  return { addedLines, removedBeforeLine };
}
