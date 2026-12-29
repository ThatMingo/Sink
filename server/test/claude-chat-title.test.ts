import assert from 'node:assert/strict';
import { it } from 'node:test';
import { claudeTranscriptFromLines } from '../src/connectors/claude/session-files.js';

// The big test (docs/WORK/BIG-TEST-PLAN.md, part C3, 2026-12-26): a chat had Claude Code's own title in the list, and
// its first message as title once it was opened or written to. Claude Code picks the user's title, then its own.
it('an open Claude Code chat has the title Claude Code itself shows for it', async () => {
  const question = {
    type: 'user',
    uuid: 'u',
    timestamp: '2026-12-26T10:00:00.000Z',
    message: { role: 'user', content: 'Remember the word' },
  };
  const ai = { type: 'ai-title', aiTitle: ' The word to remember ' };
  const custom = { type: 'custom-title', customTitle: 'My chat' };
  const summary = { type: 'summary', summary: 'Older summary' };
  const title = async (...more: Record<string, unknown>[]) =>
    (await claudeTranscriptFromLines([question, ...more], '/p', 's')).title;
  assert.equal(await title(), 'Remember the word');
  assert.equal(await title(ai), 'The word to remember');
  assert.equal(await title(ai, summary), 'The word to remember');
  assert.equal(await title(custom, ai), 'My chat');
  assert.equal(await title(summary), 'Older summary');
});
