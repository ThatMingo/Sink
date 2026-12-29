import assert from 'node:assert/strict';
import { it } from 'node:test';
import { versionText } from '../src/lib/version-text';

const a = '1a2b3c4d5e6f';
const b = '9f8e7d6c5b4a';
const sinkVersion = '1.4.0';

it('says only the number for a release, and the build for anything else', () => {
  const same = { sinkVersion, build: a, workspaceBuild: a };
  assert.equal(versionText({ ...same, released: true }), '1.4.0');
  assert.equal(versionText({ ...same, released: false }), '1.4.0 (build 1a2b3c4)');
  assert.equal(
    versionText({ sinkVersion, released: false, build: null, workspaceBuild: 'dev' }),
    '1.4.0 (a development copy)',
  );
});

it('names both boxes when they differ, also in a release', () => {
  for (const released of [true, false])
    assert.equal(
      versionText({ sinkVersion, released, build: a, workspaceBuild: b }),
      '1.4.0. Sink: 1a2b3c4. Workspace: 9f8e7d6. They differ: update both to the same version.',
    );
});

it('says when the agents’ box hasn’t answered yet', () => {
  const waiting = { sinkVersion, build: a, workspaceBuild: null };
  assert.equal(
    versionText({ ...waiting, released: true }),
    '1.4.0. Workspace: it hasn’t answered yet.',
  );
  assert.equal(
    versionText({ ...waiting, released: false }),
    '1.4.0 (build 1a2b3c4). Workspace: it hasn’t answered yet.',
  );
});
