import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { countLineChanges, type StepItem, type Turn } from '@sink/shared';
import crypto from 'node:crypto';
import { ChangeTracker, reverseDiff } from '../src/change-tracker.js';
import { computeLineDiff } from '../src/connectors/claude-utils.js';
import type { HarnessConnector, SendTurnContext } from '../src/connectors/types.js';
import { SessionManager } from '../src/session-manager.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
  type TestWorkspace,
} from './test-helpers.js';

type Agent = (tools: Tools) => Promise<void> | void;

/**
 * What the stand-in harness does, one after another in the order asked (each answers when it's done). A harness is
 * another program: Sink hears that a step starts, reads its copy of the file through the Workspace, and the harness
 * writes; when it says the step is done, Sink reads the file again. `write` waits for Sink's reads, so the tests don't
 * hang on timing; `writeLate` is a harness that wrote before Sink heard of the step.
 */
interface Tools {
  ctx: SendTurnContext;
  /** Writes a file the way a harness does: says so, writes, says it's done. */
  write: (rel: string, text: string | null, extra?: Partial<StepItem>) => Promise<void>;
  /** As `write`, but Sink hears about the step only after the file was written. */
  writeLate: (rel: string, text: string) => Promise<void>;
  run: (fn: () => void) => Promise<void>;
}

let stepNo = 0;

interface Setup {
  ws: TestWorkspace;
  mgr: SessionManager;
  root: string;
  file: (rel: string) => string;
  read: (rel: string) => string | null;
  git: (...args: string[]) => string;
  turn: (agent: Agent, sessionId?: string) => Promise<{ turn: Turn; sessionId: string }>;
  turnNow: (sessionId: string, turnId: string) => Turn;
}

async function withProject(
  run: (s: Setup) => Promise<void>,
  opts: { git?: boolean; connector?: Partial<HarnessConnector> } = {},
): Promise<void> {
  const ws = createTestWorkspace();
  let agent: Agent = () => undefined;
  let mgr: SessionManager | null = null;
  const connector = createMockConnector('codex', {
    async sendTurn(ctx: SendTurnContext) {
      let chain: Promise<void> = Promise.resolve();
      const next = (fn: () => Promise<void> | void): Promise<void> => (chain = chain.then(fn));
      // Sink has read the files of every step it heard of so far.
      const read = async () => {
        await mgr!.changes.filesSoFar(ctx.turnId);
      };
      const step = (patch: Partial<StepItem> & { id: string }) =>
        ctx.onEvent({
          type: 'step_start',
          step: {
            kind: 'edit',
            verb: 'Edit',
            status: 'running',
            startedAt: new Date().toISOString(),
            ...patch,
          },
        });
      const put = (rel: string, text: string | null) => {
        const abs = path.join(ctx.projectPath, rel);
        if (text === null) fs.rmSync(abs);
        else {
          fs.mkdirSync(path.dirname(abs), { recursive: true });
          fs.writeFileSync(abs, text);
        }
      };
      await agent({
        ctx,
        write: (rel, text, extra = {}) =>
          next(async () => {
            const id = `s${++stepNo}`;
            step({ id, target: rel, ...extra });
            await read();
            put(rel, text);
            ctx.onEvent({
              type: 'step_complete',
              stepId: id,
              patch: { status: 'completed', ...extra },
            });
            await read();
          }),
        writeLate: (rel, text) =>
          next(() => {
            const id = `s${++stepNo}`;
            const abs = path.join(ctx.projectPath, rel);
            const old = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
            put(rel, text);
            const diff = computeLineDiff(old ?? '', text, rel, old === null ? 'added' : 'modified');
            step({ id, target: rel, diff, kind: old === null ? 'write' : 'edit' });
            ctx.onEvent({ type: 'step_complete', stepId: id, patch: { status: 'completed' } });
          }),
        run: (fn) =>
          next(() => {
            const id = `s${++stepNo}`;
            step({ id, kind: 'command', verb: 'Run', target: 'something' });
            fn();
            ctx.onEvent({ type: 'step_complete', stepId: id, patch: { status: 'completed' } });
          }),
      });
      await chain;
      ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'done' });
    },
    ...opts.connector,
  });
  const manager = createTestSessionManager(ws, { codex: connector });
  mgr = manager;
  const project = await ws.store.createNewProject('demo');
  const root = project.path;
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  if (opts.git !== false) git('init', '-q', '-b', 'main');
  try {
    await run({
      ws,
      mgr: manager,
      root,
      git,
      file: (rel) => path.join(root, rel),
      read: (rel) => {
        const abs = path.join(root, rel);
        return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
      },
      turnNow: (sid, tid) => ws.store.getSessionTurns(sid).find((t) => t.id === tid)!,
      async turn(a, sessionId) {
        agent = a;
        const sent = sessionId
          ? await mgr.sendTurn(sessionId, { text: 'go', attachments: [] })
          : await mgr.createSessionAndSend({
              projectId: project.id,
              harnessId: 'codex',
              text: 'go',
            });
        const sid = sent.session.id;
        for (let i = 0; i < 400 && ws.store.getSession(sid)!.activeTurnId; i += 1) {
          await new Promise((r) => setTimeout(r, 10));
        }
        return { turn: ws.store.getSessionTurns(sid).at(-1)!, sessionId: sid };
      },
    });
  } finally {
    await manager.stopAllRunningWork();
    ws.cleanup();
  }
}

