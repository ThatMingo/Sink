import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { isReleasedImage } from '../src/released.js';

const read = (file: string) => fs.readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

describe('Whether Sink runs a release', () => {
  it('knows it from the names only a release gets', () => {
    assert.equal(isReleasedImage('ghcr.io/thatmingo/sink:latest', '1.4.0'), true);
    assert.equal(isReleasedImage('ghcr.io/thatmingo/sink:1.4.0', '1.4.0'), true);
  });

  it('never guesses', () => {
    for (const name of [
      undefined,
      '',
      'ghcr.io/thatmingo/sink:edge',
      'ghcr.io/thatmingo/sink:sha-1a2b3c4',
      'ghcr.io/thatmingo/sink:1.3.0',
      'ghcr.io/thatmingo/sink',
      'ghcr.io/someone/sink:latest',
      'sink:latest',
    ])
      assert.equal(isReleasedImage(name, '1.4.0'), false, String(name));
  });

  it('the compose file names the very image it starts, and only a release gives out those names', () => {
    const compose = read('compose.playground.yaml');
    const image = /^ {2}sink:\n {4}image: (.+)$/m.exec(compose)?.[1];
    assert.ok(image);
    assert.equal(/^ {6}- SINK_IMAGE_NAME=(.+)$/m.exec(compose)?.[1], image);
    assert.match(read('.github/workflows/release.yml'), /-t "\$name:\$VERSION" -t "\$name:latest"/);
    const names = [...read('.github/workflows/image.yml').matchAll(/type=raw,value=(\S+)/g)];
    assert.ok(names.length > 0);
    for (const [, name] of names) assert.match(name, /^(edge$|build-)/);
  });
});
