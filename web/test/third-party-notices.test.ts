import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { packageFolder, packageNotice, withDependencies } from '../third-party-notices.js';

describe('the notices beside the built page', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-notices-'));
  const make = (at: string, pkg: object, files: Record<string, string> = {}) => {
    const folder = path.join(dir, at);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'package.json'), JSON.stringify(pkg));
    for (const [name, text] of Object.entries(files))
      fs.writeFileSync(path.join(folder, name), text);
    return fs.realpathSync(folder);
  };

  it('knows which package a file comes from', () => {
    assert.equal(packageFolder('/a/node_modules/marked/lib/marked.js'), '/a/node_modules/marked');
    assert.equal(
      packageFolder('/a/node_modules/x/node_modules/@s/y/i.js?v=1'),
      '/a/node_modules/x/node_modules/@s/y',
    );
    assert.equal(packageFolder('/a/web/src/main.tsx'), null);
  });

  it('gives the license text, or says that there is none', () => {
    const one = make(
      'node_modules/one',
      { name: 'one', version: '1.0.0', license: 'MIT', repository: 'github:me/one' },
      { 'License.md': 'Copyright Me' },
    );
    const text = packageNotice(one).text;
    assert.match(text, /^one 1\.0\.0\nLicense: MIT\n/);
    assert.match(text, /Source: https:\/\/github\.com\/me\/one\n/);
    assert.match(text, /Copyright Me$/);
    const bare = make('node_modules/bare', { name: 'bare', version: '2.0.0', license: 'ISC' });
    assert.match(packageNotice(bare).text, /License: ISC[\s\S]*no license file of its own/);
  });

  it('names what a package needs too, from the place Node would take it', () => {
    const top = make('node_modules/top', { name: 'top', dependencies: { deep: '1', side: '1' } });
    const deep = make('node_modules/top/node_modules/deep', { name: 'deep' });
    make('node_modules/deep', { name: 'deep' });
    const side = make('node_modules/side', { name: 'side', dependencies: { top: '1' } });
    assert.deepEqual(withDependencies([top]).sort(), [top, deep, side].sort());
  });
});