describe('Step 4: counting lines', () => {
  it('counts like a diff does', () => {
    assert.deepEqual(countLineChanges('', 'a\nb\n'), { additions: 2, deletions: 0 });
    assert.deepEqual(countLineChanges('a\nb\n', ''), { additions: 0, deletions: 2 });
    assert.deepEqual(countLineChanges('a\nb\nc\n', 'a\nX\nc\n'), { additions: 1, deletions: 1 });
    assert.deepEqual(countLineChanges('a\nb\nc\nd\n', 'b\nc\nx\nd\n'), {
      additions: 1,
      deletions: 1,
    });
    assert.deepEqual(countLineChanges('same\n', 'same\n'), { additions: 0, deletions: 0 });
    assert.deepEqual(countLineChanges('a\r\nb\r\n', 'a\nb\n'), { additions: 0, deletions: 0 });
  });

  it('agrees with a plain longest common subsequence on random text', () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let round = 0; round < 200; round += 1) {
      const make = () =>
        Array.from({ length: rnd(12) }, () => 'abcd'[rnd(4)])
          .map((l) => `${l}\n`)
          .join('');
      const a = make();
      const b = make();
      const d = computeLineDiff(a.replace(/\n$/, ''), b.replace(/\n$/, ''), 'f');
      assert.deepEqual(
        countLineChanges(a, b),
        { additions: d.additions, deletions: d.deletions },
        `${a}|${b}`,
      );
    }
  });

  it('reverses a diff only when it is certain where it belongs', () => {
    const d = computeLineDiff('one\ntwo', 'one\nTWO', 'f');
    assert.equal(reverseDiff(d, 'zero\none\nTWO\nend\n'), 'zero\none\ntwo\nend\n');
    assert.equal(reverseDiff(d, 'one\nTWO\none\nTWO\n'), null);
    assert.equal(reverseDiff(d, 'nothing alike\n'), null);
  });
});

