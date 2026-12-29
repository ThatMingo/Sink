import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { LocalWorkspace } from '../src/workspace/local.js';

// Review M2, finding 6: Sink made every Workspace folder itself before starting the workspace service, so Core
// touched the Workspace's files at its start, and a folder it couldn't make stopped Sink's own start before any
// retry. Now the service makes its folders, and a folder it can't make fails only the service's start, which Sink
// tries again.

async function until(test: () => boolean, ms: number, what: string): Promise<void> {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe("The workspace service makes its own folders; Sink doesn't", () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sink-ws-folders-')));
  const started: LocalWorkspace[] = [];
  after(async () => {
    for (const local of started) await local.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('makes missing folders in the service, not in Sink', async () => {
    const roots = [path.join(tmp, 'a', 'projects'), path.join(tmp, 'b', 'home')];
    const local = LocalWorkspace.begin({ roots, build: 'test', onLog: () => {} });
    started.push(local);
    // Sink only asked: nothing is made before the service runs.
    assert.ok(
      roots.every((root) => !fs.existsSync(root)),
      'Sink made a folder itself',
    );
    await local.ready(30_000);
    for (const root of roots) assert.ok(fs.statSync(root).isDirectory(), root);
    assert.deepEqual((await local.client.hello()).roots, roots);
  });

  it("a folder that can't be made fails the service's start with the reason, and Sink tries again", async () => {
    const blocker = path.join(tmp, 'blocker');
    fs.writeFileSync(blocker, 'a file where a folder should go');
    const root = path.join(blocker, 'projects');
    const logs: string[] = [];
    let local: LocalWorkspace | undefined;
    assert.doesNotThrow(() => {
      local = LocalWorkspace.begin({
        roots: [root],
        build: 'test',
        restartDelaysMs: [100],
        onLog: (_level, message) => logs.push(message),
      });
    });
    started.push(local!);
    await until(() => /Can't prepare the folder/.test(local!.problem ?? ''), 30_000, 'the reason');
    assert.match(local!.problem!, new RegExp(root.replace(/[/\\.]/g, '\\$&')));

    // Once the folder can be made, the next try works.
    fs.rmSync(blocker);
    await local!.ready(30_000);
    assert.ok(fs.statSync(root).isDirectory());
    assert.ok(logs.some((m) => m.includes("Can't prepare the folder")));
  });
});
