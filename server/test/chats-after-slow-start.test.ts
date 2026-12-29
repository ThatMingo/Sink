import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { SINK_STARTING, type HarnessStatus, type Session } from '@sink/shared';
import type { HarnessConnector } from '../src/connectors/types.js';
import { SinkStore } from '../src/store.js';
import { WorkspaceCallError } from '../src/workspace/errors.js';
import {
  setWorkspaceHost,
  workspaceHost,
  workspaceThere,
  type WorkspaceHost,
} from '../src/workspace/host.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
} from './test-helpers.js';

// After an update the agents' box can start minutes after Sink (owner, 2026-12-28: every chat stayed locked with
// "Workspace not reachable", though every harness was connected again; only a reload opened them).

const until = async (check: () => boolean) => {
  for (let i = 0; i < 400 && !check(); i += 1) await new Promise((r) => setTimeout(r, 5));
  assert.ok(check());
};
const down = () =>
  new WorkspaceCallError('workspace_down', 'Workspace not reachable (ECONNREFUSED)');

/** Sink with one project and one chat, and a harness that is answered for by the test. */
async function sinkWith(overrides: Partial<HarnessConnector>) {
  const ws = createTestWorkspace();
  const sm = createTestSessionManager(ws, { claude: createMockConnector('claude', overrides) });
  const project = await ws.store.createNewProject('late');
  const at = new Date().toISOString();
  const chat = ws.store.upsertSession({
    id: crypto.randomUUID(),
    projectId: project.id,
    harnessId: 'claude',
    externalSessionId: null,
    title: 'A chat',
    createdAt: at,
    lastActivityAt: at,
    approvalMode: 'ask',
    signs: {},
    readOnly: false,
    queuedMessages: [],
  } as unknown as Session);
  const errors: string[] = [];
  const record = ws.store.recordError.bind(ws.store);
  ws.store.recordError = (source, message) => {
    errors.push(`${source}: ${message}`);
    record(source, message);
  };
  return {
    ws,
    sm,
    project,
    errors,
    chat: () => ws.store.getSession(chat.id)!,
    status: () => sm.getHarnessStatuses().find((h) => h.id === 'claude')!,
    done: () => fs.rmSync(ws.rootDir, { recursive: true, force: true }),
  };
}

/** Sink's connection to a box that is away until `answers`. */
function boxOf(here: WorkspaceHost) {
  let wake: () => void = () => {};
  const up = new Promise<void>((resolve) => (wake = resolve));
  const box = {
    client: here.client,
    roots: here.roots,
    problem: 'Workspace not reachable (ECONNREFUSED)' as string | null,
    trouble: 'workspace_down' as WorkspaceHost['trouble'],
    ready: (ms = 30_000) =>
      box.problem === null
        ? Promise.resolve()
        : Promise.race([
            up,
            new Promise<void>((_, reject) =>
              setTimeout(() => reject(new Error('late')), ms).unref(),
            ),
          ]),
    answers: () => {
      box.problem = null;
      box.trouble = null;
      wake();
    },
  };
  return box;
}

describe('A chat is locked only as long as its harness isn’t connected', () => {
  const good = createMockConnector('claude');

  it('a look that began while the harness was away doesn’t lock its chats once it is back', async () => {
    let fails = true;
    let listed: () => void = () => {};
    let asked = false;
    const sink = await sinkWith({
      checkHealth: async (...args): Promise<HarnessStatus> => {
        if (fails) throw new Error('its program is gone');
        return good.checkHealth(...args);
      },
      listSessions: () =>
        new Promise((resolve) => {
          asked = true;
          listed = () => resolve([]);
        }),
    });
    try {
      await sink.sm.refreshHarnessStatuses(false);
      const look = sink.sm.refreshProjectSessions(sink.project.id);
      await until(() => asked);
      fails = false;
      await sink.sm.refreshHarnessStatuses(false);
      listed();
      await look;
      assert.equal(sink.status().connectionState, 'connected');
      assert.equal(sink.chat().readOnly, false, sink.chat().readOnlyReason ?? '');
    } finally {
      sink.done();
    }
  });

  it('locked chats open by themselves when it connects, also ones the harness doesn’t list', async () => {
    let fails = true;
    const sink = await sinkWith({
      checkHealth: async (...args): Promise<HarnessStatus> => {
        if (fails) throw new Error('its program is gone');
        return good.checkHealth(...args);
      },
    });
    try {
      await sink.sm.refreshHarnessStatuses(false);
      await sink.sm.refreshProjectSessions(sink.project.id);
      assert.equal(sink.chat().readOnly, true);
      assert.match(sink.chat().readOnlyReason!, /its program is gone/);
      // A Sink that starts again asks anew, so the old lock isn't kept.
      assert.equal(new SinkStore(sink.ws.config).getSession(sink.chat().id)!.readOnly, false);
      fails = false;
      await sink.sm.refreshHarnessStatuses(false);
      assert.equal(sink.chat().readOnly, false);
      assert.equal(sink.chat().signs.readOnly, false);
    } finally {
      sink.done();
    }
  });

  it('chats locked because they could not be read open with the next good look; other locks stay', async () => {
    let fails = true;
    const sink = await sinkWith({
      listSessions: async () => {
        if (fails) throw new Error('unreadable');
        return [];
      },
    });
    try {
      await sink.sm.refreshHarnessStatuses(false);
      await sink.sm.refreshProjectSessions(sink.project.id);
      assert.match(
        sink.chat().readOnlyReason!,
        /Could not refresh Claude Code sessions: unreadable/,
      );
      await sink.sm.refreshHarnessStatuses(false);
      assert.equal(
        sink.chat().readOnly,
        true,
        'the harness is fine, its chats are still unreadable',
      );
      fails = false;
      await sink.sm.refreshProjectSessions(sink.project.id);
      assert.equal(sink.chat().readOnly, false);

      sink.sm.setSessionsReadOnly('claude', 'Claude Code was deleted in Settings');
      await sink.sm.refreshHarnessStatuses(false);
      assert.equal(sink.chat().readOnly, true);
    } finally {
      sink.done();
    }
  });
});

