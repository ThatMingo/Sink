import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  ProjectFsWatchManager,
  copyProjectEntries,
  createProjectEntry,
  deleteProjectEntries,
  findProjectFiles,
  getVisibleGitMarks,
  listProjectDirectory,
  moveProjectEntries,
  renameProjectEntry,
  saveUploadedProjectFiles,
} from '../src/file-explorer.js';
import { ProjectFiles, copyName } from '../src/project-files.js';
import { runGit } from '../src/git.js';

function makeTempProject(): { dir: string; outsideDir: string; cleanup: () => void } {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-fe-'));
  const dir = path.join(base, 'proj');
  const outsideDir = path.join(base, 'outside');
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  return {
    dir,
    outsideDir,
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

describe('Step 5: File Explorer server', () => {
  it('blocks path traversal and symlinks escaping the project folder', async () => {
    const { dir, outsideDir, cleanup } = makeTempProject();
    try {
      fs.writeFileSync(path.join(outsideDir, 'secret.txt'), 'nope');
      fs.symlinkSync(outsideDir, path.join(dir, 'escape-link'));
      fs.symlinkSync(path.join(outsideDir, 'secret.txt'), path.join(dir, 'secret-link'));
      const files = await ProjectFiles.open(dir);

      assert.throws(() => files.path('../outside/secret.txt'), { statusCode: 400 });
      assert.throws(() => files.path('foo\0bar'), { statusCode: 400 });
      // The workspace service refuses what leads out of the project, links resolved.
      const outside = { statusCode: 403, message: 'Path resolves outside project folder' };
      await assert.rejects(listProjectDirectory(dir, 'escape-link', true), outside);
      await assert.rejects(listProjectDirectory(dir, 'escape-link/', true), outside);
      await assert.rejects(createProjectEntry(dir, 'escape-link', 'x.txt', 'file'), outside);
      await assert.rejects(copyProjectEntries(dir, ['README.md'], 'escape-link'), {
        statusCode: 403,
      });
      await assert.rejects(
        saveUploadedProjectFiles(dir, 'escape-link', [
          { originalName: 'x.txt', buffer: Buffer.from('x') },
        ]),
        outside,
      );
      await assert.rejects(files.write(files.path('escape-link/new.txt'), 'x'), outside);
      assert.equal(fs.existsSync(path.join(outsideDir, 'x.txt')), false);
      assert.equal(fs.existsSync(path.join(outsideDir, 'new.txt')), false);
      // The links themselves are inside: they can be renamed and deleted, and what they lead to stays.
      await renameProjectEntry(dir, 'secret-link', 'renamed-link');
      await deleteProjectEntries(dir, ['renamed-link', 'escape-link']);
      assert.equal(fs.readFileSync(path.join(outsideDir, 'secret.txt'), 'utf8'), 'nope');
      // The project folder itself can't be deleted.
      await assert.rejects(files.delete(files.path('', { allowRoot: true })));
      assert.ok(fs.existsSync(dir));
    } finally {
      cleanup();
    }
  });

  it('says plainly when the project folder is gone', async () => {
    const { dir, cleanup } = makeTempProject();
    try {
      fs.rmSync(dir, { recursive: true });
      await assert.rejects(listProjectDirectory(dir, '', true), {
        statusCode: 404,
        message: 'Project folder does not exist on disk',
      });
    } finally {
      cleanup();
    }
  });

  it('lists directories lazily, filters hidden files, marks Git-ignored entries, and finds skipping ignored folders', async () => {
    const { dir, cleanup } = makeTempProject();
    try {
      await runGit(dir, ['init']);
      fs.writeFileSync(path.join(dir, '.gitignore'), 'dist/\n*.log\n');
      fs.writeFileSync(path.join(dir, '.env'), 'A=1');
      fs.mkdirSync(path.join(dir, 'src/components'), { recursive: true });
      fs.mkdirSync(path.join(dir, 'dist'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'src/components/Nav.tsx'), 'export const Nav = 1;');
      fs.writeFileSync(path.join(dir, 'dist/Nav.js'), 'ignored');
      fs.writeFileSync(path.join(dir, 'debug.log'), 'ignored');
      fs.writeFileSync(path.join(dir, 'README.md'), '# hi');

      const withHidden = await listProjectDirectory(dir, '', true);
      const names = withHidden.entries.map((e) => e.name);
      // Folders first, then files
      assert.ok(names.indexOf('src') < names.indexOf('README.md'));
      assert.ok(names.includes('.env'));
      assert.equal(withHidden.entries.find((e) => e.name === 'dist')?.isIgnored, true);
      assert.equal(withHidden.entries.find((e) => e.name === 'debug.log')?.isIgnored, true);
      assert.equal(withHidden.entries.find((e) => e.name === 'README.md')?.isIgnored, false);

      const noHidden = await listProjectDirectory(dir, '', false);
      assert.equal(
        noHidden.entries.some((e) => e.name.startsWith('.')),
        false,
      );

      // Find skips Git-ignored dist/ folder
      const found = await findProjectFiles(dir, 'nav', true);
      assert.deepEqual(found.paths, ['src/components/Nav.tsx']);
    } finally {
      cleanup();
    }
  });

  it('creates, renames, duplicates, moves, uploads, and deletes without ever overwriting on collision', async () => {
    const { dir, cleanup } = makeTempProject();
    try {
      await createProjectEntry(dir, '', 'src', 'folder');
      await createProjectEntry(dir, 'src', 'app.ts', 'file');
      await assert.rejects(createProjectEntry(dir, 'src', 'app.ts', 'file'), {
        statusCode: 409,
        message: '"app.ts" already exists',
      });
      fs.writeFileSync(path.join(dir, 'src/app.ts'), 'original');

      // Duplicate adds "copy", then "copy 2"
      const c1 = await copyProjectEntries(dir, ['src/app.ts'], 'src');
      assert.equal(c1[0].to, 'src/app copy.ts');
      const c2 = await copyProjectEntries(dir, ['src/app.ts'], 'src');
      assert.equal(c2[0].to, 'src/app copy 2.ts');
      assert.equal(fs.readFileSync(path.join(dir, 'src/app.ts'), 'utf8'), 'original');

      // Dotfiles preserve leading dot when adding "copy"
      fs.writeFileSync(path.join(dir, '.env'), 'k=1');
      assert.equal(
        copyName((n) => n === '.env', '.env'),
        '.env copy',
      );
      const top = await copyProjectEntries(dir, ['.env'], '');
      assert.equal(top[0].to, '.env copy');

      // Rename
      const renamed = await renameProjectEntry(dir, 'src/app copy 2.ts', 'renamed.ts');
      assert.equal(renamed.newPath, 'src/renamed.ts');
      assert.ok(fs.existsSync(path.join(dir, 'src/renamed.ts')));

      // Move refuses moving folder into itself
      await assert.rejects(moveProjectEntries(dir, ['src'], 'src'), { statusCode: 400 });
      await assert.rejects(renameProjectEntry(dir, 'src/renamed.ts', 'app.ts'), {
        statusCode: 409,
        message: '"app.ts" already exists',
      });
      // Moving into a folder where the name is taken adds "copy".
      fs.mkdirSync(path.join(dir, 'lib'));
      fs.writeFileSync(path.join(dir, 'lib/app.ts'), 'lib');
      const moved = await moveProjectEntries(dir, ['lib/app.ts'], 'src');
      assert.deepEqual(moved, [{ from: 'lib/app.ts', to: 'src/app copy 2.ts' }]);
      assert.equal(fs.readFileSync(path.join(dir, 'src/app copy 2.ts'), 'utf8'), 'lib');

      // Upload never overwrites existing file
      const uploaded = await saveUploadedProjectFiles(dir, 'src', [
        { originalName: 'app.ts', buffer: Buffer.from('uploaded') },
      ]);
      assert.equal(uploaded[0].path, 'src/app copy 3.ts');
      assert.equal(fs.readFileSync(path.join(dir, 'src/app.ts'), 'utf8'), 'original');

      // Delete
      const deleted = await deleteProjectEntries(dir, ['src/renamed.ts']);
      assert.deepEqual(deleted, ['src/renamed.ts']);
      assert.equal(fs.existsSync(path.join(dir, 'src/renamed.ts')), false);
    } finally {
      cleanup();
    }
  });

  it('computes Git marks only for requested visible paths', async () => {
    const { dir, cleanup } = makeTempProject();
    try {
      await runGit(dir, ['init']);
      await runGit(dir, ['config', 'user.email', 'test@example.com']);
      await runGit(dir, ['config', 'user.name', 'Test']);
      fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'src/a.ts'), 'v1\n');
      fs.writeFileSync(path.join(dir, 'src/hidden-from-view.ts'), 'v1\n');
      await runGit(dir, ['add', '.']);
      await runGit(dir, ['commit', '-m', 'init']);

      fs.writeFileSync(path.join(dir, 'src/a.ts'), 'v2\n');
      fs.writeFileSync(path.join(dir, 'src/hidden-from-view.ts'), 'v2\n');
      fs.writeFileSync(path.join(dir, 'src/new.ts'), 'hi\n');

      const marks = await getVisibleGitMarks(dir, ['src', 'src/a.ts', 'src/new.ts']);
      assert.equal(marks.git['src/a.ts'], 'M');
      assert.equal(marks.git['src/new.ts'], 'U');
      assert.equal('src/hidden-from-view.ts' in marks.git, false);
      assert.deepEqual(marks.dirtyDirs, ['src']);
    } finally {
      cleanup();
    }
  });

  it('watches a project only while a client has File Explorer shown and closes when detached', async () => {
    const { dir, cleanup } = makeTempProject();
    const events: Array<{ projectId: string; paths: string[] }> = [];
    const manager = new ProjectFsWatchManager({
      resolveProjectPath: (pid) => (pid === 'p1' ? dir : null),
      onChanged: (projectId, paths) => events.push({ projectId, paths }),
    });
    try {
      assert.equal(manager.getActiveWatcherCount(), 0);
      manager.setClientWatch('c1', 'p1');
      assert.equal(manager.getActiveWatcherCount(), 1);
      manager.setClientWatch('c2', 'p1');
      assert.equal(manager.getActiveWatcherCount(), 1);

      // The watch starts in the workspace service a moment later: a change made once it runs is told.
      const deadline = Date.now() + 5000;
      for (
        let round = 0;
        !events.some((e) => e.projectId === 'p1') && Date.now() < deadline;
        round += 1
      ) {
        fs.writeFileSync(path.join(dir, 'hello.txt'), `world ${round}`);
        await new Promise((r) => setTimeout(r, 200));
      }
      assert.ok(events.some((e) => e.projectId === 'p1'));

      manager.removeClient('c1');
      assert.equal(manager.getActiveWatcherCount(), 1);
      manager.setClientWatch('c2', null);
      assert.equal(manager.getActiveWatcherCount(), 0);
    } finally {
      manager.closeAll();
      cleanup();
    }
  });
});
