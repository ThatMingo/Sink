import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { quoteText, startForQuote } from '../src/lib/quote';

// Reply (owner, 2026-12-26): a message, or the words marked in it, quoted in the next one.

describe('a quote', () => {
  it('marks every line, empty ones too, so it stays one quote', () => {
    assert.equal(quoteText('one\r\n\n  two\n'), '> one\n>\n>   two\n');
    assert.equal(quoteText('> quoted before'), '> > quoted before\n');
  });

  it('of a short message is all of it', () => {
    assert.equal(startForQuote(' a\nb\nc '), 'a\nb\nc');
    assert.equal(startForQuote(Array(6).fill('x').join('\n')), Array(6).fill('x').join('\n'));
  });

  it('of a long message is its start, ending after a whole word and never inside an emoji', () => {
    assert.equal(
      startForQuote(Array(7).fill('x').join('\n')),
      `${Array(6).fill('x').join('\n')} …`,
    );
    const words = startForQuote('word '.repeat(500));
    assert.ok(words.length <= 402 && words.endsWith('word …'), words.slice(-20));
    assert.ok(startForQuote(`x${'😀'.repeat(900)}`).isWellFormed());
  });
});
