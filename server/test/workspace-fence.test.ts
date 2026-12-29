import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fileCallsOnWorkspace, usesFileFunctions } from './workspace-fence.js';

// Review M2, finding 6: the fence that keeps Core's file functions out of the Workspace recognized only some names
// on one line. These are the ways around it the review named, and a few that must stay allowed.

const flagged = (code: string) => fileCallsOnWorkspace(code).length;

describe('Fence 6 sees a Workspace path however the call is written', () => {
  it('a file function under another name', () => {
    assert.equal(
      flagged(`import { readFileSync as rd } from 'node:fs';
        rd(path.join(config.projectsDir, 'x'));`),
      1,
    );
    assert.equal(
      flagged(`import * as files from 'fs';
        await files.promises.readFile(getPiAgentDir(dataDir));`),
      1,
    );
    assert.equal(
      flagged(`import { promises as disk } from 'node:fs';
        await disk.rm(worktreePath, { recursive: true });`),
      1,
    );
    assert.equal(
      flagged(`const { statSync } = await import('node:fs');
        statSync(projectPath);`),
      1,
    );
    assert.equal(
      flagged(`const nodeFs = require('fs');
        nodeFs.mkdirSync(config.harnessesDir);`),
      1,
    );
  });

  it('a path worked out first, through several steps', () => {
    assert.equal(
      flagged(`import fs from 'node:fs';
        function f() {
          const base = config.projectsDir;
          const project = path.join(base, 'a');
          const file = path.join(project, 'b.txt');
          fs.writeFileSync(file, '');
        }`),
      1,
    );
    assert.equal(
      flagged(`import fs from 'node:fs';
        for (const root of workspaceRoots(config)) fs.mkdirSync(root, { recursive: true });`),
      1,
    );
    assert.equal(
      flagged(`async function size() {
          const modules = path.join(config.harnessesDir, 'node_modules');
          return runSinkToolAsync('du', ['-sk', modules]);
        }`),
      1,
    );
  });

  it('a call split across lines', () => {
    assert.equal(
      flagged(`import fs from 'node:fs';
        fs.rmSync(
          path.join(
            getWorktreesRoot(dataDir),
            'x',
          ),
          { force: true },
        );`),
      1,
    );
  });

  it("leaves Sink's own files alone", () => {
    // Sink's data folder, its own code's folder, and a parameter that only shares a name with a Workspace path.
    assert.equal(
      flagged(`import fs from 'node:fs';
        const dir = config.projectsDir;
        fs.readFileSync(path.join(dataDir, 'settings.json'));
        fs.existsSync(path.resolve(process.cwd(), 'web/dist'));
        function folderBytes(dir: string) { return fs.statSync(dir).size; }
        client.list(dir);`),
      0,
    );
    // The same name in another block is another value.
    assert.equal(
      flagged(`import fs from 'node:fs';
        if (ready) {
          const file = path.join(config.projectsDir, 'a');
          await client.read(file);
        }
        const file = path.join(dataDir, 'turns.json');
        fs.readFileSync(file);`),
      0,
    );
  });

  it('finds every way of getting at node:fs, but not a type-only import', () => {
    assert.ok(usesFileFunctions(`import fs from 'node:fs';`));
    assert.ok(usesFileFunctions(`import { readFile } from 'fs/promises';`));
    assert.ok(usesFileFunctions(`const fs = require('fs');`));
    assert.ok(usesFileFunctions(`const fs = await import('node:fs');`));
    assert.ok(!usesFileFunctions(`import type { Stats } from 'node:fs';`));
    assert.ok(!usesFileFunctions(`// import fs from 'node:fs'`));
  });
});
