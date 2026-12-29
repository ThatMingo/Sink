import type { FileTreeEntry } from '@sink/shared';

export interface FlatTreeRow {
  path: string;
  name: string;
  depth: number;
  isDirectory: boolean;
  isHidden: boolean;
  isIgnored: boolean;
  isOpen: boolean;
}

export const FILE_ROW_HEIGHT = 29;
export const FILE_ROW_GAP = 2;
export const FILE_ROW_STRIDE = FILE_ROW_HEIGHT + FILE_ROW_GAP;

/**
 * Flattens loaded directory contents and open-folder state into an ordered list of visible rows.
 * Only walks folders that are currently expanded, preserving lazy-load semantics.
 */
export function flattenFileTree(
  childrenByDir: ReadonlyMap<string, readonly FileTreeEntry[]>,
  openDirs: ReadonlySet<string>,
): FlatTreeRow[] {
  const out: FlatTreeRow[] = [];

  const visit = (dirPath: string, depth: number) => {
    const entries = childrenByDir.get(dirPath);
    if (!entries) return;
    for (const entry of entries) {
      const isOpen = entry.isDirectory && openDirs.has(entry.path);
      out.push({
        path: entry.path,
        name: entry.name,
        depth,
        isDirectory: entry.isDirectory,
        isHidden: entry.isHidden,
        isIgnored: entry.isIgnored,
        isOpen,
      });
      if (isOpen) {
        visit(entry.path, depth + 1);
      }
    }
  };

  visit('', 0);
  return out;
}

/**
 * Builds a narrowed tree from Find File results (`FILE-EXPLORER.md` line 50):
 * includes every ancestor folder expanded above each matched file.
 */
export function buildFindTreeRows(matchedPaths: readonly string[]): FlatTreeRow[] {
  interface Node {
    name: string;
    path: string;
    isDirectory: boolean;
    children: Map<string, Node>;
  }

  const root: Node = { name: '', path: '', isDirectory: true, children: new Map() };

  for (const rel of matchedPaths) {
    const parts = rel.split('/').filter(Boolean);
    let cur = root;
    let prefix = '';
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      prefix = prefix ? `${prefix}/${part}` : part;
      const isDir = i < parts.length - 1;
      let next = cur.children.get(part);
      if (!next) {
        next = { name: part, path: prefix, isDirectory: isDir, children: new Map() };
        cur.children.set(part, next);
      }
      cur = next;
    }
  }

  const out: FlatTreeRow[] = [];
  const walk = (node: Node, depth: number) => {
    const list = Array.from(node.children.values()).sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    });
    for (const child of list) {
      out.push({
        path: child.path,
        name: child.name,
        depth,
        isDirectory: child.isDirectory,
        isHidden: child.name.startsWith('.'),
        isIgnored: false,
        isOpen: child.isDirectory,
      });
      if (child.isDirectory) {
        walk(child, depth + 1);
      }
    }
  };

  walk(root, 0);
  return out;
}

/**
 * Computes the virtualized window of rows to draw on screen (`FILE-EXPLORER.md` line 11).
 */
export function computeVirtualWindow(
  totalRows: number,
  scrollTop: number,
  viewportHeight: number,
  overscan = 8,
): { startIndex: number; endIndex: number; totalHeight: number; offsetTop: number } {
  if (totalRows <= 0) {
    return { startIndex: 0, endIndex: 0, totalHeight: 0, offsetTop: 0 };
  }
  const totalHeight = totalRows * FILE_ROW_STRIDE - FILE_ROW_GAP;
  const safeTop = Math.max(0, scrollTop);
  const safeHeight = Math.max(FILE_ROW_STRIDE, viewportHeight);
  const rawStart = Math.floor(safeTop / FILE_ROW_STRIDE);
  const visibleCount = Math.ceil(safeHeight / FILE_ROW_STRIDE) + 1;
  const startIndex = Math.max(0, rawStart - overscan);
  const endIndex = Math.min(totalRows, rawStart + visibleCount + overscan);
  return {
    startIndex,
    endIndex,
    totalHeight,
    offsetTop: startIndex * FILE_ROW_STRIDE,
  };
}

/** Returns all ancestor folder paths for a POSIX relative path (e.g. "a/b/c.ts" -> ["a", "a/b"]). */
export function ancestorFoldersOf(relPath: string): string[] {
  const parts = relPath.split('/').filter(Boolean);
  const out: string[] = [];
  let cur = '';
  for (let i = 0; i < parts.length - 1; i += 1) {
    cur = cur ? `${cur}/${parts[i]}` : parts[i];
    out.push(cur);
  }
  return out;
}

export function parentDirOf(relPath: string): string {
  const idx = relPath.lastIndexOf('/');
  return idx > 0 ? relPath.slice(0, idx) : '';
}
