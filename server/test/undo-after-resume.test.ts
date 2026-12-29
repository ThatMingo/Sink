// A harness that goes on with a reply by itself (`turn_resumed`: Claude Code and Pi, when a background subagent comes
// back) goes on with the same turn: what it changes then is listed and can be undone like the rest of it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { Turn } from '@sink/shared';
import type { SendTurnContext } from '../src/connectors/types.js';
import type { SessionManager } from '../src/session-manager.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
} from './test-helpers.js';

interface Chat {
  mgr: SessionManager;
  sessionId: string;
  turn: () => Turn;
  /** The changed files the reply lists, those put back by Undo turn in brackets. */
  listed: () => string[];
  read: (rel: string) => string | null;
  put: (rel: string, text: string) => void;
  git: (...args: string[]) => string;
  /** The agent edits a file, as a harness tells it. */
  edit: (rel: string, text?: string) => Promise<void>;
  run: (command: () => void) => void;
  /** The harness goes on by itself, `work` happens, and it ends again. */
  goesOn: (work: () => Promise<void> | void) => Promise<void>;
  agent: (active: boolean) => void;
  until: (ok: () => boolean, what: string) => Promise<void>;
}

/** A chat whose first reply changed first.txt and ended. */
async function chat(test: (c: Chat) => Promise<void>): Promise<void> {
  const ws = createTestWorkspace();
  let ctx!: SendTurnContext;
  let step = 0;
  const now = () => new Date().toISOString();
  const start = (kind: 'edit' | 'command', target: string) => {
    const id = `s${++step}`;
    ctx.onEvent({
      type: 'step_start',
      step: { id, kind, verb: kind, target, status: 'running', startedAt: now() },
    });
    return () => ctx.onEvent({ type: 'step_complete', stepId: id, patch: { status: 'completed' } });
  };
  const edit = async (rel: string, text = 'by the agent\n') => {
    // Sink works through the events of a harness that went on one after another.
    const steps = ws.store.getSessionTurns(ctx.sessionId).at(-1)!.workItems.length;
    const end = start('edit', rel);
    await until(
      () => ws.store.getSessionTurns(ctx.sessionId).at(-1)!.workItems.length > steps,
      'the step',
    );
    await mgr.changes.filesSoFar(ctx.turnId);
    fs.writeFileSync(path.join(ctx.projectPath, rel), text);
    end();
    await mgr.changes.filesSoFar(ctx.turnId);
  };
  const until = async (ok: () => boolean, what: string) => {
    for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(ok(), `timed out: ${what}`);
  };
  const connector = createMockConnector('claude', {
    async sendTurn(c: SendTurnContext) {
      ctx = c;
      await edit('first.txt');
      ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'part one' });
    },
  });
  const mgr: SessionManager = createTestSessionManager(ws, { claude: connector });
  const changes = mgr.changes as unknown as { live: Map<string, { ready: Promise<void> }> };
  try {
    const project = await ws.store.createNewProject('demo');
    const put = (rel: string, text: string) => fs.writeFileSync(path.join(project.path, rel), text);
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
        cwd: project.path,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    git('init', '-q', '-b', 'main');
    put('first.txt', 'mine\n');
    put('second.txt', 'mine\n');
    git('add', '.');
    git('commit', '-qm', 'start');
    const { session } = await mgr.createSessionAndSend({
      projectId: project.id,
      harnessId: 'claude',
      text: 'go',
    });
    const turn = () => ws.store.getSessionTurns(session.id).at(-1)!;
    const ended = () => !ws.store.getSession(session.id)!.activeTurnId;
    await until(() => turn()?.status === 'completed' && ended(), 'the first end');
    await test({
      mgr,
      sessionId: session.id,
      turn,
      listed: () =>
        (turn().filesChanged ?? []).map((f) => (f.undone ? `(${f.path})` : f.path)).sort(),
      read: (rel) => {
        const abs = path.join(project.path, rel);
        return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
      },
      put,
      git,
      edit,
      run: (command) => {
        const end = start('command', 'something');
        command();
        end();
      },
      async goesOn(work) {
        ctx.onEvent({ type: 'turn_resumed' });
        await until(() => turn().status === 'running', 'it goes on');
        // Sink looks at the branches when the harness says that it goes on. A real harness asks its model first, so
        // its first command comes long after that; the commit here came sometimes before.
        await changes.live.get(ctx.turnId)!.ready;
        await work();
        ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'part two' });
        await until(() => turn().status === 'completed' && ended(), 'the second end');
      },
      agent: (active) =>
        ctx.onEvent({
          type: 'agent_activity',
          active,
          agent: { id: 'a1', name: 'helper', startedAt: now() },
        }),
      until,
    });
  } finally {
    await mgr.stopAllRunningWork();
    ws.cleanup();
  }
}

