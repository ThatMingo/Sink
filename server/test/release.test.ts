import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { SINK_REPOSITORY, UPDATE_COMMAND } from '@sink/shared';
import { isHigher, notesOf, whyNot, whyNotImage } from '../../.github/ci/release.mjs';

const read = (file: string) => fs.readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

const changelog =
  '# Changes\n\n## 1.10.0\n\n- New.\n\n### Fixed\n\n- A fault.\n\n## 1.9.0\n\n- Old.\n';

describe('A release', () => {
  it('has a number and notes ready in the repository', () => {
    const { version } = JSON.parse(read('package.json')) as { version: string };
    assert.equal(whyNot({ version, changelog: read('CHANGELOG.md'), released: [] }), null);
    const lock = JSON.parse(read('package-lock.json')) as { version: string };
    assert.equal(lock.version, version, 'package-lock.json: use npm version (docs/RELEASES.md)');
  });

  it('takes its notes from its own part of CHANGELOG.md', () => {
    assert.equal(notesOf(changelog, '1.10.0'), '- New.\n\n### Fixed\n\n- A fault.');
    assert.equal(notesOf(changelog, '1.9.0'), '- Old.');
    assert.equal(notesOf(changelog, '1.1'), null);
    assert.equal(notesOf('## 2.0.0\n\n## 1.0.0\n- x', '2.0.0'), null);
  });

  it('is refused without a new, higher number or without notes', () => {
    assert.ok(isHigher('1.10.0', '1.9.9'));
    assert.ok(!isHigher('1.9.0', '1.9.0'));
    const ask = (version: string, released: string[]) => whyNot({ version, changelog, released });
    assert.equal(ask('1.10.0', ['v1.9.0', 'v1.2.0', 'something else']), null);
    assert.ok(isHigher('0.10.0', '0.9.0') && isHigher('1.0.0', '0.10.0'));
    assert.match(ask('1.10.0', ['v1.10.0'])!, /released already/);
    assert.match(ask('1.9.0', ['v1.10.0'])!, /released already/);
    assert.match(ask('1.11.0', ['v1.10.0'])!, /no notes/);
    assert.match(ask('1.11', [])!, /not a version/);
  });

  it('is refused when an image is missing a processor or comes from another commit', () => {
    const from = (commit: string) => ({
      config: { Labels: { 'org.opencontainers.image.revision': commit } },
    });
    const both = { 'linux/amd64': from('aaa'), 'linux/arm64': from('aaa') };
    assert.equal(whyNotImage(both, 'aaa'), null);
    assert.match(whyNotImage(both, 'bbb')!, /built from aaa/);
    assert.match(whyNotImage({ 'linux/amd64': from('aaa') }, 'aaa')!, /no linux\/arm64/);
    assert.match(whyNotImage({ ...both, 'linux/arm64': {} }, 'aaa')!, /built from undefined/);
  });

  it('names the images `latest`; a merge only `edge`', () => {
    const merge = read('.github/workflows/image.yml');
    assert.equal(merge.match(/type=raw,value=edge$/gm)?.length, 3);
    assert.doesNotMatch(merge, /value=latest|:latest"/);
    const release = read('.github/workflows/release.yml');
    assert.match(release, /-t "\$name:\$VERSION" -t "\$name:latest"/);
    // Only the button starts it, only on master, and never on a machine of the owner's.
    assert.match(release, /^on:\n {2}workflow_dispatch:\n(?! {2}\S)/m);
    assert.match(release, /^ {4}if: github\.ref == 'refs\/heads\/master'$/m);
    assert.match(release, /^ {4}runs-on: ubuntu-latest$/m);
    // The release comes last: every Sink offers it from then on.
    assert.ok(release.indexOf('imagetools create') < release.indexOf('gh release create'));
  });

  it('brings the compose file that the guides and the update command download', () => {
    assert.match(read('.github/workflows/release.yml'), /\$RUNNER_TEMP\/compose\.yaml"/);
    const line = `curl -fsSL -o compose.yaml https://github.com/${SINK_REPOSITORY}/releases/latest/download/compose.yaml`;
    assert.ok(read('docs/INSTALL.md').includes(`\n${line}\n`));
    const update = UPDATE_COMMAND.split(' && ');
    assert.equal(update[0], line);
    assert.ok(read('docs/KEEP-RUNNING.md').includes(`\`\`\`sh\n${update.join('\n')}\n\`\`\``));
  });
});
