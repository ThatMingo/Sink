import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import { attachmentRefusal, type Session } from '@sink/shared';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
  testProvider,
  useTestProviders,
  type TestWorkspace,
} from './test-helpers.js';

// Local-model recovery, plan PR 6 (docs/WORK/local-models/RECOVERY-PLAN.md, item #4): a picture for a model the user
// set to "Sees images: No" in Settings → Models is refused before anything is sent, with the reason. A model nobody
// set is never refused. Each test failed on master before this change.

async function withWorkspace(run: (ws: TestWorkspace) => Promise<void>): Promise<void> {
  const ws = createTestWorkspace();
  try {
    await run(ws);
  } finally {
    ws.cleanup();
  }
}

async function makeSession(ws: TestWorkspace, patch: Partial<Session> = {}): Promise<Session> {
  const projectId =
    patch.projectId ?? (await ws.store.createNewProject(`p-${crypto.randomUUID()}`)).id;
  return ws.store.upsertSession({
    id: crypto.randomUUID(),
    projectId,
    harnessId: 'codex',
    externalSessionId: null,
    externalSessionPath: null,
    title: 'Test session',
    customLabel: null,
    pinned: false,
    worktreeBranch: null,
    createdAt: new Date(0).toISOString(),
    lastActivityAt: new Date(0).toISOString(),
    approvalMode: 'ask',
    model: null,
    effort: null,
    extraControlValues: {},
    contextUsage: null,
    signs: {
      approval: false,
      approvalCount: 0,
      working: false,
      workingOutside: false,
      failed: false,
      newMessages: false,
      readOnly: false,
    },
    readOnly: false,
    readOnlyReason: null,
    createdOutsideSink: false,
    supportsDelete: true,
    lastReadTurnId: null,
    activeTurnId: null,
    queuedMessages: [],
    draft: { text: '', attachments: [], updatedAt: new Date(0).toISOString() },
    ...patch,
  });
}

const picture = (ws: TestWorkspace, projectId: string) =>
  ws.store.saveAttachmentFile({
    originalName: 'shot.png',
    mimeType: 'image/png',
    kind: 'image',
    buffer: Buffer.from([137, 80, 78, 71]),
    projectId,
  } as never);

describe('A picture for a model set to "Sees images: No"', () => {
  it('the rule: only an explicit No refuses, naming the model and the setting', () => {
    const att = {
      id: 'a',
      name: 'shot.png',
      kind: 'image',
      mimeType: 'image/png',
      size: 4,
      createdAt: '',
    } as const;
    const refuse = (model?: { name: string; seesImages?: boolean }) =>
      attachmentRefusal({ harnessId: 'pi', harnessName: 'Pi', attachment: att, model });
    assert.equal(
      refuse({ name: 'qwen', seesImages: false }),
      'qwen is set to "Sees images: No" in Settings → Models, so "shot.png" can\'t be sent.',
    );
    assert.equal(refuse({ name: 'qwen', seesImages: true }), null);
    assert.equal(refuse({ name: 'qwen' }), null, 'nobody set it: never refused');
    assert.equal(refuse(), null);
  });

  for (const harnessId of ['pi', 'codex', 'claude'] as const)
    it(`${harnessId}: refused before anything is sent or queued, and a model nobody set still goes`, () =>
      withWorkspace(async (ws) => {
        useTestProviders(ws, [
          testProvider({
            models: {
              openai: [{ name: 'blind', seesImages: false }, { name: 'qwen' }],
              anthropic: [{ name: 'blind', seesImages: false }, { name: 'qwen' }],
            },
          }),
        ]);
        let sent = 0;
        const mgr = createTestSessionManager(ws, {
          [harnessId]: createMockConnector(harnessId, {
            async sendTurn(ctx) {
              sent += 1;
              ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'ok' });
            },
          }),
        });
        const session = await makeSession(ws, { harnessId, model: 'sink-box-1/blind' });
        const att = picture(ws, session.projectId);
        await assert.rejects(
          async () => mgr.sendTurn(session.id, { text: 'look', attachments: [att] }),
          /blind is set to "Sees images: No"/,
        );
        await assert.rejects(
          async () => mgr.addQueuedMessage(session.id, 'look', [att]),
          /Sees images: No/,
        );
        assert.equal(sent, 0);
        // The same chat switched to a model nobody set: the picture goes.
        await mgr.sendTurn(session.id, {
          text: 'look',
          attachments: [att],
          model: 'sink-box-1/qwen',
        });
        for (let i = 0; i < 50 && sent === 0; i++) await new Promise((r) => setTimeout(r, 20));
        assert.equal(sent, 1);
      }));
});
