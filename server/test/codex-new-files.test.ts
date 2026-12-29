import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  mapFileUpdateChangesToDiffs,
  mapLegacyFileChangesToDiffs,
} from '../src/connectors/codex-mapper.js';

// The big test (docs/WORK/BIG-TEST-PLAN.md, part D1, 2026-12-26): a new file showed as "+0 −0". For a new or deleted
// file Codex sends the file itself where a changed file has its list of changes (openai/codex, item_builders.rs).
it('counts the lines of a file Codex made or deleted, and shows them', () => {
  const text = '# Title\n\n--- not a list of changes\n+ nor this\n';
  const { diffs, additions, deletions } = mapFileUpdateChangesToDiffs([
    { path: 'new.md', kind: { type: 'add' }, diff: text },
    { path: 'old.md', kind: { type: 'delete' }, diff: 'gone\r\nno end of line' },
    { path: 'empty', kind: { type: 'add' }, diff: '' },
    { path: 'a.ts', kind: { type: 'update', move_path: null }, diff: '@@ -1 +1 @@\n-a\n+b\n' },
  ]);
  assert.deepEqual(
    diffs.map((d) => [d.path, d.status, d.additions, d.deletions]),
    [
      ['new.md', 'added', 4, 0],
      ['old.md', 'deleted', 0, 2],
      ['empty', 'added', 0, 0],
      ['a.ts', 'modified', 1, 1],
    ],
  );
  assert.deepEqual([additions, deletions], [5, 3]);
  assert.deepEqual(diffs[0].lines?.at(-1), {
    type: 'add',
    content: '+ nor this',
    oldLineNumber: null,
    newLineNumber: 4,
  });
  assert.equal(diffs[1].unifiedDiff, '-gone\n-no end of line');

  // The question before it is made (older form) counts the same.
  const [asked] = mapLegacyFileChangesToDiffs({ 'new.md': { type: 'add', content: text } });
  assert.deepEqual([asked.additions, asked.unifiedDiff], [4, diffs[0].unifiedDiff]);
});
