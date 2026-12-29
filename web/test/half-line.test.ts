// While a reply is written, a line of text never shows as a heading only because the next list line has just begun
// (owner's finding 11, 2026-12-27).
import assert from 'node:assert/strict';
import test from 'node:test';
import { Marked } from 'marked';
import { withoutHalfLine } from '../src/components/Markdown.js';

const headings = (markdown: string) =>
  (new Marked({ gfm: true }).parse(markdown, { async: false }) as string).match(/<h\d/g)?.length ??
  0;

test('no list line turns into a heading at any moment of writing', () => {
  const text =
    'The plan:\n- The first point\n  - with a smaller one\n  - and another\n- The second point\n  - its own\n\nDone.\n';
  let flashed = 0;
  for (let end = 1; end <= text.length; end += 1) {
    const sofar = text.slice(0, end);
    flashed += headings(sofar);
    assert.equal(headings(withoutHalfLine(sofar)), 0, JSON.stringify(sofar.slice(-20)));
  }
  assert.ok(flashed > 0, 'without the fix it would show as one');
});

test('only a last line that says nothing yet is left out', () => {
  assert.equal(withoutHalfLine('One\n  -'), 'One');
  assert.equal(withoutHalfLine('One\n=='), 'One');
  for (const whole of ['One\n- two', 'One\n\n---', 'Title\n---\n', '- ', '---', 'a -', ''])
    assert.equal(withoutHalfLine(whole), whole);
});

test('a heading written with a line under it is one as soon as that line is whole', () => {
  assert.equal(headings(withoutHalfLine('Title\n---\n')), 1);
});
