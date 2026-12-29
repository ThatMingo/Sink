import assert from 'node:assert/strict';
import { it } from 'node:test';
import { joinOutput } from '../src/lib/join-output';

// What Run and Test show after a lost connection: the output as the server has it, plus what came in meanwhile.
it('adds only what the loaded output does not end with yet', () => {
  assert.equal(joinOutput('a\nb\n', ''), 'a\nb\n');
  assert.equal(joinOutput('a\nb\n', 'c\n'), 'a\nb\nc\n');
  assert.equal(joinOutput('a\nb\nc\n', 'b\nc\n'), 'a\nb\nc\n');
  assert.equal(joinOutput('a\nb\n', 'b\nc\n'), 'a\nb\nc\n');
  assert.equal(joinOutput('', 'b\n'), 'b\n');
  assert.equal(joinOutput('b\n', 'a\nb\n'), 'b\na\nb\n');
});
