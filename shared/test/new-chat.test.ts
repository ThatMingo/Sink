import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { newChatModel } from '../src/new-chat.js';

const models = [{ id: 'a' }, { id: 'b' }, { id: 'c', isDefault: true }];
const saved = { defaultCodexModel: ' b ', defaultPiModel: 'gone' };

const none = { providers: [], chats: [] };

describe('the model a new chat starts with', () => {
  it("takes the saved default, the harness's default, then its first, each only when offered", () => {
    assert.equal(newChatModel('codex', models, 'a', saved, none), 'b');
    assert.equal(newChatModel('pi', models, 'a', saved, none), 'a');
    assert.equal(newChatModel('pi', models, 'gone', saved, none), 'c');
    assert.equal(newChatModel('pi', models.slice(0, 2), null, {}, none), 'a');
    assert.equal(newChatModel('pi', [], 'a', saved, none), '');
  });

  it('uses a saved default only for the harness it is saved for', () => {
    assert.equal(newChatModel('claude', models, 'a', saved, none), 'a');
    assert.equal(newChatModel('acp:added', models, 'a', saved, none), 'a');
  });

  it('never picks one by chance from a cloud provider (owner, 2026-12-27)', () => {
    const cloud = [{ id: 'sink-or/a' }, { id: 'sink-or/b' }];
    const providers = [
      { id: 'or', type: 'cloud' as const },
      { id: 'mac', type: 'own' as const },
    ];
    const chat = (harnessId: 'pi' | 'codex', model: string, day: number) => ({
      harnessId,
      model,
      lastActivityAt: `2026-12-0${day}T00:00:00.000Z`,
    });
    const start = (models: { id: string }[], chats: ReturnType<typeof chat>[] = []) =>
      newChatModel('pi', models, null, {}, { providers, chats });
    assert.equal(start(cloud), '', 'the owner chooses');
    assert.equal(start([...cloud, { id: 'sink-mac/qwen' }]), 'sink-mac/qwen', 'an own server');
    assert.equal(start(cloud.slice(0, 1)), 'sink-or/a', 'the only one is no chance pick');
    assert.equal(
      start(cloud, [
        chat('pi', 'sink-or/b', 2),
        chat('pi', 'sink-or/a', 1),
        chat('pi', 'sink-or/gone', 3),
        chat('codex', 'sink-or/a', 4),
      ]),
      'sink-or/b',
      "the newest chat's, of this harness, while it is on offer",
    );
  });
});