describe('Step 4: changed files of a turn', () => {
  it('lists created, changed and deleted files, comparing before the turn with its end', () =>
    withProject(async ({ file, turn }) => {
      fs.writeFileSync(file('keep.txt'), 'a\nb\nc\n');
      fs.writeFileSync(file('old.txt'), 'x\ny\n');
      const { turn: t } = await turn(({ write }) => {
        write('keep.txt', 'a\nB\nc\n');
        write('keep.txt', 'a\nB\nc\nd\n');
        write('src/new.txt', '1\n2\n3\n', { kind: 'write' });
        write('old.txt', null, {
          diff: { path: 'old.txt', status: 'deleted', additions: 0, deletions: 2 },
        });
      });
      assert.deepEqual(t.filesChanged, [
        { path: 'keep.txt', status: 'modified', additions: 2, deletions: 1 },
        { path: 'src/new.txt', status: 'added', additions: 3, deletions: 0 },
        { path: 'old.txt', status: 'deleted', additions: 0, deletions: 2 },
      ]);
      assert.equal(t.canUndo, true);
    }));

  it('lists nothing when a turn changed nothing, or put everything back', () =>
    withProject(async ({ file, turn }) => {
      fs.writeFileSync(file('a.txt'), 'a\n');
      const { turn: t } = await turn(({ write }) => {
        write('a.txt', 'b\n');
        write('a.txt', 'a\n');
      });
      assert.equal(t.filesChanged, undefined);
      assert.equal(t.canUndo, false);
    }));

  it('never lists files Git ignores, files outside the project, denied edits or what a command wrote', () =>
    withProject(async ({ ws, file, turn, root }) => {
      fs.writeFileSync(file('.gitignore'), 'dist/\n');
      fs.writeFileSync(file('a.txt'), 'a\n');
      const { turn: t } = await turn(({ ctx, write, run }) => {
        write('dist/out.js', 'x\n', { kind: 'write' });
        write('../outside.txt', 'x\n', { kind: 'write' });
        write('.git/config2', 'x\n', { kind: 'write' });
        run(() => fs.writeFileSync(file('by-command.txt'), 'x\n'));
        ctx.onEvent({
          type: 'step_start',
          step: {
            id: 'denied',
            kind: 'edit',
            verb: 'Edit',
            target: 'a.txt',
            status: 'running',
            startedAt: '',
          },
        });
        ctx.onEvent({ type: 'step_complete', stepId: 'denied', patch: { status: 'denied' } });
        fs.writeFileSync(file('a.txt'), 'the user\n');
      });
      assert.equal(t.filesChanged, undefined);
      assert.ok(fs.existsSync(path.join(path.dirname(root), 'outside.txt')));
      void ws;
    }));

  it('works without Git, and for a file written before Sink heard of the step', () =>
    withProject(
      async ({ file, turn, read, mgr }) => {
        fs.writeFileSync(file('a.txt'), 'one\ntwo\nthree\n');
        const { turn: t, sessionId } = await turn(({ writeLate }) =>
          writeLate('a.txt', 'one\nTWO\nthree\n'),
        );
        assert.deepEqual(t.filesChanged, [
          { path: 'a.txt', status: 'modified', additions: 1, deletions: 1 },
        ]);
        await mgr.undoTurn(sessionId, t.id);
        assert.equal(read('a.txt'), 'one\ntwo\nthree\n');
      },
      { git: false },
    ));

  it('knows a new file written before Sink heard of the step, when Git says it was not there', () =>
    withProject(async ({ turn, read, mgr }) => {
      const { turn: t, sessionId } = await turn(({ writeLate }) => writeLate('n.txt', '1\n2\n'));
      assert.deepEqual(t.filesChanged, [
        { path: 'n.txt', status: 'added', additions: 2, deletions: 0 },
      ]);
      await mgr.undoTurn(sessionId, t.id);
      assert.equal(read('n.txt'), null);
    }));

  it('shows the files changed so far while the turn goes, and gives running turns to a new page', () =>
    withProject(async ({ ws, mgr, turn, file }) => {
      fs.writeFileSync(file('a.txt'), 'a\n');
      let seen: Turn['filesChanged'];
      let active = 0;
      await turn(async ({ write }) => {
        write('a.txt', 'b\n');
        await new Promise((r) => setTimeout(r, 150));
        seen = mgr.listActiveTurns()[0].filesChanged;
        active = mgr.listActiveTurns().length;
      });
      assert.deepEqual(seen, [{ path: 'a.txt', status: 'modified', additions: 1, deletions: 1 }]);
      assert.equal(active, 1);
      assert.equal(mgr.listActiveTurns().length, 0);
      assert.ok(
        ws.events.some((e) => e.type === 'turn_updated' && e.turn.filesChanged?.length === 1),
      );
    }));
});

