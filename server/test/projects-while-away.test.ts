import assert from 'node:assert/strict';
import fs from 'node:fs';
import { it } from 'node:test';
import { WorkspaceCallError } from '../src/workspace/errors.js';
import { setWorkspaceHost, workspaceHost, type WorkspaceHost } from '../src/workspace/host.js';
import { createTestWorkspace } from './test-helpers.js';

// Restart Workspace (M5 part 2): while the agents' box was away, Sink called every project folder missing.

it('a project folder is not called missing because the Workspace is away', async () => {
  const ws = createTestWorkspace();
  const here = await workspaceHost();
  try {
    const project = await ws.store.createNewProject('stays');
    const down = async (): Promise<never> => {
      throw new WorkspaceCallError('workspace_down', 'Workspace not reachable');
    };
    const silent = async (): Promise<never> => {
      throw new WorkspaceCallError('timed_out', 'The Workspace didn’t answer');
    };
    const away: WorkspaceHost[] = [
      { client: here.client, roots: here.roots, problem: 'away', ready: down },
      // It froze a moment ago: Sink still thinks it is there.
      {
        client: { realpaths: silent, stat: silent } as unknown as WorkspaceHost['client'],
        roots: here.roots,
        problem: null,
        ready: async () => {},
      },
    ];
    for (const host of away) {
      setWorkspaceHost(host);
      await ws.store.refreshProjectFolders();
      assert.ok(!ws.store.getProject(project.id)!.missing);
      await assert.rejects(ws.store.assertValidProjectPath(project.path), WorkspaceCallError);
    }
    setWorkspaceHost(here);
    fs.rmSync(project.path, { recursive: true });
    await ws.store.refreshProjectFolders();
    assert.equal(ws.store.getProject(project.id)!.missing, true, 'one that is gone still is');
    setWorkspaceHost(away[0]!);
    await ws.store.refreshProjectFolders();
    assert.equal(ws.store.getProject(project.id)!.missing, true, 'and stays so');
  } finally {
    setWorkspaceHost(here);
    fs.rmSync(ws.rootDir, { recursive: true, force: true });
  }
});
