// The Git Panel's buttons through their web addresses. Until 2026-12-27 no unit test noticed that Discard could delete a
// file it should bring back: the tests called the part behind the address only, which is told what kind of file it is.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { GitStatusResponse } from '@sink/shared';
import { runGit } from '../src/git.js';
import { withSinkServer, type SinkOnTheWeb } from './sink-server.js';

/** A project with `kept.txt` and `other.txt` committed. */
async function repository(sink: SinkOnTheWeb) {
  const { project, call } = sink;
  const git = (button: string, body: object = {}, status?: number) =>
    call('POST', `/projects/${project.id}/git/${button}`, body, status);
  const file = (name: string) => path.join(project.path, name);
  await git('init');
  await runGit(project.path, ['config', 'user.name', 'Test']);
  await runGit(project.path, ['config', 'user.email', 'test@example.com']);
  await runGit(project.path, ['config', 'commit.gpgsign', 'false']);
  fs.writeFileSync(file('kept.txt'), 'as committed\n');
  fs.writeFileSync(file('other.txt'), 'other\n');
  await git('stage', { all: true });
  await git('commit', { message: 'first' });
  /** What Git itself says, one line per changed file. */
  const changes = async () =>
    String((await runGit(project.path, ['status', '--porcelain'])).stdout)
      .split('\n')
      .filter(Boolean);
  return { git, file, changes };
}

describe('The Git Panel, through its web addresses', () => {
  it('Discard brings a changed or deleted file back, deletes only a new one, and leaves every other file alone', () =>
    withSinkServer({}, async (sink) => {
      const { git, file, changes } = await repository(sink);
      fs.writeFileSync(file('kept.txt'), 'changed\n');
      fs.writeFileSync(file('other.txt'), 'changed too\n');
      fs.writeFileSync(file('new.txt'), 'new\n');
      fs.writeFileSync(file('new-2.txt'), 'new\n');
      assert.deepEqual(await changes(), [
        ' M kept.txt',
        ' M other.txt',
        '?? new-2.txt',
        '?? new.txt',
      ]);

      await git('discard', { repoPath: 'kept.txt', untracked: false });
      assert.equal(fs.readFileSync(file('kept.txt'), 'utf8'), 'as committed\n');
      await git('discard', { repoPath: 'new.txt', untracked: true });
      assert.equal(fs.existsSync(file('new.txt')), false);
      assert.deepEqual(await changes(), [' M other.txt', '?? new-2.txt']);

      fs.rmSync(file('kept.txt'));
      await git('discard', { repoPath: 'kept.txt' });
      assert.equal(fs.readFileSync(file('kept.txt'), 'utf8'), 'as committed\n');

      await git('discard', { repoPath: '../outside.txt', untracked: true }, 400);
      await git('discard', {}, 400);
      assert.deepEqual(await changes(), [' M other.txt', '?? new-2.txt']);
    }));

  it('Stage, Unstage and Commit take the files that were asked for, and no others', () =>
    withSinkServer({}, async (sink) => {
      const { git, file, changes } = await repository(sink);
      fs.writeFileSync(file('kept.txt'), 'changed\n');
      fs.writeFileSync(file('other.txt'), 'changed too\n');
      await git('stage', { all: true });
      assert.deepEqual(await changes(), ['M  kept.txt', 'M  other.txt']);
      await git('unstage', { paths: ['other.txt'] });
      assert.deepEqual(await changes(), ['M  kept.txt', ' M other.txt']);
      await git('unstage', { all: true });
      assert.deepEqual(await changes(), [' M kept.txt', ' M other.txt']);
      await git('stage', { paths: ['kept.txt'] });
      await git('commit', { message: 'only one' });
      assert.deepEqual(await changes(), [' M other.txt']);
      const { project, call } = sink;
      const { commits } = await call('GET', `/projects/${project.id}/git/history`);
      assert.equal(commits[0].subject, 'only one');
      const status: GitStatusResponse = await call('GET', `/projects/${project.id}/git/status`);
      assert.equal(status.isRepo, true);
    }));
});
