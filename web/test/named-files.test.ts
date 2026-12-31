// File names in code style become links, and links with their address further down work (CHAT.md, "Links").
import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import {
  codeWordsIn,
  markdownPieceHtml,
  splitMarkdownSegments,
  withFileLinks,
} from '../src/components/Markdown.js';
import { linkedProjectFile, projectFileHref } from '../src/lib/code-editor-utils.js';
import { namedFilesFrom, nameInCode } from '../src/lib/named-files.js';

const chat = { phone: false, userText: false, documentHtml: false };

test('what in code style may be a file name', () => {
  assert.deepEqual(nameInCode('player.gd'), { path: 'player.gd' });
  assert.deepEqual(nameInCode(' ./src/a.ts:42 '), { path: 'src/a.ts', line: 42 });
  assert.deepEqual(nameInCode('src/a.ts:12-20'), { path: 'src/a.ts', line: 12 });
  assert.deepEqual(nameInCode('/projects/game/a.gd:3:7'), {
    path: '/projects/game/a.gd',
    line: 3,
    column: 7,
  });
  assert.deepEqual(nameInCode('app/(shop)/[id]/page.tsx'), { path: 'app/(shop)/[id]/page.tsx' });
  for (const no of ['', '...', '*.gd', 'https://a.b/c.ts', '../a.ts', 'List<String>', 'a\nb'])
    assert.equal(nameInCode(no), null, no);
});

test('a link to a file reads back as that file, whatever its name', () => {
  for (const file of [
    { path: 'scenes/my level.tscn', line: 4 },
    { path: 'C#/100% done?.cs', line: 2, column: 9 },
    { path: 'a%20b.txt' },
    { path: 'odd:12' },
  ])
    assert.deepEqual(linkedProjectFile(projectFileHref(file)), file);
  assert.deepEqual(linkedProjectFile('my%20notes.md#L3'), { path: 'my notes.md', line: 3 });
  assert.deepEqual(linkedProjectFile('100%.md'), { path: '100%.md' });
  assert.equal(linkedProjectFile('%2e%2e/secret.txt'), null);
  assert.equal(linkedProjectFile('%2Fetc/passwd'), null);
});

test('only names outside a link and outside code blocks get one, and the words stay', () => {
  const html = markdownPieceHtml(
    'See `player.gd`, [`menu.gd`](ui/menu.gd) and `a<b> & "c"`.\n\n    `block.gd`\n',
    chat,
  );
  assert.deepEqual(codeWordsIn(html), ['player.gd', 'a<b> & "c"']);
  const linked = withFileLinks(html, ['scripts/player.gd:3', null]);
  assert.equal(linked.match(/data-sink-file-href=/g)?.length, 2);
  assert.match(linked, /data-sink-file-href="scripts\/player\.gd:3"[^>]*>.*player\.gd<\/code>/);
  assert.ok(linked.includes('a&lt;b&gt; &amp; &quot;c&quot;</code>'));
  assert.equal(withFileLinks(html, [null, null]), html);
});

test('a link finds its address further down, also past a code block and in another piece', () => {
  const filler = 'Some words to fill the piece.\n\n'.repeat(120);
  const text = `See [the docs][1] and [Notes].\n\n\`\`\`ts\nx\n\`\`\`\n\n${filler}No link here.\n\n[1]: https://a.example/x "T"\n[notes]: docs/n.md\n`;
  const pieces = splitMarkdownSegments(text, chat).filter((s) => s.kind === 'text');
  assert.ok(pieces.length > 2);
  const html = pieces.map((p) =>
    markdownPieceHtml(p.content, chat, p.links ? JSON.parse(p.links) : {}),
  );
  assert.match(html[0], /<a href="https:\/\/a\.example\/x"[^>]*title="T"/);
  assert.match(html[0], /data-sink-file-href="docs\/n\.md"/);
  // A piece that uses no address isn't drawn again when one comes.
  assert.ok(pieces.slice(1).every((p) => p.links === undefined));
});

test('names are asked together, once, again when files changed, and again after a failure', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    const asked: string[][] = [];
    let answer: Record<string, string> | Error = { 'a.gd': 'x/a.gd' };
    const files = namedFilesFrom(async (_project, names) => {
      asked.push(names);
      if (answer instanceof Error) throw answer;
      return answer;
    })('p');
    let changes = 0;
    const tick = async (ms: number) => {
      mock.timers.tick(ms);
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    };
    const hideA = files.show(['a.gd', 'b.gd'], () => (changes += 1));
    files.show(['b.gd', 'constructor'], () => undefined);
    await tick(50);
    assert.deepEqual(asked, [['a.gd', 'b.gd', 'constructor']]);
    assert.deepEqual(
      ['a.gd', 'b.gd', 'constructor'].map((n) => files.pathOf(n)),
      ['x/a.gd', null, null],
    );
    assert.equal(changes, 1);
    await tick(60_000);
    assert.equal(asked.length, 1, 'nothing is asked by itself');

    answer = { 'a.gd': 'x/a.gd', 'b.gd': 'b.gd' };
    files.askAgain();
    files.askAgain();
    await tick(1000);
    assert.equal(asked.length, 2);
    assert.equal(files.pathOf('b.gd'), 'b.gd');

    answer = new Error('away');
    files.askAgain();
    await tick(1000);
    assert.equal(files.pathOf('b.gd'), 'b.gd', 'a failure takes no link away');
    answer = {};
    hideA();
    await tick(5000);
    assert.deepEqual(asked.at(-1), ['b.gd', 'constructor'], 'names no longer shown are left out');
    assert.equal(files.pathOf('b.gd'), null);
  } finally {
    mock.timers.reset();
  }
});