describe('Step 4: Undo turn', () => {
  it('restores changed files, brings back deleted ones and removes created ones', () =>
    withProject(async ({ ws, file, turn, read, mgr, turnNow }) => {
      fs.writeFileSync(file('a.sh'), 'a\n', { mode: 0o755 });
      fs.mkdirSync(file('dir'));
      fs.writeFileSync(file('dir/old.txt'), 'old\n');
      const { turn: t, sessionId } = await turn(async ({ write }) => {
        await write('a.sh', 'b\n');
        await write('new.txt', 'n\n', { kind: 'write' });
        await write('dir/old.txt', null, {
          diff: { path: 'dir/old.txt', additions: 0, deletions: 1 },
        });
        fs.rmdirSync(file('dir'));
      });
      assert.deepEqual(await mgr.previewUndoTurn(sessionId, t.id), {
        files: [
          { name: 'a.sh', action: 'restore' },
          { name: 'new.txt', action: 'remove' },
          { name: 'dir/old.txt', action: 'bring back' },
        ],
        skippedFiles: [],
        branches: [],
        skippedBranches: [],
      });
      await mgr.undoTurn(sessionId, t.id);
      assert.equal(read('a.sh'), 'a\n');
      assert.equal(fs.statSync(file('a.sh')).mode & 0o777, 0o755);
      assert.equal(read('new.txt'), null);
      assert.equal(read('dir/old.txt'), 'old\n');
      const now = turnNow(sessionId, t.id);
      assert.equal(now.undone, true);
      assert.equal(now.canUndo, false);
      assert.deepEqual(now.undoSkipped, []);
      assert.ok(now.filesChanged!.every((f) => f.undone));
      assert.ok(ws.events.some((e) => e.type === 'turn_updated' && e.turn.undone));
      await assert.rejects(() => mgr.undoTurn(sessionId, t.id), /already undone/);
    }));

  it("never overwrites a file changed again, and keeps the user's edits from before the agent's", () =>
    withProject(async ({ file, turn, read, mgr, turnNow }) => {
      fs.writeFileSync(file('mine.txt'), 'a\n');
      fs.writeFileSync(file('later.txt'), 'a\n');
      fs.writeFileSync(file('between.txt'), 'a\n');
      const { turn: t, sessionId } = await turn(async ({ write }) => {
        fs.writeFileSync(file('mine.txt'), 'the user\na\n');
        await write('mine.txt', 'the user\nagent\n');
        await write('later.txt', 'b\n');
        await write('between.txt', 'b\n');
        fs.writeFileSync(file('between.txt'), 'the user\nb\n');
        await write('between.txt', 'the user\nb\nc\n');
      });
      fs.writeFileSync(file('later.txt'), 'the user\n');
      const res = await mgr.undoTurn(sessionId, t.id);
      assert.deepEqual(res.undone.files, [{ name: 'mine.txt', action: 'restore' }]);
      assert.equal(read('mine.txt'), 'the user\na\n');
      assert.equal(read('later.txt'), 'the user\n');
      assert.equal(read('between.txt'), 'the user\nb\nc\n');
      assert.deepEqual(turnNow(sessionId, t.id).undoSkipped, [
        { name: 'later.txt', reason: 'changed again since the turn' },
        { name: 'between.txt', reason: 'something else changed it during the turn' },
      ]);
    }));

  // Review M2, finding 2: an edit made after Undo looked at a file, before it changed it, is never overwritten or
  // deleted. Undo's own look is made to see the turn's end here, while the file on disk was already edited again.
  it('never overwrites or deletes a file edited between its check and its change', () =>
    withProject(async ({ file, turn, read, mgr, turnNow }) => {
      fs.writeFileSync(file('edited.txt'), 'a\n');
      const { turn: t, sessionId } = await turn(async ({ write }) => {
        await write('edited.txt', 'agent\n');
        await write('created.txt', 'agent\n');
      });
      fs.writeFileSync(file('edited.txt'), 'the user\n');
      fs.writeFileSync(file('created.txt'), 'the user\n');
      const seen: Record<string, string> = { 'edited.txt': 'agent\n', 'created.txt': 'agent\n' };
      const proto = ChangeTracker.prototype as unknown as {
        present: (projectPath: string, rel: string) => Promise<unknown>;
      };
      const real = proto.present;
      proto.present = async function (this: unknown, projectPath: string, rel: string) {
        if (rel in seen)
          return { hash: crypto.createHash('sha256').update(seen[rel]).digest('hex'), mode: 0o644 };
        return real.call(this, projectPath, rel);
      };
      try {
        await mgr.undoTurn(sessionId, t.id);
      } finally {
        proto.present = real;
      }
      assert.equal(read('edited.txt'), 'the user\n');
      assert.equal(read('created.txt'), 'the user\n');
      assert.deepEqual(
        turnNow(sessionId, t.id).undoSkipped?.map((x) => x.reason),
        ['changed again since the turn', 'changed again since the turn'],
      );
    }));

  it('skips a file a later turn changed, and can undo the later turn first', () =>
    withProject(async ({ file, turn, read, mgr }) => {
      fs.writeFileSync(file('a.txt'), 'v0\n');
      const one = await turn(({ write }) => write('a.txt', 'v1\n'));
      const two = await turn(({ write }) => write('a.txt', 'v2\n'), one.sessionId);
      const preview = await mgr.previewUndoTurn(one.sessionId, one.turn.id);
      assert.deepEqual(preview.skippedFiles, [
        { name: 'a.txt', reason: 'changed again since the turn' },
      ]);
      await mgr.undoTurn(one.sessionId, two.turn.id);
      assert.equal(read('a.txt'), 'v1\n');
      await mgr.undoTurn(one.sessionId, one.turn.id);
      assert.equal(read('a.txt'), 'v0\n');
    }));

  it('does not touch a file Git ignores by now, or one reached through a link out of the project', () =>
    withProject(async ({ ws, file, turn, read, mgr }) => {
      fs.writeFileSync(file('a.log'), 'a\n');
      fs.mkdirSync(file('d'));
      fs.writeFileSync(file('d/x.txt'), 'a\n');
      const { turn: t, sessionId } = await turn(({ write }) => {
        write('a.log', 'b\n');
        write('d/x.txt', 'b\n');
      });
      fs.writeFileSync(file('.gitignore'), '*.log\n');
      const outside = path.join(ws.rootDir, 'outside');
      fs.mkdirSync(outside);
      fs.writeFileSync(path.join(outside, 'x.txt'), 'b\n');
      fs.rmSync(file('d'), { recursive: true });
      fs.symlinkSync(outside, file('d'));
      await mgr.undoTurn(sessionId, t.id);
      assert.equal(read('a.log'), 'b\n');
      assert.equal(fs.readFileSync(path.join(outside, 'x.txt'), 'utf8'), 'b\n');
    }));

  it('is refused while the session works and in a read-only session', () =>
    withProject(async ({ ws, file, turn, mgr }) => {
      fs.writeFileSync(file('a.txt'), 'a\n');
      const { turn: t, sessionId } = await turn(({ write }) => write('a.txt', 'b\n'));
      let refused: unknown;
      await turn(async () => {
        refused = await mgr.undoTurn(sessionId, t.id).catch((e) => e);
      }, sessionId);
      assert.match(String(refused), /working/);
      ws.store.upsertSession({
        ...ws.store.getSession(sessionId)!,
        readOnly: true,
        readOnlyReason: 'Outside',
      });
      await assert.rejects(() => mgr.undoTurn(sessionId, t.id), /Outside/);
    }));

  it("uses the harness's own undo first, then reverses what that left", () => {
    let called = 0;
    return withProject(
      async ({ file, turn, read, mgr, turnNow }) => {
        fs.writeFileSync(file('a.txt'), 'a\n');
        fs.writeFileSync(file('b.txt'), 'a\n');
        const { turn: t, sessionId } = await turn(({ write }) => {
          write('a.txt', 'b\n');
          write('b.txt', 'b\n');
        });
        await mgr.undoTurn(sessionId, t.id);
        assert.equal(called, 1);
        assert.equal(read('a.txt'), 'a\n');
        assert.equal(read('b.txt'), 'a\n');
        assert.deepEqual(turnNow(sessionId, t.id).undoSkipped, []);
      },
      {
        connector: {
          async undoTurn({ projectPath }) {
            called += 1;
            fs.writeFileSync(path.join(projectPath, 'a.txt'), 'a\n');
          },
        },
      },
    );
  });

  it('keeps what is needed across a restart, and forgets it with the session', () =>
    withProject(async ({ ws, file, turn, read, mgr }) => {
      fs.writeFileSync(file('a.txt'), 'a\n');
      const { turn: t, sessionId } = await turn(({ write }) => write('a.txt', 'b\n'));
      const again = createTestSessionManager(ws, { codex: createMockConnector('codex') });
      await again.undoTurn(sessionId, t.id);
      assert.equal(read('a.txt'), 'a\n');
      const dir = path.join(ws.dataDir, 'changes', sessionId);
      assert.ok(fs.existsSync(dir));
      await mgr.deleteSession(sessionId);
      assert.equal(fs.existsSync(dir), false);
    }));
});

