import assert from 'node:assert/strict';
import { it } from 'node:test';
import { versionText } from '../src/lib/version-text';

it('says which version and build runs, and names both boxes when they differ', () => {
  const a = '1a2b3c4d5e6f';
  const sinkVersion = '1.4.0';
  assert.equal(versionText({ sinkVersion, build: a, workspaceBuild: a }), '1.4.0 (build 1a2b3c4)');
  assert.equal(
    versionText({ sinkVersion, build: a, workspaceBuild: '9f8e7d6c5b4a' }),
    '1.4.0. Sink: 1a2b3c4. Workspace: 9f8e7d6. They differ: update both to the same version.',
  );
  assert.equal(
    versionText({ sinkVersion, build: a, workspaceBuild: null }),
    '1.4.0 (build 1a2b3c4). Workspace: it hasn’t answered yet.',
  );
  assert.equal(
    versionText({ sinkVersion, build: null, workspaceBuild: 'dev' }),
    '1.4.0 (a development copy)',
  );
});
