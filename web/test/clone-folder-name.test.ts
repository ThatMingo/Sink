import assert from 'node:assert/strict';
import test from 'node:test';
import { cloneFolderName } from '../src/lib/clone-folder-name.js';

test('the folder name follows the address, as Git itself names it', () => {
  for (const [address, name] of [
    ['https://github.com/user/My-Repo.git', 'My-Repo'],
    ['https://github.com/user/repo/', 'repo'],
    ['  https://github.com/user/repo  ', 'repo'],
    ['git@github.com:user/repo.git', 'repo'],
    ['git@example.com:repo.git', 'repo'],
    ['', ''],
  ])
    assert.equal(cloneFolderName(address!), name);
});