describe('While the agents’ box starts', () => {
  let here: WorkspaceHost;
  before(async () => {
    here = await workspaceHost();
  });
  after(() => setWorkspaceHost(here));

  it('nothing is locked or logged, and the harness is asked once the box answers', async () => {
    let checks = 0;
    const sink = await sinkWith({
      checkHealth: async (...args) => {
        checks += 1;
        await workspaceHost(10);
        return createMockConnector('claude').checkHealth(...args);
      },
      listSessions: async () => {
        await workspaceHost(10);
        return [];
      },
      loadSessionTranscript: async () => {
        await workspaceHost(10);
        return { turns: [] };
      },
    });
    try {
      const box = boxOf(here);
      setWorkspaceHost(box);
      await sink.sm.refreshHarnessStatuses(false);
      await sink.sm.refreshProjectSessions(sink.project.id);
      assert.equal(checks, 0, 'no program is tried in a box that isn’t there');
      assert.equal(sink.status().connectionState, 'checking');
      assert.equal(sink.chat().readOnly, false);
      sink.ws.store.upsertSession({ ...sink.chat(), externalSessionId: 'elsewhere' });
      await assert.rejects(sink.sm.getSessionTranscript(sink.chat().id), {
        message: SINK_STARTING,
        statusCode: 503,
      });
      assert.equal(sink.chat().readOnly, false);
      assert.deepEqual(sink.errors, []);

      box.answers();
      await sink.sm.refreshWaitingHarnesses();
      assert.equal(sink.status().connectionState, 'connected');
      const asked = checks;
      await sink.sm.refreshWaitingHarnesses();
      assert.equal(checks, asked, 'asked again only while something waits');
    } finally {
      setWorkspaceHost(here);
      sink.done();
    }
  });

  it('a box that goes while the harness is asked is waited for too', async () => {
    let gone = true;
    const sink = await sinkWith({
      listSessions: async () => {
        if (gone) throw down();
        return [];
      },
      checkHealth: async (...args) => {
        if (gone) throw down();
        return createMockConnector('claude').checkHealth(...args);
      },
    });
    try {
      const box = boxOf(here);
      box.answers();
      setWorkspaceHost(box);
      await sink.sm.refreshHarnessStatuses(false);
      await sink.sm.refreshProjectSessions(sink.project.id);
      assert.equal(sink.status().connectionState, 'checking');
      assert.equal(sink.chat().readOnly, false);
      assert.deepEqual(sink.errors, []);
      gone = false;
      await sink.sm.refreshWaitingHarnesses();
      assert.equal(sink.status().connectionState, 'connected');
    } finally {
      setWorkspaceHost(here);
      sink.done();
    }
  });

  it('says it in plain words, and what Sink does by itself waits as long as it takes', async () => {
    const box = boxOf(here);
    setWorkspaceHost(box);
    await assert.rejects(workspaceHost(5), { message: SINK_STARTING });
    box.trouble = 'timed_out';
    await assert.rejects(workspaceHost(5), { message: /doesn’t answer.*Restart it in Settings/ });
    let there = false;
    const waiting = workspaceThere().then((yes) => (there = yes));
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(there, false);
    box.answers();
    await waiting;
    assert.equal(there, true);

    // One that refuses at once isn't asked without a break, which would stop Sink itself.
    let asked = 0;
    const refuses = async () => {
      asked += 1;
      throw new Error('not now');
    };
    const other = { client: here.client, roots: here.roots, problem: 'no', ready: refuses };
    setWorkspaceHost(other);
    const never = workspaceThere();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(asked, 1);
    setWorkspaceHost(here);
    assert.equal(
      await Promise.race([never, new Promise((r) => setTimeout(r, 3000, 'late'))]),
      true,
    );
  });
});
