import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { attachmentRefusal } from '../src/attachment-rules.js';
import { harnessTraits, hasChatSessions } from '../src/harnesses.js';
import type { Attachment, HarnessId } from '../src/types.js';

// The harness table (docs/WORK/SPILLAGE-PLAN.md, step 3) replaced checks of harness names. These tests pin what
// each of those checks did before, so the table gives the same answers.

const ALL: HarnessId[] = ['claude', 'codex', 'pi', 'dsh', 'acp:example'];
const which = (pick: (id: HarnessId) => boolean) => ALL.filter(pick);

function attachment(kind: Attachment['kind'], mimeType: string, text?: string): Attachment {
  return {
    id: 'a',
    kind,
    name: 'file',
    mimeType,
    sizeBytes: 10,
    createdAt: '2026-12-07T00:00:00Z',
    ...(text === undefined ? {} : { textContent: text }),
  };
}

describe('Harness table', () => {
  it('gives the same answers as the old name checks', () => {
    assert.deepEqual(
      which((id) => !hasChatSessions(id)),
      ['dsh'],
    );
    assert.deepEqual(
      which((id) => harnessTraits(id).continuesAfterTurn),
      ['claude', 'pi'],
    );
    assert.deepEqual(
      which((id) => harnessTraits(id).endsBackgroundAgentsOnStopOrError),
      ['claude'],
    );
    assert.deepEqual(
      which((id) => harnessTraits(id).readsOwnTranscriptOnStart),
      ['claude', 'pi'],
    );
    assert.deepEqual(
      which((id) => harnessTraits(id).hasModelRoles),
      ['claude'],
    );
    assert.deepEqual(
      which((id) => harnessTraits(id).needsResponsesApi),
      ['codex'],
    );
    assert.deepEqual(
      which((id) => harnessTraits(id).modelFormat === 'anthropic'),
      ['claude'],
    );
    assert.deepEqual(
      which((id) => harnessTraits(id).transcriptMerge === 'restore-from-copy'),
      ['pi'],
    );
    assert.deepEqual(
      which((id) => harnessTraits(id).titleIsSafeName),
      ['codex'],
    );
    assert.deepEqual(
      ALL.map((id) => harnessTraits(id).defaultModel),
      [null, 'codex-default', 'pi-default', null, null],
    );
  });

  it('refuses the same attachments as before', () => {
    const refused = (id: HarnessId, att: Attachment) =>
      attachmentRefusal({ harnessId: id, harnessName: 'H', attachment: att }) !== null;
    const gif = attachment('image', 'image/gif');
    const bmp = attachment('image', 'image/bmp');
    const pdf = attachment('file', 'application/pdf');
    const text = attachment('file', 'text/plain', 'hello');
    const zip = attachment('file', 'application/zip');
    assert.deepEqual(
      [gif, bmp, pdf, text, zip].map((a) => refused('claude', a)),
      [false, true, false, false, true],
    );
    assert.deepEqual(
      [gif, bmp, pdf, text, zip].map((a) => refused('pi', a)),
      [false, false, true, false, true],
    );
    for (const id of ['codex', 'dsh', 'acp:example'] as HarnessId[]) {
      assert.deepEqual(
        [gif, bmp, pdf, text, zip].map((a) => refused(id, a)),
        [false, false, false, false, false],
      );
    }
  });
});