describe('Step 4: Undo turn and branches', () => {
  const commit = (s: Pick<Setup, 'git' | 'file'>, name: string, text: string) => {
    fs.writeFileSync(s.file(name), text);
    s.git('add', name);
    s.git('commit', '-qm', name);
  };

  it('puts a branch the turn moved back, without losing staged or other work', () =>
    withProject(async (s) => {
      commit(s, 'a.txt', 'a\n');
      const before = s.git('rev-parse', 'main');
      const { turn: t, sessionId } = await s.turn(({ write, run }) => {
        write('a.txt', 'b\n');
        run(() => s.git('commit', '-qam', 'agent'));
      });
      fs.writeFileSync(s.file('mine.txt'), 'mine\n');
      s.git('add', 'mine.txt');
      assert.notEqual(s.git('rev-parse', 'main'), before);
      const preview = await s.mgr.previewUndoTurn(sessionId, t.id);
      assert.deepEqual(preview.branches, [{ name: 'main', action: 'move back' }]);
      await s.mgr.undoTurn(sessionId, t.id);
      assert.equal(s.git('rev-parse', 'main'), before);
      assert.equal(s.read('a.txt'), 'a\n');
      assert.equal(s.git('status', '--porcelain'), 'A  mine.txt');
      const saved = JSON.parse(
        fs.readFileSync(path.join(s.ws.dataDir, 'changes', sessionId, 'turns.json'), 'utf8'),
      );
      assert.deepEqual(saved[0].branches, [], 'the branch record is gone once the turn is undone');
    }));

  it('skips a branch that moved again', () =>
    withProject(async (s) => {
      commit(s, 'a.txt', 'a\n');
      const { turn: t, sessionId } = await s.turn(({ run }) =>
        run(() => commit(s, 'b.txt', 'b\n')),
      );
      assert.equal(t.filesChanged, undefined);
      assert.equal(t.canUndo, true);
      commit(s, 'c.txt', 'c\n');
      const tip = s.git('rev-parse', 'main');
      const res = await s.mgr.undoTurn(sessionId, t.id);
      assert.deepEqual(res.undone.skippedBranches, [
        { name: 'main', reason: 'moved again since the turn' },
      ]);
      assert.equal(s.git('rev-parse', 'main'), tip);
    }));

  it('skips a branch whose commit from before the turn is gone', () =>
    withProject(async (s) => {
      commit(s, 'a.txt', 'a\n');
      s.git('branch', 'other');
      s.git('checkout', '-q', 'other');
      commit(s, 'x.txt', 'x\n');
      const old = s.git('rev-parse', 'other');
      s.git('checkout', '-q', 'main');
      const { turn: t, sessionId } = await s.turn(({ run }) =>
        run(() => void s.git('branch', '-f', 'other', 'main')),
      );
      s.git('reflog', 'expire', '--expire=now', '--all');
      s.git('prune', '--expire=now');
      assert.throws(() => s.git('cat-file', '-e', old));
      const preview = await s.mgr.previewUndoTurn(sessionId, t.id);
      assert.deepEqual(preview.skippedBranches, [
        { name: 'other', reason: 'its commit from before the turn no longer exists' },
      ]);
    }));

  it('does not credit a branch that moved while another session worked there, or without a command', () =>
    withProject(async (s) => {
      commit(s, 'a.txt', 'a\n');
      const { turn: t } = await s.turn(({ write }) => {
        write('b.txt', 'b\n', { kind: 'write' });
        commit(s, 'user.txt', 'by the user\n');
      });
      const record = JSON.parse(
        fs.readFileSync(path.join(s.ws.dataDir, 'changes', t.sessionId, 'turns.json'), 'utf8'),
      );
      assert.deepEqual(record[0].branches, []);
    }));
});

