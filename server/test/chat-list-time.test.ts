// The time a chat shows in the list, when Sink looks at the harness's own chats.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { it } from 'node:test';
import type { Session } from '@sink/shared';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
} from './test-helpers.js';

it('work done outside Sink moves the time, a look during Sink’s own turn does not', async () => {
  const ws = createTestWorkspace();
  try {
    const [began, later] = ['2026-12-31T10:00:00.000Z', '2026-12-31T10:05:00.000Z'];
    const sm = createTestSessionManager(ws, {
      claude: createMockConnector('claude', {
        listSessions: async () => [{ externalSessionId: 'chat', lastActivityAt: later }],
      }),
    });
    const project = await ws.store.createNewProject('times');
    const { id } = ws.store.upsertSession({
      id: crypto.randomUUID(),
      projectId: project.id,
      harnessId: 'claude',
      externalSessionId: 'chat',
      title: 'A chat',
      createdAt: began,
      lastActivityAt: began,
      approvalMode: 'ask',
      signs: {},
      readOnly: false,
      queuedMessages: [],
    } as unknown as Session);

    sm.activeTurns.set(id, {} as never);
    await sm.refreshProjectSessions(project.id);
    assert.equal(ws.store.getSession(id)!.lastActivityAt, began, 'it counts from the turn’s start');

    sm.activeTurns.delete(id);
    await sm.refreshProjectSessions(project.id);
    assert.equal(ws.store.getSession(id)!.lastActivityAt, later);
  } finally {
    ws.cleanup();
  }
});
