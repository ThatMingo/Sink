// An SVG of a project can hold scripts. Its picture's address must not belong to Sink's own origin: opened in a tab of its
// own, the SVG would run with the user's sign-in.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { it } from 'node:test';
import { svgPicture } from '../src/lib/svg-picture.ts';

it('an SVG becomes an address without an origin, with its text unchanged', () => {
  const text = '<svg xmlns="http://www.w3.org/2000/svg"><text>50% # “ü” 🔥</text></svg>';
  const url = svgPicture(text);
  assert.equal(new URL(url).origin, 'null');
  assert.equal(decodeURIComponent(url.slice(url.indexOf(',') + 1)), text);
});

it('nothing on the screen makes an address of Sink’s own for an SVG', () => {
  const src = path.join(import.meta.dirname, '../src');
  const files = fs
    .readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.tsx?$/.test(name));
  const found = files.filter((name) =>
    /new Blob\([^;]*svg/.test(fs.readFileSync(path.join(src, name), 'utf8')),
  );
  assert.deepEqual(found, []);
});
