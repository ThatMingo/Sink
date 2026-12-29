import assert from 'node:assert/strict';
import test from 'node:test';
import {
  detectLanguageLabel,
  extractDiffLineHighlights,
  formatAskAgentSnippet,
  isPreviewableCodeFile,
  parseLocalFileHref,
  parseMergeConflicts,
  resolveMergeConflict,
} from '../src/lib/code-editor-utils.js';
import { computePanelSignMetrics } from '../src/components/layout/PanelRegistry.js';

test('parseMergeConflicts & resolveMergeConflict handle mine, theirs, and both', () => {
  const doc = [
    'const a = 1;',
    '<<<<<<< HEAD',
    'const b = "mine";',
    '=======',
    'const b = "theirs";',
    '>>>>>>> feature',
    'const c = 3;',
  ].join('\n');

  const blocks = parseMergeConflicts(doc);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].startLine, 2);
  assert.equal(blocks[0].sepLine, 4);
  assert.equal(blocks[0].endLine, 6);
  assert.equal(blocks[0].mineLabel, 'HEAD');
  assert.equal(blocks[0].theirsLabel, 'feature');

  assert.equal(
    resolveMergeConflict(doc, 0, 'mine'),
    ['const a = 1;', 'const b = "mine";', 'const c = 3;'].join('\n'),
  );
  assert.equal(
    resolveMergeConflict(doc, 0, 'theirs'),
    ['const a = 1;', 'const b = "theirs";', 'const c = 3;'].join('\n'),
  );
  assert.equal(
    resolveMergeConflict(doc, 0, 'both'),
    ['const a = 1;', 'const b = "mine";', 'const b = "theirs";', 'const c = 3;'].join('\n'),
  );
});

test('parseLocalFileHref parses relative, line/col, #L, and project-scoped absolute paths', () => {
  assert.deepEqual(parseLocalFileHref('src/Nav.tsx'), { path: 'src/Nav.tsx' });
  assert.deepEqual(parseLocalFileHref('./src/Nav.tsx:42'), { path: 'src/Nav.tsx', line: 42 });
  assert.deepEqual(parseLocalFileHref('src/Nav.tsx:42:7'), {
    path: 'src/Nav.tsx',
    line: 42,
    column: 7,
  });
  assert.deepEqual(parseLocalFileHref('src/Nav.tsx#L15-L20'), { path: 'src/Nav.tsx', line: 15 });
  assert.deepEqual(parseLocalFileHref('/workspace/app/src/index.ts:8', '/workspace/app'), {
    path: 'src/index.ts',
    line: 8,
  });
  assert.deepEqual(parseLocalFileHref('file:///workspace/app/README.md#L3', '/workspace/app'), {
    path: 'README.md',
    line: 3,
  });

  // Reject external links and traversal outside project
  assert.equal(parseLocalFileHref('https://example.com/a.ts'), null);
  assert.equal(parseLocalFileHref('mailto:test@example.com'), null);
  assert.equal(parseLocalFileHref('../secret.txt'), null);
  assert.equal(parseLocalFileHref('/etc/passwd', '/workspace/app'), null);
});

test('extractDiffLineHighlights collects added and removed lines from FileDiff', () => {
  const highlights = extractDiffLineHighlights({
    path: 'src/a.ts',
    oldPath: 'src/a.ts',
    status: 'modified',
    binary: false,
    additions: 2,
    deletions: 1,
    lines: [
      { type: 'hunk', content: '@@ -1,2 +1,3 @@', oldLineNumber: 1, newLineNumber: 1 },
      { type: 'context', content: 'const x = 1;', oldLineNumber: 1, newLineNumber: 1 },
      { type: 'remove', content: 'const y = 2;', oldLineNumber: 2 },
      { type: 'add', content: 'const y = 3;', newLineNumber: 2 },
      { type: 'add', content: 'const z = 4;', newLineNumber: 3 },
    ],
  });
  assert.deepEqual([...highlights.addedLines], [2, 3]);
  assert.deepEqual(highlights.removedBeforeLine.get(2), ['const y = 2;']);
});

test('isPreviewableCodeFile, detectLanguageLabel, and formatAskAgentSnippet', () => {
  assert.equal(isPreviewableCodeFile('README.md'), true);
  assert.equal(isPreviewableCodeFile('index.html'), true);
  assert.equal(isPreviewableCodeFile('data.csv'), true);
  assert.equal(isPreviewableCodeFile('src/app.ts'), false);

  assert.equal(detectLanguageLabel('src/app.tsx'), 'TypeScript JSX');
  assert.equal(detectLanguageLabel('script.py'), 'Python');
  assert.equal(detectLanguageLabel('notes.txt'), 'Plain text');

  const snippet = formatAskAgentSnippet('src/app.ts', 10, 12, 'const x = 1;');
  assert.ok(snippet.includes('src/app.ts:10-12'));
  assert.ok(snippet.includes('const x = 1;'));
});

test('computePanelSignMetrics returns unsaved sign for code-editor when files are unsaved', () => {
  const clean = computePanelSignMetrics('code-editor', {
    pendingApprovalsCount: 0,
    activeSessionWorking: false,
    sessions: [],
    hasUnsavedFiles: false,
  });
  assert.deepEqual(clean, { tabSigns: [], iconKind: null });

  const dirty = computePanelSignMetrics('code-editor', {
    pendingApprovalsCount: 0,
    activeSessionWorking: false,
    sessions: [],
    hasUnsavedFiles: true,
  });
  assert.deepEqual(dirty, { tabSigns: ['unsaved'], iconKind: 'unsaved' });
});