describe('Changed files and Undo turn when the harness goes on by itself', () => {
  it('lists and undoes both parts', () =>
    chat(async (c) => {
      assert.deepEqual(c.listed(), ['first.txt']);
      await c.goesOn(async () => {
        await c.edit('second.txt');
        await c.edit('third.txt');
        await c.edit('first.txt', 'by the agent, twice\n');
      });
      assert.deepEqual(c.listed(), ['first.txt', 'second.txt', 'third.txt']);
      const { undone } = await c.mgr.undoTurn(c.sessionId, c.turn().id);
      assert.deepEqual(undone.skippedFiles, []);
      assert.equal(c.read('first.txt'), 'mine\n');
      assert.equal(c.read('second.txt'), 'mine\n');
      assert.equal(c.read('third.txt'), null);
    }));

  it('keeps the list when it goes on and changes nothing', () =>
    chat(async (c) => {
      await c.goesOn(() => undefined);
      assert.deepEqual(c.listed(), ['first.txt']);
      assert.equal(c.turn().canUndo, true);
    }));

  it('never takes back what somebody else changed in between', () =>
    chat(async (c) => {
      c.put('first.txt', 'by the agent\nand by me\n');
      await c.goesOn(() => c.edit('first.txt', 'by the agent\nand by me\nand the agent\n'));
      const { undone } = await c.mgr.undoTurn(c.sessionId, c.turn().id);
      assert.deepEqual(
        undone.skippedFiles.map((f) => f.name),
        ['first.txt'],
      );
      assert.equal(c.read('first.txt'), 'by the agent\nand by me\nand the agent\n');
    }));

  it('a turn undone before stays undone, until there is something new to undo', () =>
    chat(async (c) => {
      await c.mgr.undoTurn(c.sessionId, c.turn().id);
      await c.goesOn(() => undefined);
      assert.equal(c.turn().undone, true);
      assert.equal(c.turn().canUndo, false);
      assert.deepEqual(c.listed(), ['(first.txt)']);

      await c.goesOn(() => c.edit('second.txt'));
      assert.deepEqual(c.listed(), ['(first.txt)', 'second.txt']);
      assert.equal(c.turn().canUndo, true);
      assert.ok(!c.turn().undone);
      const first = await c.mgr.undoTurn(c.sessionId, c.turn().id);
      assert.deepEqual(
        [first.undone.files.map((f) => f.name), first.undone.skippedFiles],
        [['second.txt'], []],
      );

      // The same file again, after it was put back.
      await c.goesOn(() => c.edit('first.txt', 'again\n'));
      assert.deepEqual(c.listed(), ['(second.txt)', 'first.txt'].sort());
      await c.mgr.undoTurn(c.sessionId, c.turn().id);
      assert.equal(c.read('first.txt'), 'mine\n');
    }));

  it('puts a branch back that moved in both parts, and leaves one that moved in between', () =>
    chat(async (c) => {
      const before = c.git('rev-parse', 'main');
      const commit = (text: string) => {
        c.put('second.txt', text);
        c.git('commit', '-qam', text);
      };
      await c.goesOn(() => c.run(() => commit('one')));
      await c.goesOn(() => c.run(() => commit('two')));
      const plan = await c.mgr.changes.previewUndo(c.sessionId, c.turn().id);
      assert.deepEqual(
        plan!.branches.map((b) => b.name),
        ['main'],
      );
      await c.mgr.undoTurn(c.sessionId, c.turn().id);
      assert.equal(c.git('rev-parse', 'main'), before);

      await c.goesOn(() => c.run(() => commit('three')));
      commit('mine, in between');
      await c.goesOn(() => c.run(() => commit('four')));
      const tip = c.git('rev-parse', 'main');
      const { undone } = await c.mgr.undoTurn(c.sessionId, c.turn().id);
      assert.deepEqual(
        undone.skippedBranches.map((b) => b.name),
        ['main'],
      );
      assert.equal(c.git('rev-parse', 'main'), tip);
    }));

  it('is refused while only a background agent works', () =>
    chat(async (c) => {
      c.agent(true);
      await c.until(() => Boolean(c.turn().waitsForAgents), 'the agent');
      await assert.rejects(c.mgr.undoTurn(c.sessionId, c.turn().id), /working/);
      assert.equal(c.read('first.txt'), 'by the agent\n');
    }));
});
