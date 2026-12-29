import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createSinkServer } from '../src/app.js';
import { saveUploadedProjectFiles } from '../src/file-explorer.js';
import { createTestWorkspace } from './test-helpers.js';

// FILE-EXPLORER.md: "Dropping files from Finder onto a folder in the tree copies them into that
// folder" and "dropping an item where its name already exists never overwrites". Owner round 2:
// several files, a ~500 MB file and a folder all failed to drop.

describe('File Explorer drops', () => {
  it('copies a dropped folder with its inner folders, empty ones too, and never overwrites', async () => {
    const ws = createTestWorkspace();
    try {
      const dir = path.join(ws.projectsDir, 'drops');
      fs.mkdirSync(path.join(dir, 'src', 'assets'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'src', 'assets', 'keep.txt'), 'mine');
      const saved = await saveUploadedProjectFiles(
        dir,
        'src',
        [
          { originalName: 'a.png', relativePath: 'assets/img/a.png', buffer: Buffer.from('A') },
          { originalName: 'b.txt', relativePath: 'assets/b.txt', buffer: Buffer.from('B') },
          { originalName: 'one.txt', buffer: Buffer.from('1') },
          { originalName: 'one.txt', buffer: Buffer.from('2') },
        ],
        ['assets/empty'],
      );
      assert.deepEqual(saved.map((s) => s.path).sort(), [
        'src/assets copy',
        'src/one copy.txt',
        'src/one.txt',
      ]);
      assert.equal(fs.readFileSync(path.join(dir, 'src/assets/keep.txt'), 'utf8'), 'mine');
      assert.equal(fs.readFileSync(path.join(dir, 'src/assets copy/img/a.png'), 'utf8'), 'A');
      assert.equal(fs.readFileSync(path.join(dir, 'src/assets copy/b.txt'), 'utf8'), 'B');
      assert.ok(fs.statSync(path.join(dir, 'src/assets copy/empty')).isDirectory());
      assert.equal(fs.readFileSync(path.join(dir, 'src/one.txt'), 'utf8'), '1');
      assert.equal(fs.readFileSync(path.join(dir, 'src/one copy.txt'), 'utf8'), '2');
      // A path that climbs out is refused before anything is written.
      await assert.rejects(
        saveUploadedProjectFiles(dir, '', [
          { originalName: 'x', relativePath: 'ok/../../x', buffer: Buffer.from('x') },
        ]),
      );
      assert.equal(fs.existsSync(path.join(dir, 'ok')), false);
    } finally {
      ws.cleanup();
    }
  });

  it('takes several files, a big file and a folder over HTTP, streamed to disk', async () => {
    const ws = createTestWorkspace();
    const dir = path.join(ws.projectsDir, 'http-drops');
    fs.mkdirSync(dir, { recursive: true });
    const sink = createSinkServer({
      config: ws.config,
      store: ws.store,
      litellm: ws.litellm,
      connectors: {},
    });
    await new Promise<void>((resolve) => sink.server.listen(0, '127.0.0.1', resolve));
    const addr = sink.server.address();
    assert.ok(addr && typeof addr !== 'string');
    const base = `http://127.0.0.1:${addr.port}`;
    try {
      const login = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'test-pass-secret-123' }),
      });
      const cookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';
      const { project } = await ws.store.openExistingProject('http-drops');
      const send = async (
        files: Array<{ name: string; rel: string; data: Blob }>,
        emptyDirs: string[] = [],
      ) => {
        const form = new FormData();
        form.append('targetDir', '');
        form.append('relPaths', JSON.stringify(files.map((f) => f.rel)));
        form.append('emptyDirs', JSON.stringify(emptyDirs));
        for (const f of files) form.append('files', f.data, f.name);
        return fetch(`${base}/api/projects/${project.id}/fs/upload`, {
          method: 'POST',
          headers: { Cookie: cookie },
          body: form,
        });
      };

      const several = await send(
        [1, 2, 3].map((n) => ({
          name: `f${n}.txt`,
          rel: `f${n}.txt`,
          data: new Blob([`file ${n}`]),
        })),
      );
      assert.equal(several.status, 201, await several.clone().text());
      for (const n of [1, 2, 3])
        assert.equal(fs.readFileSync(path.join(dir, `f${n}.txt`), 'utf8'), `file ${n}`);

      const folder = await send(
        [
          { name: 'index.html', rel: 'site/index.html', data: new Blob(['<h1>hi</h1>']) },
          { name: 'app.css', rel: 'site/css/app.css', data: new Blob(['a{}']) },
        ],
        ['site/img'],
      );
      assert.equal(folder.status, 201, await folder.clone().text());
      assert.deepEqual(
        ((await folder.json()) as { files: Array<{ path: string }> }).files.map((f) => f.path),
        ['site'],
      );
      assert.equal(fs.readFileSync(path.join(dir, 'site/css/app.css'), 'utf8'), 'a{}');
      assert.ok(fs.statSync(path.join(dir, 'site/img')).isDirectory());

      // Bigger than the old 20 MB attachment limit (the owner's file was ~500 MB).
      const big = new Uint8Array(64 * 1024 * 1024);
      big[big.length - 1] = 7;
      const bigRes = await send([{ name: 'big.bin', rel: 'big.bin', data: new Blob([big]) }]);
      assert.equal(bigRes.status, 201, await bigRes.clone().text());
      const stat = fs.statSync(path.join(dir, 'big.bin'));
      assert.equal(stat.size, big.length);
      // Nothing is left behind in the temporary folder.
      const tmp = path.join(ws.config.dataDir, 'tmp', 'drops');
      assert.deepEqual(fs.existsSync(tmp) ? fs.readdirSync(tmp) : [], []);
    } finally {
      await sink.close();
      ws.cleanup();
    }
  });
});
