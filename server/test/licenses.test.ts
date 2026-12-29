import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';

// Sink is Apache 2.0 and hands out the packages it uses. A new one under a license that doesn't fit fails here, before
// it is in an image (THIRD-PARTY.md).

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Licenses that let Sink pass the package on. MPL and EPL only ask that its own source can be had; Sink changes none. */
const FITS = new Set([
  ...['MIT', 'ISC', 'BSD', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'Zlib', 'Unlicense'],
  ...['BlueOak-1.0.0', 'Apache-2.0', 'MPL-2.0', 'EPL-2.0'],
]);

/** Packages whose license field says nothing useful, looked at by hand. */
const LOOKED_AT: Record<string, string> = {
  'combine-errors': 'MIT, in its License.md',
  khroma: 'MIT, in its license file',
  busboy: 'MIT, in its LICENSE',
  streamsearch: 'MIT, in its LICENSE',
};

function fits(license: string): boolean {
  const words = license.replace(/[()]/g, '');
  return words.includes(' OR ')
    ? words.split(' OR ').some((one) => FITS.has(one))
    : words.split(' AND ').every((one) => FITS.has(one));
}

it('every package Sink ships has a license that fits', () => {
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')) as {
    packages: Record<
      string,
      { dev?: boolean; link?: boolean; optional?: boolean; license?: string }
    >;
  };
  const wrong: string[] = [];
  let seen = 0;
  assert.equal(
    lock.packages['node_modules/@anthropic-ai/claude-agent-sdk']?.dev,
    true,
    'Anthropic’s Agent SDK is not for handing out: only a package for building and testing (THIRD-PARTY.md)',
  );
  for (const [place, entry] of Object.entries(lock.packages)) {
    // Not shipped: packages for building and testing, and optional ones (the images leave those out).
    if (!place.includes('node_modules/') || entry.link || entry.dev || entry.optional) continue;
    seen += 1;
    const name = place.replace(/^.*node_modules\//, '');
    if (LOOKED_AT[name] || fits(entry.license ?? '')) continue;
    wrong.push(`${name}: ${entry.license ?? 'no license named'}`);
  }
  assert.ok(seen > 100, `only ${seen} packages found`);
  assert.deepEqual(wrong, []);
});
