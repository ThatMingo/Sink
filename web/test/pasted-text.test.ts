import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pasteBecomesCard, sentWords, startOfLongPaste } from '../src/lib/pasted-text';

// Owner, 2026-12-25: a normal prompt stays text in the message box, and a sent paste shows its words.

const rows = (count: number) => Array.from({ length: count }, (_, i) => `row ${i + 1}`).join('\n');

describe('a pasted text', () => {
  it('becomes a card above 25 lines or 2,000 characters', () => {
    assert.equal(pasteBecomesCard(rows(25)), false);
    assert.equal(pasteBecomesCard(rows(26)), true);
    assert.equal(pasteBecomesCard(rows(26).replaceAll('\n', '\r\n')), true);
    assert.equal(pasteBecomesCard('x'.repeat(2000)), false);
    assert.equal(pasteBecomesCard('x'.repeat(2001)), true);
  });

  it('shows in full in a sent message up to 60 lines and 5,000 characters', () => {
    assert.equal(startOfLongPaste(rows(60)), null);
    assert.equal(startOfLongPaste('x'.repeat(5000)), null);
  });

  it('shows its first 20 lines when it is longer', () => {
    assert.equal(startOfLongPaste(rows(61)), rows(20));
    assert.equal(startOfLongPaste(rows(800)), rows(20));
  });

  it('with long lines, ends its start after a whole word and never inside an emoji', () => {
    const words = startOfLongPaste('word '.repeat(2000))!;
    assert.ok(words.length <= 1502 && words.endsWith('word …'), words.slice(-20));
    const emoji = startOfLongPaste(`x${'😀'.repeat(3000)}`)!;
    assert.ok(emoji.isWellFormed() && emoji.endsWith('😀…'));
  });

  it('is copied after the typed words, nothing changed in either', () => {
    assert.equal(sentWords(' look:\n- a ', ['# x  \n', 'y']), ' look:\n- a \n\n# x  \n\n\ny');
    assert.equal(sentWords('', ['only pasted']), 'only pasted');
    assert.equal(sentWords('only typed', []), 'only typed');
  });
});
