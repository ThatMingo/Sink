import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { FileTreeEntry } from '@sink/shared';
import {
  ancestorFoldersOf,
  buildFindTreeRows,
  computeVirtualWindow,
  flattenFileTree,
  parentDirOf,
} from '../src/lib/file-tree';

describe('Step 5: File Explorer tree and virtualization', () => {
  it('flattens only expanded folders with accurate depth', () => {
    const map = new Map<string, FileTreeEntry[]>([
      [
        '',
        [
          { name: 'src', path: 'src', isDirectory: true, isHidden: false, isIgnored: false },
          { name: 'dist', path: 'dist', isDirectory: true, isHidden: false, isIgnored: true },
          {
            name: 'README.md',
            path: 'README.md',
            isDirectory: false,
            isHidden: false,
            isIgnored: false,
          },
        ],
      ],
      [
        'src',
        [
          {
            name: 'App.tsx',
            path: 'src/App.tsx',
            isDirectory: false,
            isHidden: false,
            isIgnored: false,
          },
        ],
      ],
      [
        'dist',
        [
          {
            name: 'App.js',
            path: 'dist/App.js',
            isDirectory: false,
            isHidden: false,
            isIgnored: true,
          },
        ],
      ],
    ]);

    const rows = flattenFileTree(map, new Set(['src']));
    assert.deepEqual(
      rows.map((r) => [r.path, r.depth, r.isOpen]),
      [
        ['src', 0, true],
        ['src/App.tsx', 1, false],
        ['dist', 0, false],
        ['README.md', 0, false],
      ],
    );
  });

  it('builds a narrowed Find tree with ancestor folders expanded', () => {
    const rows = buildFindTreeRows(['src/components/Nav.tsx', 'src/styles/nav.css']);
    assert.deepEqual(
      rows.map((r) => [r.path, r.depth, r.isDirectory]),
      [
        ['src', 0, true],
        ['src/components', 1, true],
        ['src/components/Nav.tsx', 2, false],
        ['src/styles', 1, true],
        ['src/styles/nav.css', 2, false],
      ],
    );
  });

  it('virtualizes large trees to only rows on screen plus overscan', () => {
    const win = computeVirtualWindow(10_000, 3100, 310, 5);
    assert.equal(win.startIndex, 95);
    assert.equal(win.endIndex, 116);
    assert.ok(win.endIndex - win.startIndex < 30);
    assert.ok(win.totalHeight > 300_000);
    assert.deepEqual(ancestorFoldersOf('a/b/c.ts'), ['a', 'a/b']);
    assert.equal(parentDirOf('a/b/c.ts'), 'a/b');
    assert.equal(parentDirOf('root.ts'), '');
  });
});