describe('Step 4: the Changed Files Panel', () => {
  it("lists every file the session's agents changed, compared with the file on disk now", () =>
    withProject(async ({ file, turn, mgr }) => {
      fs.writeFileSync(file('a.txt'), '1\n2\n');
      fs.writeFileSync(file('gone.txt'), 'x\n');
      const one = await turn(({ write }) => {
        write('a.txt', '1\n2\n3\n');
        write('new.txt', 'n\n', { kind: 'write' });
      });
      await turn(({ write }) => {
        write('a.txt', '1\n2\n3\n4\n');
        write('gone.txt', null, { diff: { path: 'gone.txt', additions: 0, deletions: 1 } });
      }, one.sessionId);
      fs.writeFileSync(file('a.txt'), '1\n2\n3\n4\n5\n');
      fs.writeFileSync(file('user.txt'), 'not the agent\n');
      const { changes } = mgr;
      assert.deepEqual(await changes.changedFiles(one.sessionId), [
        { path: 'a.txt', status: 'modified' },
        { path: 'new.txt', status: 'added' },
        { path: 'gone.txt', status: 'deleted' },
      ]);
      assert.deepEqual(
        await changes.changedFileCounts(one.sessionId, ['a.txt', 'gone.txt', 'nope']),
        {
          'a.txt': { additions: 3, deletions: 0 },
          'gone.txt': { additions: 0, deletions: 1 },
        },
      );
      assert.equal(changes.fileVersions(one.sessionId, 'gone.txt')!.after!.toString(), 'x\n');
      fs.writeFileSync(file('.gitignore'), 'new.txt\n');
      assert.deepEqual(
        (await changes.changedFiles(one.sessionId)).map((f) => f.path),
        ['a.txt', 'gone.txt'],
      );
    }));

  it('leaves out a file whose every change was undone', () =>
    withProject(async ({ file, turn, mgr }) => {
      fs.writeFileSync(file('a.txt'), 'a\n');
      const { turn: t, sessionId } = await turn(({ write }) => write('a.txt', 'b\n'));
      await mgr.undoTurn(sessionId, t.id);
      assert.deepEqual(await mgr.changes.changedFiles(sessionId), []);
    }));
});
