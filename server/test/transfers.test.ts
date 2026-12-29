import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import type { TransferEntry } from '@sink/shared';
import { createSinkServer } from '../src/app.js';
import { TransferRegistry } from '../src/transfers.js';
import { createMockConnector, createTestWorkspace } from './test-helpers.js';

/** A signed-in Sink with one new project, and a way to ask it for a zip. */
async function startSink(projectName: string) {
  const ws = createTestWorkspace();
  const sink = createSinkServer({
    config: ws.config,
    store: ws.store,
    litellm: ws.litellm,
    connectors: {
      claude: createMockConnector('claude'),
      codex: createMockConnector('codex'),
      pi: createMockConnector('pi'),
    },
  });
  await new Promise<void>((resolve) => sink.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(sink.server.address() as AddressInfo).port}`;
  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'test-pass-secret-123' }),
  });
  const headers = {
    Cookie: login.headers.get('set-cookie')!.split(';')[0]!,
    'Content-Type': 'application/json',
  };
  const created = await fetch(`${base}/api/projects`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ mode: 'new', name: projectName }),
  });
  assert.equal(created.status, 201, await created.clone().text());
  const project = ((await created.json()) as { project: { id: string; path: string } }).project;
  let zips = 0;
  return {
    project,
    /** A zip's names, and its Transfers row (size of what went in, items left out). */
    async zip(query: string) {
      const id = `zip-${++zips}-${projectName}`;
      const res = await fetch(
        `${base}/api/projects/${project.id}/fs/zip?${query}&transferId=${id}`,
        { headers },
      );
      assert.equal(res.status, 200, await res.clone().text());
      const names = zipNames(Buffer.from(await res.arrayBuffer()));
      const rows = (await (await fetch(`${base}/api/transfers`, { headers })).json()) as {
        transfers: TransferEntry[];
      };
      const row = rows.transfers.find((t) => t.id === id)!;
      return { names, total: row.bytesTotal, skipped: row.skippedUnreadable };
    },
    async close() {
      await sink.close();
      ws.cleanup();
    },
  };
}

function write(root: string, rel: string, content: string): void {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
}

/** Reads the names in a zip's central directory (enough to check what's inside). */
function zipNames(buf: Buffer): string[] {
  const names: string[] = [];
  const i = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(i >= 0, 'zip must end with an end-of-central-directory record');
  let off = buf.readUInt32LE(i + 16);
  const count = buf.readUInt16LE(i + 10);
  for (let n = 0; n < count; n++) {
    assert.equal(buf.readUInt32LE(off), 0x02014b50);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    names.push(buf.subarray(off + 46, off + 46 + nameLen).toString('utf8'));
    off += 46 + nameLen + extraLen + commentLen;
  }
  return names.sort();
}

describe('Transfers: Download as zip', () => {
  it('skips the default junk folders at any depth unless they are included', async () => {
    const sink = await startSink('junk');
    try {
      const { project } = sink;
      write(project.path, 'src/a.ts', 'aaaa');
      write(project.path, 'node_modules/x/index.js', 'x');
      write(project.path, 'packages/web/node_modules/y.js', 'y');
      write(project.path, '.git/HEAD', 'ref');
      write(project.path, 'dist/out.js', 'o');
      fs.mkdirSync(path.join(project.path, 'empty'));

      const plain = await sink.zip('path=');
      assert.deepEqual(plain.names, ['junk/empty/', 'junk/packages/web/', 'junk/src/a.ts']);
      assert.equal(plain.total, 4);

      const withGit = await sink.zip('path=&include=.git,dist');
      assert.ok(withGit.names.includes('junk/.git/HEAD'), withGit.names.join(','));
      assert.ok(withGit.names.includes('junk/dist/out.js'));
      assert.ok(!withGit.names.some((n) => n.includes('node_modules')));
    } finally {
      await sink.close();
    }
  });

  it('never follows links out of the project, and leaves linked folders out', async () => {
    const sink = await startSink('links');
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-zip-out-'));
    try {
      const proj = sink.project.path;
      write(proj, 'a.txt', 'a');
      write(outside, 'secret.txt', 'secret');
      fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(proj, 'leak.txt'));
      fs.symlinkSync(outside, path.join(proj, 'leakdir'));
      fs.symlinkSync(proj, path.join(proj, 'loop'));
      fs.symlinkSync(path.join(proj, 'a.txt'), path.join(proj, 'inside-link.txt'));
      const whole = await sink.zip('path=');
      assert.deepEqual(
        whole.names.filter((n) => !n.endsWith('/')),
        ['links/a.txt', 'links/inside-link.txt'],
      );
      // Chosen by name, a link out is still left out (and counted as not readable).
      const chosen = await sink.zip('paths=a.txt&paths=leak.txt');
      assert.deepEqual(chosen.names, ['a.txt']);
      assert.equal(chosen.skipped, 1);
    } finally {
      await sink.close();
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  it('keeps rows, cancels running ones, and clears finished ones', () => {
    const reg = new TransferRegistry();
    let aborted = false;
    reg.start(
      {
        id: 'aaaaaaaa',
        kind: 'download',
        name: 'a.zip',
        projectId: 'p',
        path: '',
        zip: true,
        include: [],
        bytesTotal: null,
      },
      () => {
        aborted = true;
      },
    );
    reg.start({
      id: 'bbbbbbbb',
      kind: 'download',
      name: 'b.txt',
      projectId: 'p',
      path: 'b.txt',
      zip: false,
      include: [],
      bytesTotal: 10,
    });
    reg.addBytes('bbbbbbbb', 10);
    reg.finish('bbbbbbbb', 'done');
    assert.equal(reg.cancel('aaaaaaaa'), true);
    assert.equal(aborted, true);
    assert.equal(reg.get('aaaaaaaa')?.state, 'canceled');
    assert.equal(reg.cancel('bbbbbbbb'), false, 'a finished transfer has nothing to cancel');
    // A late "finish" never overwrites the first end state.
    reg.finish('aaaaaaaa', 'failed', 'x');
    assert.equal(reg.get('aaaaaaaa')?.state, 'canceled');
    assert.equal(reg.isRetired('aaaaaaaa'), true, 'a canceled id is never started again');
    assert.equal(reg.isRetired('bbbbbbbb'), false);
    reg.clear('bbbbbbbb');
    assert.equal(reg.isRetired('bbbbbbbb'), true, 'a cleared id is never started again');
    reg.clearFinished();
    assert.equal(reg.list().length, 0);
  });

  it('streams a real zip over HTTP and reports progress in /api/transfers', async () => {
    const ws = createTestWorkspace();
    const sink = createSinkServer({
      config: ws.config,
      store: ws.store,
      litellm: ws.litellm,
      connectors: {
        claude: createMockConnector('claude'),
        codex: createMockConnector('codex'),
        pi: createMockConnector('pi'),
      },
    });
    await new Promise<void>((resolve) => sink.server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(sink.server.address() as AddressInfo).port}`;
    try {
      const login = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'test-pass-secret-123' }),
      });
      const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
      const created = await fetch(`${base}/api/projects`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ mode: 'new', name: 'zipme' }),
      });
      assert.equal(created.status, 201, await created.clone().text());
      const project = ((await created.json()) as { project: { id: string; path: string } }).project;
      write(project.path, 'src/main.ts', 'console.log(1);\n'.repeat(1000));
      write(project.path, 'node_modules/big/index.js', 'junk');
      write(project.path, '.git/HEAD', 'ref: refs/heads/main');

      const zipRes = await fetch(
        `${base}/api/projects/${project.id}/fs/zip?path=&include=.git&transferId=zip-test-1`,
        { headers },
      );
      assert.equal(zipRes.status, 200);
      assert.equal(zipRes.headers.get('content-type'), 'application/zip');
      assert.match(zipRes.headers.get('content-disposition') ?? '', /zipme\.zip/);
      const buf = Buffer.from(await zipRes.arrayBuffer());
      const names = zipNames(buf);
      assert.ok(
        names.some((n) => n.endsWith('/src/main.ts')),
        names.join(','),
      );
      assert.ok(names.some((n) => n.endsWith('/.git/HEAD')));
      assert.ok(!names.some((n) => n.includes('node_modules')));

      // The server marks a row done a moment after the last byte leaves.
      const rowOf = async (id: string): Promise<TransferEntry | undefined> => {
        for (let i = 0; i < 50; i++) {
          const list = (await (await fetch(`${base}/api/transfers`, { headers })).json()) as {
            transfers: TransferEntry[];
          };
          const r = list.transfers.find((t) => t.id === id);
          if (r && r.state !== 'running') return r;
          await new Promise((res) => setTimeout(res, 20));
        }
        return undefined;
      };
      const row = await rowOf('zip-test-1');
      assert.ok(row);
      assert.equal(row.state, 'done');
      assert.equal(row.zip, true);
      assert.deepEqual(row.include, ['.git']);
      assert.equal(row.bytesDone, row.bytesTotal);

      const single = await fetch(
        `${base}/api/projects/${project.id}/fs/download?path=src/main.ts&transferId=file-test-1`,
        { headers },
      );
      assert.equal((await single.text()).length, 16000);
      const fileRow = await rowOf('file-test-1');
      assert.equal(fileRow?.state, 'done');
      assert.equal(fileRow?.bytesDone, 16000);

      const notFolder = await fetch(`${base}/api/projects/${project.id}/fs/zip?path=src/main.ts`, {
        headers,
      });
      assert.equal(notFolder.status, 400);
      const escape = await fetch(`${base}/api/projects/${project.id}/fs/zip?path=../`, { headers });
      assert.ok(escape.status >= 400);

      // A selection zip: several files and folders, each under its path from the folder they share.
      write(project.path, 'src/notes/a.md', 'a');
      write(project.path, 'src/notes/b.md', 'bb');
      write(project.path, 'src/notes/deep/c.md', 'ccc');
      write(project.path, 'src/notes/deep/node_modules/x.js', 'x');
      const sel = (paths: string[], extra = '') =>
        fetch(
          `${base}/api/projects/${project.id}/fs/zip?path=${extra}${paths.map((p) => `&paths=${encodeURIComponent(p)}`).join('')}`,
          { headers },
        );
      const selRes = await fetch(
        `${base}/api/projects/${project.id}/fs/zip?path=&paths=src/notes/a.md&paths=src/notes/b.md&paths=src/notes/deep&paths=src/notes/deep/c.md&transferId=zip-sel-1`,
        { headers },
      );
      assert.equal(selRes.status, 200);
      assert.match(
        decodeURIComponent(selRes.headers.get('content-disposition') ?? ''),
        /notes \(3 items\)\.zip/,
      );
      assert.deepEqual(zipNames(Buffer.from(await selRes.arrayBuffer())), [
        'a.md',
        'b.md',
        'deep/c.md',
      ]);
      const selRow = await rowOf('zip-sel-1');
      assert.equal(selRow?.state, 'done');
      assert.equal(selRow?.path, 'src/notes');
      assert.deepEqual(selRow?.paths, [
        'src/notes/a.md',
        'src/notes/b.md',
        'src/notes/deep',
        'src/notes/deep/c.md',
      ]);
      assert.equal(selRow?.bytesDone, 6);
      // Items in different folders keep their paths from the folder they share.
      const across = await sel(['src/main.ts', 'src/notes/a.md']);
      assert.deepEqual(zipNames(Buffer.from(await across.arrayBuffer())), [
        'main.ts',
        'notes/a.md',
      ]);
      // Outside the project, or the project folder itself: refused. A missing item is left out (and counted), like a
      // file that can't be read: it may have gone since it was chosen.
      assert.equal((await sel(['src/main.ts', 'nope.md'])).status, 200);
      assert.ok((await sel(['src/main.ts', '../x'])).status >= 400);
      assert.ok((await sel(['src/main.ts', ''])).status >= 400);

      // A browser asking again for a canceled download is refused.
      await fetch(`${base}/api/transfers/file-test-1`, { method: 'DELETE', headers });
      const again = await fetch(
        `${base}/api/projects/${project.id}/fs/download?path=src/main.ts&transferId=file-test-1`,
        { headers },
      );
      assert.equal(again.status, 410);

      const cleared = await fetch(`${base}/api/transfers`, { method: 'DELETE', headers });
      assert.equal(((await cleared.json()) as { transfers: unknown[] }).transfers.length, 0);
    } finally {
      await sink.close();
      ws.cleanup();
    }
  });
});
