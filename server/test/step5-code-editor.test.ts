import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  applyEolAndEncode,
  detectEncodingAndDecode,
  detectEol,
  MAX_EDITOR_FILE_BYTES,
  OpenFilesWatchManager,
  readProjectFile,
  searchInProjectFiles,
  writeProjectFile,
} from '../src/code-editor.js';
import { createSinkServer } from '../src/app.js';
import { runGit } from '../src/git.js';
import { createTestWorkspace } from './test-helpers.js';

describe('Step 5: Code Editor server', () => {
  it('detects encoding & EOL and preserves them on round-trip', () => {
    const bomCrlf = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from('first\r\nsecond\r\n', 'utf8'),
    ]);
    const decodedBom = detectEncodingAndDecode(bomCrlf);
    assert.equal(decodedBom.binary, false);
    assert.equal(decodedBom.encoding, 'UTF-8 BOM');
    assert.equal(detectEol(decodedBom.text!), 'CRLF');
    const reencodedBom = applyEolAndEncode('first\nsecond\n', 'UTF-8 BOM', 'CRLF');
    assert.deepEqual(reencodedBom, bomCrlf);

    const utf16 = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from('hello\nworld', 'utf16le'),
    ]);
    const decoded16 = detectEncodingAndDecode(utf16);
    assert.equal(decoded16.binary, false);
    assert.equal(decoded16.encoding, 'UTF-16 LE');
    assert.equal(decoded16.text, 'hello\nworld');
    const reencoded16 = applyEolAndEncode('hello\nworld', 'UTF-16 LE', 'LF');
    assert.deepEqual(reencoded16, utf16);

    const bin = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]);
    assert.equal(detectEncodingAndDecode(bin).binary, true);
  });

  it('CODE-EDITOR.md: saving unchanged text leaves the project file untouched', async () => {
    const ws = createTestWorkspace();
    try {
      const project = await ws.store.createNewProject('unchanged');
      const file = path.join(project.path, 'original.txt');
      fs.writeFileSync(file, 'original text\r\n');
      fs.utimesSync(file, 100, 100);
      const before = fs.statSync(file);
      const opened = await readProjectFile(project.path, 'original.txt');
      const result = await writeProjectFile(project.path, {
        path: opened.path,
        content: opened.content!,
        eol: opened.eol,
        encoding: opened.encoding,
        expectedMtimeMs: opened.mtimeMs,
      });
      const after = fs.statSync(file);
      assert.equal(result.ok, true);
      assert.equal(result.mtimeMs, before.mtimeMs);
      assert.equal(after.ino, before.ino);
      assert.equal(after.mtimeMs, before.mtimeMs);
    } finally {
      ws.cleanup();
    }
  });

  it('reads/writes files preserving encoding/EOL, blocks binary/large/traversal, and detects conflicts', async () => {
    const ws = createTestWorkspace();
    const projectDir = path.join(ws.projectsDir, 'demo');
    fs.mkdirSync(projectDir, { recursive: true });
    try {
      const bomPath = path.join(projectDir, 'win.txt');
      fs.writeFileSync(
        bomPath,
        Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('alpha\r\nbeta\r\n', 'utf8')]),
      );

      const read1 = await readProjectFile(projectDir, 'win.txt');
      assert.equal(read1.binary, false);
      assert.equal(read1.tooLarge, false);
      assert.equal(read1.encoding, 'UTF-8 BOM');
      assert.equal(read1.eol, 'CRLF');
      assert.equal(read1.content, 'alpha\nbeta\n');

      const w1 = await writeProjectFile(projectDir, {
        path: 'win.txt',
        content: 'alpha\ngamma\n',
        encoding: read1.encoding,
        eol: read1.eol,
        expectedMtimeMs: read1.mtimeMs,
      });
      assert.equal(w1.ok, true);
      const raw = fs.readFileSync(bomPath);
      assert.equal(raw[0], 0xef);
      assert.equal(raw[1], 0xbb);
      assert.equal(raw[2], 0xbf);
      assert.equal(raw.subarray(3).toString('utf8'), 'alpha\r\ngamma\r\n');

      const wConflict = await writeProjectFile(projectDir, {
        path: 'win.txt',
        content: 'stale overwrite',
        encoding: 'UTF-8 BOM',
        eol: 'CRLF',
        expectedMtimeMs: read1.mtimeMs - 5000,
      });
      assert.equal(wConflict.ok, false);
      assert.equal(wConflict.conflict, true);
      assert.equal(fs.readFileSync(bomPath).subarray(3).toString('utf8'), 'alpha\r\ngamma\r\n');

      const wForce = await writeProjectFile(projectDir, {
        path: 'win.txt',
        content: 'forced\n',
        encoding: 'UTF-8',
        eol: 'LF',
        expectedMtimeMs: read1.mtimeMs - 5000,
        force: true,
      });
      assert.equal(wForce.ok, true);
      assert.equal(fs.readFileSync(bomPath, 'utf8'), 'forced\n');

      fs.writeFileSync(path.join(projectDir, 'img.bin'), Buffer.from([0x00, 0x01, 0x02]));
      const binRead = await readProjectFile(projectDir, 'img.bin');
      assert.equal(binRead.binary, true);
      assert.equal(binRead.content, undefined);

      fs.writeFileSync(
        path.join(projectDir, 'huge.txt'),
        Buffer.alloc(MAX_EDITOR_FILE_BYTES + 16, 0x61),
      );
      const largeRead = await readProjectFile(projectDir, 'huge.txt');
      assert.equal(largeRead.tooLarge, true);
      assert.equal(largeRead.content, undefined);

      await assert.rejects(() => readProjectFile(projectDir, '../outside.txt'));
    } finally {
      ws.cleanup();
    }
  });

  it('reads and saves through the workspace service: never out of the project, keeping permissions', async () => {
    const ws = createTestWorkspace();
    const projectDir = path.join(ws.projectsDir, 'service-demo');
    const outside = path.join(ws.rootDir, 'outside');
    fs.mkdirSync(projectDir, { recursive: true });
    fs.mkdirSync(outside, { recursive: true });
    try {
      fs.writeFileSync(path.join(outside, 'secret.txt'), 'outside');
      fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(projectDir, 'secret-link'));
      fs.symlinkSync(outside, path.join(projectDir, 'out-dir'));
      const outsideError = { statusCode: 403, message: 'Path resolves outside project folder' };
      await assert.rejects(readProjectFile(projectDir, 'secret-link'), outsideError);
      await assert.rejects(readProjectFile(projectDir, 'out-dir/secret.txt'), outsideError);
      await assert.rejects(
        writeProjectFile(projectDir, { path: 'out-dir/planted.txt', content: 'x' }),
        outsideError,
      );
      assert.equal(fs.existsSync(path.join(outside, 'planted.txt')), false);
      // A search doesn't follow links out either.
      fs.writeFileSync(path.join(outside, 'needle.txt'), 'needle');
      assert.deepEqual((await searchInProjectFiles(projectDir, 'needle')).matches, []);

      // A script keeps its permissions when saved; a new file in a new folder is made with its folder.
      const script = path.join(projectDir, 'run.sh');
      fs.writeFileSync(script, '#!/bin/sh\necho 1\n');
      fs.chmodSync(script, 0o755);
      const opened = await readProjectFile(projectDir, 'run.sh');
      const saved = await writeProjectFile(projectDir, {
        path: 'run.sh',
        content: '#!/bin/sh\necho 2\n',
        expectedMtimeMs: opened.mtimeMs,
      });
      assert.equal(saved.ok, true);
      assert.equal(fs.statSync(script).mode & 0o777, 0o755);
      assert.equal(saved.mtimeMs, fs.statSync(script).mtimeMs);
      await writeProjectFile(projectDir, { path: 'new/dir/a.txt', content: 'a' });
      assert.equal(fs.readFileSync(path.join(projectDir, 'new/dir/a.txt'), 'utf8'), 'a');
      // A folder can't be opened or saved over.
      await assert.rejects(readProjectFile(projectDir, 'new'), { statusCode: 400 });
      await assert.rejects(writeProjectFile(projectDir, { path: 'new', content: 'x' }), {
        statusCode: 400,
      });
    } finally {
      ws.cleanup();
    }
  });

  it('searches across project files on demand while skipping Git-ignored entries', async () => {
    const ws = createTestWorkspace();
    const projectDir = path.join(ws.projectsDir, 'search-demo');
    fs.mkdirSync(projectDir, { recursive: true });
    try {
      await runGit(projectDir, ['init']);
      fs.writeFileSync(path.join(projectDir, '.gitignore'), 'ignored-dir/\nignored.txt\n', 'utf8');
      fs.mkdirSync(path.join(projectDir, 'src'), { recursive: true });
      fs.mkdirSync(path.join(projectDir, 'ignored-dir'), { recursive: true });
      fs.writeFileSync(path.join(projectDir, 'src', 'app.ts'), 'const needle = 42;\n', 'utf8');
      fs.writeFileSync(path.join(projectDir, 'ignored.txt'), 'const needle = 99;\n', 'utf8');
      fs.writeFileSync(
        path.join(projectDir, 'ignored-dir', 'secret.ts'),
        'const needle = 100;\n',
        'utf8',
      );

      const res = await searchInProjectFiles(projectDir, 'needle');
      assert.equal(res.matches.length, 1);
      assert.equal(res.matches[0].path, 'src/app.ts');
      assert.equal(res.matches[0].line, 1);
    } finally {
      ws.cleanup();
    }
  });

  it('watches only open files and releases watchers on disconnect', async () => {
    const ws = createTestWorkspace();
    const projectDir = path.join(ws.projectsDir, 'watch-demo');
    fs.mkdirSync(projectDir, { recursive: true });
    const events: Array<{ projectId: string; path: string; exists: boolean }> = [];
    const mgr = new OpenFilesWatchManager({
      resolveProjectPath: (pid) => (pid === 'p1' ? projectDir : null),
      onFileChanged: (projectId, relPath, exists) =>
        events.push({ projectId, path: relPath, exists }),
    });
    try {
      fs.writeFileSync(path.join(projectDir, 'open.txt'), 'v1', 'utf8');
      fs.writeFileSync(path.join(projectDir, 'other.txt'), 'v1', 'utf8');

      mgr.setClientFiles('client-1', [{ projectId: 'p1', paths: ['open.txt'] }]);
      assert.equal(mgr.getActiveWatcherCount(), 1);

      // The watch starts in the workspace service a moment later: changes made once it runs are told. Both files
      // change each round, so only the open one may ever be reported.
      const deadline = Date.now() + 5000;
      for (
        let round = 0;
        Date.now() < deadline && !events.some((e) => e.path === 'open.txt');
        round += 1
      ) {
        fs.writeFileSync(path.join(projectDir, 'other.txt'), `v${round}`, 'utf8');
        fs.writeFileSync(path.join(projectDir, 'open.txt'), `v${round}`, 'utf8');
        await new Promise((r) => setTimeout(r, 200));
      }

      assert.equal(
        events.some((e) => e.path === 'open.txt' && e.exists),
        true,
      );
      assert.equal(
        events.some((e) => e.path === 'other.txt'),
        false,
      );

      // A deleted open file is told as gone.
      fs.rmSync(path.join(projectDir, 'open.txt'));
      const gone = Date.now() + 5000;
      while (Date.now() < gone && !events.some((e) => e.path === 'open.txt' && !e.exists))
        await new Promise((r) => setTimeout(r, 40));
      assert.ok(events.some((e) => e.path === 'open.txt' && !e.exists));

      mgr.removeClient('client-1');
      assert.equal(mgr.getActiveWatcherCount(), 0);
    } finally {
      mgr.closeAll();
      ws.cleanup();
    }
  });

  it('exposes HTTP routes for file read, write with 409 conflict, and project search', async () => {
    const ws = createTestWorkspace();
    const projectDir = path.join(ws.projectsDir, 'http-demo');
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(path.join(projectDir, 'hello.ts'), 'export const msg = "hi";\n', 'utf8');

    const sinkServer = createSinkServer({
      config: ws.config,
      store: ws.store,
      litellm: ws.litellm,
      connectors: {},
    });

    await new Promise<void>((resolve) => sinkServer.server.listen(0, '127.0.0.1', resolve));
    const addr = sinkServer.server.address();
    assert.ok(addr && typeof addr !== 'string');
    const base = `http://127.0.0.1:${addr.port}`;

    try {
      const loginRes = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'test-pass-secret-123' }),
      });
      assert.equal(loginRes.status, 200);
      const cookie = loginRes.headers.get('set-cookie')?.split(';')[0] ?? '';

      const { project } = await ws.store.openExistingProject('http-demo');

      const readRes = await fetch(
        `${base}/api/projects/${project.id}/fs/file?path=${encodeURIComponent('hello.ts')}`,
        { headers: { Cookie: cookie } },
      );
      assert.equal(readRes.status, 200);
      const fileData = (await readRes.json()) as {
        content: string;
        encoding: string;
        eol: string;
        mtimeMs: number;
      };
      assert.equal(fileData.content, 'export const msg = "hi";\n');

      const writeOk = await fetch(`${base}/api/projects/${project.id}/fs/file`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          path: 'hello.ts',
          content: 'export const msg = "updated";\n',
          encoding: fileData.encoding,
          eol: fileData.eol,
          expectedMtimeMs: fileData.mtimeMs,
        }),
      });
      assert.equal(writeOk.status, 200);

      const writeConflict = await fetch(`${base}/api/projects/${project.id}/fs/file`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          path: 'hello.ts',
          content: 'stale',
          expectedMtimeMs: fileData.mtimeMs - 5000,
        }),
      });
      assert.equal(writeConflict.status, 409);

      const searchRes = await fetch(
        `${base}/api/projects/${project.id}/fs/search?q=${encodeURIComponent('updated')}`,
        { headers: { Cookie: cookie } },
      );
      assert.equal(searchRes.status, 200);
      const searchBody = (await searchRes.json()) as { matches: Array<{ path: string }> };
      assert.equal(searchBody.matches.length, 1);
      assert.equal(searchBody.matches[0].path, 'hello.ts');
    } finally {
      await sinkServer.close();
      ws.cleanup();
    }
  });
});
