import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Attachment } from '@sink/shared';
import { buildClaudeUserContent } from '../src/connectors/claude/types.js';

// Issue 215: the Composer turns a long paste into a card, and Claude Code got it as a separate piece before the typed
// "/goal", so the command itself had nothing after it. Claude Code reads a command from the last piece of text only
// (tried with the real Claude Code 2.1.357; server/real-agents/agents.test.ts does so every night).

const PLAN = 'Make every test pass.\n\n- one\n- two';
const pasted = (textContent: string): Attachment => ({
  id: `p-${textContent.length}`,
  kind: 'pasted_text',
  name: 'Pasted text',
  mimeType: 'text/plain',
  sizeBytes: textContent.length,
  textContent,
});
const file: Attachment = {
  ...pasted('notes'),
  id: 'f',
  kind: 'file',
  name: 'notes.txt',
};
const text = (t: string) => ({ type: 'text', text: t });

describe('Claude Code: pasted text sent with a command', () => {
  it('belongs to the command, whole and in order', async () => {
    assert.deepEqual(await buildClaudeUserContent('/goal', [pasted(PLAN)]), [
      text(`/goal\n\n${PLAN}`),
    ]);
    assert.deepEqual(
      await buildClaudeUserContent('/goal Do this: ', [pasted(PLAN), pasted('More.')]),
      [text(`/goal Do this: \n\n${PLAN}\n\nMore.`)],
    );
    const long = 'x'.repeat(100_000);
    assert.deepEqual(
      await buildClaudeUserContent('/goal', [pasted(long)]),
      [text(`/goal\n\n${long}`)],
      'never cut: Claude Code itself says when a goal is too long',
    );
  });

  it('holds for every command, also one of a plugin or the user', async () => {
    for (const command of ['/compact', '/my-plugin:review_all', '/team/plan', '/goal\nDo this:']) {
      assert.deepEqual(await buildClaudeUserContent(command, [pasted(PLAN)]), [
        text(`${command}\n\n${PLAN}`),
      ]);
    }
  });

  it('comes last, after other attachments, where Claude Code looks for the command', async () => {
    assert.deepEqual(await buildClaudeUserContent('/goal', [pasted(PLAN), file]), [
      text('File: notes.txt\n\nnotes'),
      text(`/goal\n\n${PLAN}`),
    ]);
  });

  it('stays a piece of its own before an ordinary message', async () => {
    for (const message of ['Look at this', 'What does /goal do?', '/ is a slash', '']) {
      assert.deepEqual(
        await buildClaudeUserContent(message, [pasted(PLAN)]),
        [text(PLAN), ...(message ? [text(message)] : [])],
        message,
      );
    }
  });
});
