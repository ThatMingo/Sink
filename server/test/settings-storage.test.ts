import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { Session, Turn } from '@sink/shared';
import { WorktreeMetadataStore } from '../src/git-worktrees.js';
import { buildStorageReport, deleteStorageItem } from '../src/storage.js';
import {
  createTestSessionManager,
  createTestWorkspace,
  type TestWorkspace,
} from './test-helpers.js';

// Settings → Storage (SETTINGS.md "Storage").

function makeSession(ws: TestWorkspace, projectId: string, patch: Partial<Session> = {}): Session {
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
    queuedMessages: [],
    draft: { text: '', attachments: [], updatedAt: new Date(0).toISOString() },
    ...patch,
  } as Session);
}

function turn(sessionId: string): Turn {
  return {
    id: crypto.randomUUID(),
    sessionId,
    harnessId: 'codex',
    status: 'completed',
    startedAt: new Date(0).toISOString(),
    completedAt: new Date(0).toISOString(),
    userMessage: { text: 'hello', attachments: [] },
    workItems: [],
    answerText: 'hi',
  } as unknown as Turn;
}

async function setup() {
  const ws = createTestWorkspace();
  const sessionManager = createTestSessionManager(ws);
  const deps = {
    config: ws.config,
    store: ws.store,
    sessionManager,
    worktreeStore: new WorktreeMetadataStore(ws.config.dataDir),
  };
  const project = await ws.store.createNewProject('alpha');
  return { ws, deps, project };
}

describe('Settings → Storage', () => {
  it('lists session copies, branch records and drafts per project, with sizes and a total', async () => {
    const { ws, deps, project } = await setup();
    try {
      const s = makeSession(ws, project.id, { externalSessionId: 'ext-1' });
      ws.store.saveSessionTurns(s.id, [turn(s.id)]);
      fs.mkdirSync(ws.store.branchRecordsDir(s.id), { recursive: true });
      fs.writeFileSync(path.join(ws.store.branchRecordsDir(s.id), 'turns.json'), '[]');
      ws.store.saveBlankDraft(project.id, 'unsent', []);
      const report = await buildStorageReport(deps);
      const ids = report.items.map((i) => i.id);
      assert.ok(ids.includes(`session-copies:${project.id}`));
      assert.ok(ids.includes(`branch-records:${project.id}`));
      assert.ok(ids.includes(`drafts:${project.id}`));
      assert.ok(report.items.every((i) => i.sizeBytes >= 0 && i.group));
      assert.equal(
        report.totalBytes,
        report.items.reduce((n, i) => n + i.sizeBytes, 0),
      );
      // Settings themselves never show.
      assert.ok(!report.items.some((i) => /settings/i.test(i.label)));
    } finally {
      ws.cleanup();
    }
  });

  it('deleting session copies keeps sessions the harness still has and removes the others', async () => {
    const { ws, deps, project } = await setup();
    try {
      const kept = makeSession(ws, project.id, { externalSessionId: 'ext-1' });
      const gone = makeSession(ws, project.id, { externalSessionId: null, title: 'Only in Sink' });
      ws.store.saveSessionTurns(kept.id, [turn(kept.id)]);
      ws.store.saveSessionTurns(gone.id, [turn(gone.id)]);
      const item = (await buildStorageReport(deps)).items.find((i) => i.kind === 'session-copies')!;
      assert.ok(
        item.loses.some((l) => l.includes('Only in Sink')),
        'the dialog names the sessions that leave the tree',
      );
      const res = await deleteStorageItem(deps, item.id);
      assert.deepEqual(res.removedSessionIds, [gone.id]);
      assert.ok(ws.store.getSession(kept.id), 'the harness still has it: the session stays');
      assert.equal(
        ws.store.getSessionTurns(kept.id).length,
        0,
        'its copy is gone, made again from the harness',
      );
      assert.equal(ws.store.getSession(gone.id), null);
    } finally {
      ws.cleanup();
    }
  });

  it('deleting drafts empties every draft and queued message of the project', async () => {
    const { ws, deps, project } = await setup();
    try {
      const s = makeSession(ws, project.id);
      ws.store.saveSessionDraft(s.id, 'typed', []);
      ws.store.saveBlankDraft(project.id, 'blank', []);
      const res = await deleteStorageItem(deps, `drafts:${project.id}`);
      assert.equal(res.updatedSessions.length, 1);
      assert.equal(ws.store.getSession(s.id)!.draft.text, '');
      assert.equal(ws.store.getBlankDrafts()[project.id], undefined);
    } finally {
      ws.cleanup();
    }
  });

  it('Delete is grayed out while a working session uses the item, and names it', async () => {
    const { ws, deps, project } = await setup();
    try {
      const s = makeSession(ws, project.id, { title: 'Busy one', externalSessionId: 'ext-1' });
      ws.store.saveSessionTurns(s.id, [turn(s.id)]);
      deps.sessionManager.getRunningWorkSummary = () => ({
        activeTurns: [
          {
            sessionId: s.id,
            sessionTitle: 'Busy one',
            projectId: project.id,
            projectName: 'alpha',
            harnessId: 'codex',
            startedAt: '',
          },
        ],
        runningProcesses: [],
        pendingApprovalCount: 0,
      });
      const item = (await buildStorageReport(deps)).items.find((i) => i.kind === 'session-copies')!;
      assert.match(item.deleteBlockedReason ?? '', /Busy one/);
      await assert.rejects(deleteStorageItem(deps, item.id), /Busy one/);
      assert.equal(ws.store.getSessionTurns(s.id).length, 1);
    } finally {
      ws.cleanup();
    }
  });

  it('kept data of a removed project shows as one item and can be deleted', async () => {
    const { ws, deps, project } = await setup();
    try {
      const s = makeSession(ws, project.id, { externalSessionId: 'ext-1' });
      ws.store.saveSessionTurns(s.id, [turn(s.id)]);
      ws.store.removeProject(project.id, false);
      const item = (await buildStorageReport(deps)).items.find((i) => i.kind === 'kept-project')!;
      assert.equal(item.group, 'Removed projects');
      await deleteStorageItem(deps, item.id);
      assert.equal(ws.store.listKeptProjectData().length, 0);
      assert.equal(fs.existsSync(ws.store.sessionCopyPath(s.id)), false);
    } finally {
      ws.cleanup();
    }
  });
});
