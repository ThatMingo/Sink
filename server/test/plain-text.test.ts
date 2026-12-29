import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { withoutTerminalCodes } from '../src/plain-text.js';

// Settings → General → diagnostic report showed Codex's error lines full of colour codes.
describe('withoutTerminalCodes', () => {
  it('turns the Codex line from the diagnostic report into plain text', () => {
    const fromCodex =
      '\u001b[2m2026-12-09T20:19:50.403522Z\u001b[0m \u001b[31mERROR\u001b[0m \u001b[2mcodex_app_server\u001b[0m\u001b[2m:\u001b[0m Codex could not find bubblewrap on PATH.';
    assert.equal(
      withoutTerminalCodes(fromCodex),
      '2026-12-09T20:19:50.403522Z ERROR codex_app_server: Codex could not find bubblewrap on PATH.',
    );
  });

  it('removes other codes too: bold, 256 colours, cursor moves, window titles', () => {
    assert.equal(withoutTerminalCodes('\u001b[1;38;5;208mhot\u001b[22m'), 'hot');
    assert.equal(withoutTerminalCodes('a\u001b[2K\u001b[1Gb\u001b[?25l'), 'ab');
    assert.equal(withoutTerminalCodes('\u001b]0;title\u0007text'), 'text');
    assert.equal(
      withoutTerminalCodes('\u001b]8;;https://x.test\u001b\\link\u001b]8;;\u001b\\'),
      'link',
    );
  });

  it('leaves ordinary text alone', () => {
    const text = 'Error: [x] failed (exit 1) at 50% — retry? [y/N]';
    assert.equal(withoutTerminalCodes(text), text);
  });
});
