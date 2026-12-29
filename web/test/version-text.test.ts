import assert from 'node:assert/strict';
import { it } from 'node:test';
import { versionText } from '../src/lib/version-text';

it('says which version runs in both boxes, and when they differ', () => {
  const a = '1a2b3c4d5e6f';
  const sinkVersion = '1.4.0';
  assert.equal(
    versionText({ sinkVersion, build: a, workspaceBuild: a }),
    '1.4.0. Sink: 1a2b3c4. Workspace: 1a2b3c4.',
  );
  assert.match(
    versionText({ sinkVersion, build: a, workspaceBuild: '9f8e7d6c5b4a' }),
    /9f8e7d6\. They differ/,
  );
  assert.match(versionText({ sinkVersion, build: a, workspaceBuild: null }), /hasn’t answered yet/);
  assert.equal(
    versionText({ sinkVersion, build: null, workspaceBuild: 'dev' }),
    '1.4.0. Sink: a development copy. Workspace: a development copy.',
  );
});
