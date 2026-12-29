// A long reply is cut into pieces, so that while it is written only its last piece is read and drawn again (speed check,
// 2026-12-27, finding 3). What is shown must stay the same.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Marked } from 'marked';
import { splitMarkdownSegments } from '../src/components/Markdown.js';

const chat = { phone: false, userText: false, documentHtml: false };
const block = (i: number) =>
  `## Part ${i}\n\nThe menu sits below the *logo*, see \`src/Nav.tsx\` and [the notes](docs/n-${i}.md).\n\n` +
  `- One **thing**\n- Another\n  1. Inside\n  2. Again\n\n> A quote\n> goes on\n\n` +
  `| a | b |\n| - | - |\n| ${i} | 2 |\n\nTitle ${i}\n---\n\n***\n\nThe end of the part, with some more words in it.\n\n`;
const long = Array.from({ length: 12 }, (_, i) => block(i)).join('');
const html = (markdown: string) => new Marked({ gfm: true }).parse(markdown, { async: false });

test('short text stays in one piece, long text comes in several', () => {
  assert.equal(splitMarkdownSegments(block(1), chat).length, 1);
  const pieces = splitMarkdownSegments(long, chat);
  assert.ok(pieces.length > 2, `${pieces.length} pieces`);
  assert.equal(pieces.map((p) => p.content).join(''), long);
});

test('the pieces together show exactly what the whole text shows', () => {
  const pieces = splitMarkdownSegments(long, chat);
  assert.equal(pieces.map((p) => html(p.content)).join(''), html(long));
});

test('while a reply grows, every piece before the last one stays as it was', () => {
  const text = `${long}\`\`\`ts\nconst a = 1;\n\`\`\`\n\n${long}`;
  let before = splitMarkdownSegments('', chat);
  for (let end = 0; end <= text.length; end += 7) {
    const now = splitMarkdownSegments(text.slice(0, end), chat);
    // The last piece still grows, and what follows can change how its last line reads (a heading's underline).
    for (let i = 0; i < before.length - 1; i += 1) assert.deepEqual(now[i], before[i]);
    before = now;
  }
  assert.ok(before.length > 5);
});

test('a document with HTML of its own is never cut', () => {
  const page = { ...chat, documentHtml: true };
  assert.equal(splitMarkdownSegments(`<details>\n\n${long}</details>\n`, page).length, 1);
});
