// The workspace service in its own box (docs/WORK/M4-PLAN.md): Sink connects to it, doesn't start it. A real service
// runs here as Docker would run it: apart from Sink, so it and its programs go on when Sink goes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { RemoteWorkspace } from '../src/workspace/remote.js';
import { processAlive as alive } from './test-helpers.js';
import { killSink, PROGRAM_ENV as ENV, WorkspaceBox } from './workspace-box.js';

/** The kernel takes a process out of its group a moment before it counts as ended: that moment, no longer. */
async function justEnded(pid: number): Promise<boolean> {
  for (let i = 0; i < 25 && alive(pid); i += 1) await new Promise((r) => setTimeout(r, 10));
  return !alive(pid);
}

async function until(what: string, check: () => boolean): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail(`never happened: ${what}`);
}

describe('A Workspace in its own box', () => {
  let tmp: string;
  let box: WorkspaceBox;

  const sleeper = (sink: RemoteWorkspace) =>
    sink.client.start({ command: 'sleep', args: ['300'], cwd: tmp, env: ENV });

  before(async () => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sink-remote-')));
    fs.mkdirSync(path.join(tmp, 'projects'));
    box = await WorkspaceBox.make(tmp);
  });
  after(async () => {
    await box.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('waits for a Workspace that comes later, and says once why it is not there', async () => {
    box.log.length = 0;
    const sink = box.connect();
    try {
      await assert.rejects(sink.ready(300), /did not come back/);
      assert.match(sink.problem ?? '', /Workspace not reachable/);
      assert.equal(box.log.filter((l) => l.includes('not reachable')).length, 1);
      box.start();
      await sink.ready(20_000);
      assert.equal(sink.problem, null);
      assert.ok(box.log.some((l) => l.startsWith('warn:') && /build ours.*build theirs/.test(l)));
    } finally {
      await sink.stop();
    }
  });

  it('ends what an earlier Sink left before anything new starts, but not what is kept', async () => {
    const earlier = box.connect();
    await earlier.ready(20_000);
    const left = await sleeper(earlier);
    const kept = await sleeper(earlier);
    // The earlier Sink was killed: it could stop nothing.
    killSink(earlier);
    assert.ok(alive(left.pid) && alive(kept.pid));

    const next = box.connect({ keep: () => new Set([kept.id]) });
    await next.ready(20_000);
    assert.ok(await justEnded(left.pid), 'ended before Sink says the Workspace is ready');
    assert.ok(alive(kept.pid));

    // Only the first time: a program of this Sink is safe when the connection drops and comes back.
    const own = await sleeper(next);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.ok(alive(own.pid));

    await next.stop(new Set([kept.id]));
    assert.ok(await justEnded(own.pid), "Sink's own programs end with it");
    assert.ok(alive(kept.pid), 'what the next Sink picks up goes on');

    const last = box.connect();
    await last.ready(20_000);
    assert.ok(await justEnded(kept.pid));
    await last.stop();
  });

  it('notices the Workspace going and coming back', async () => {
    const sink = box.connect();
    await sink.ready(20_000);
    await box.stop();
    await until('Sink notices', () => sink.problem !== null);
    box.start();
    await sink.ready(20_000);
    assert.equal(sink.problem, null);
    await sink.stop();
  });

  it('is not ready with a wrong token or folders the Workspace lacks, and stopping ends the wait', async () => {
    const stranger = box.connect({ token: 'x'.repeat(64) });
    await assert.rejects(stranger.ready(500));
    assert.ok(stranger.problem);
    const wait = stranger.ready(20_000);
    await stranger.stop();
    await assert.rejects(wait, /stopping/);

    const other = box.connect({ roots: ['/somewhere/else'] });
    await assert.rejects(other.ready(500));
    assert.match(other.problem ?? '', /doesn't work in \/somewhere\/else/);
    await other.stop();
  });
});
