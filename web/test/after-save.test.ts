import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { afterFileSave, emptiedAfter } from '../src/lib/after-save.js';

// GPT's last M3 check, F1: words typed while a save was under way were replaced by the text that was sent.
describe('a text box after its save', () => {
  it('shows the saved text when nothing was typed meanwhile', () => {
    assert.deepEqual(afterFileSave('allow', 'allow', 'allow'), {
      text: 'allow',
      base: 'allow',
      saved: true,
    });
  });

  it('keeps what was typed meanwhile, not saved yet, on top of what was sent', () => {
    assert.deepEqual(afterFileSave('allow', 'deny', 'allow'), {
      text: 'deny',
      base: 'allow',
      saved: false,
    });
  });

  it("never takes someone else's newer text as seen while the owner types", () => {
    // Their text is on the disk; the next save expects "allow" there and is refused instead of replacing it.
    assert.equal(afterFileSave('allow', 'deny', 'theirs').base, 'allow');
    assert.deepEqual(afterFileSave('allow', 'allow', 'theirs'), {
      text: 'theirs',
      base: 'theirs',
      saved: false,
    });
  });

  it('empties a box only of the text that was used', () => {
    assert.equal(emptiedAfter('fix', 'fix'), '');
    assert.equal(emptiedAfter('fix', 'fix the next thing'), 'fix the next thing');
  });
});
