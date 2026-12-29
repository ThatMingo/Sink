import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import zlib from 'node:zlib';
import {
  WORKSPACE_ZIP_SKIPPED_HEADER,
  WORKSPACE_ZIP_TOTAL_HEADER,
  type WorkspaceErrorBody,
  type WorkspaceZipProgress,
} from '@sink/shared';
import { startService, type Running } from './helpers.js';

// M1 part 3 (SINK-ARCHITECTURE.md, section 5.1): zip downloads made where the files are, with the same rules as
// Sink's "Download as zip" (server/src/transfers.ts).

/**
 * The names and contents in a zip, read from its central directory (the zip format's own table of contents) with
 * Node's own inflate: an independent check that needs no zip program on the machine.
 */
function readZip(bytes: Buffer): Record<string, string> {
  const eocd = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocd >= 0, 'a zip ends with its table of contents');
  const count = bytes.readUInt16LE(eocd + 10);
  let at = bytes.readUInt32LE(eocd + 16);
  const out: Record<string, string> = {};
  for (let i = 0; i < count; i++) {
    assert.equal(bytes.readUInt32LE(at), 0x02014b50);
    const method = bytes.readUInt16LE(at + 10);
    const packed = bytes.readUInt32LE(at + 20);
    const nameLength = bytes.readUInt16LE(at + 28);
    const extraLength = bytes.readUInt16LE(at + 30);
    const commentLength = bytes.readUInt16LE(at + 32);
    const local = bytes.readUInt32LE(at + 42);
    const name = bytes.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    const dataAt = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const data = bytes.subarray(dataAt, dataAt + packed);
    out[name] = name.endsWith('/')
      ? ''
      : (method === 8 ? zlib.inflateRawSync(data) : data).toString('utf8');
    at += 46 + nameLength + extraLength + commentLength;
  }
  return out;
}

describe('Workspace service: zips', () => {
  let ws: Running;
  let project: string;
  before(async () => {
    ws = await startService();
    project = path.join(ws.root, 'proj');
    const files: Record<string, string> = {
      'a.txt': 'aaa',
      'src/b.ts': 'bbb',
      'node_modules/pkg/index.js': 'skip me',
      '.config/gh/hosts.yml': 'secret token',
      '.config/other.json': 'fine',
      '.ssh/id': 'secret key',
      'deep/.ssh/id': 'secret key 2',
    };
    for (const [rel, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(project, rel)), { recursive: true });
      fs.writeFileSync(path.join(project, rel), text);
    }
    fs.mkdirSync(path.join(project, 'empty'));
    fs.writeFileSync(path.join(ws.outside, 'out.txt'), 'outside');
    fs.symlinkSync(path.join(ws.outside, 'out.txt'), path.join(project, 'link-out'));
    fs.symlinkSync('a.txt', path.join(project, 'link-in'));
    fs.symlinkSync('src', path.join(project, 'link-dir'));
  });
  after(async () => ws.close());

  const zip = (body: Record<string, unknown>) =>
    ws.json('/v1/fs/zip', { within: project, skipNames: ['node_modules', '.git'], ...body });

  it('packs a folder with the same rules as Download as zip', async () => {
    const res = await zip({
      items: [{ path: project, zipPath: 'proj' }],
      privateFiles: { under: ws.root, names: ['.ssh'], subpaths: [['.config', 'gh']], paths: [] },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/zip');
    const files = readZip(Buffer.from(await res.arrayBuffer()));
    assert.deepEqual(Object.keys(files).sort(), [
      'proj/.config/other.json',
      'proj/a.txt',
      'proj/deep/', // Only something private was in it: it goes in empty, as in Download as zip.
      'proj/empty/',
      'proj/link-in',
      'proj/src/b.ts',
    ]);
    assert.equal(files['proj/link-in'], 'aaa', 'a link inside the project goes in as its file');
    assert.equal(res.headers.get(WORKSPACE_ZIP_TOTAL_HEADER), String(3 + 3 + 4 + 3));
    assert.equal(res.headers.get(WORKSPACE_ZIP_SKIPPED_HEADER), '0');
  });

  it('packs chosen items, a chosen skipped folder too, and nothing private', async () => {
    const res = await zip({
      items: [
        { path: path.join(project, 'a.txt'), zipPath: 'a.txt' },
        { path: path.join(project, 'node_modules'), zipPath: 'node_modules' },
        { path: path.join(project, '.ssh'), zipPath: '.ssh' },
        { path: path.join(project, 'link-out'), zipPath: 'link-out' },
      ],
      privateFiles: { under: ws.root, names: ['.ssh'], subpaths: [], paths: [] },
    });
    assert.deepEqual(Object.keys(readZip(Buffer.from(await res.arrayBuffer()))).sort(), [
      'a.txt',
      'node_modules/pkg/index.js',
    ]);
  });

  it('leaves out a private folder given by its place, also through a link', async () => {
    fs.symlinkSync(path.join(project, 'src'), path.join(project, 'src-link-file-target'), 'dir');
    const res = await zip({
      items: [{ path: project, zipPath: 'p' }],
      privateFiles: { under: ws.root, names: [], subpaths: [], paths: [path.join(project, 'src')] },
    });
    const names = Object.keys(readZip(Buffer.from(await res.arrayBuffer())));
    assert.equal(
      names.some((n) => n.includes('b.ts')),
      false,
    );
    fs.rmSync(path.join(project, 'src-link-file-target'));
  });

  it(
    'counts unreadable files instead of failing',
    { skip: process.getuid?.() === 0 && 'root reads every file' },
    async () => {
      fs.writeFileSync(path.join(project, 'locked.txt'), 'x');
      fs.chmodSync(path.join(project, 'locked.txt'), 0);
      try {
        const res = await zip({ items: [{ path: project, zipPath: 'p' }] });
        assert.equal(res.headers.get(WORKSPACE_ZIP_SKIPPED_HEADER), '1');
        assert.equal(
          Object.keys(readZip(Buffer.from(await res.arrayBuffer()))).includes('p/locked.txt'),
          false,
        );
      } finally {
        fs.rmSync(path.join(project, 'locked.txt'));
      }
    },
  );

  it('tells how far a zip is, and that it is done', async () => {
    const big = path.join(project, 'big');
    fs.mkdirSync(big);
    fs.writeFileSync(path.join(big, 'one.bin'), Buffer.alloc(3 * 1024 * 1024, 7));
    const res = await zip({ items: [{ path: big, zipPath: 'big' }], progressId: 'dl-1' });
    await res.arrayBuffer();
    const progress = (await (
      await ws.call('/v1/fs/zip-progress?id=dl-1')
    ).json()) as WorkspaceZipProgress;
    assert.deepEqual(progress, {
      bytesRead: 3 * 1024 * 1024,
      totalBytes: 3 * 1024 * 1024,
      skippedUnreadable: 0,
      done: true,
    });
    const twice = await zip({ items: [{ path: big, zipPath: 'big' }], progressId: 'dl-1' });
    assert.equal(twice.status, 409);
    assert.equal((await ws.call('/v1/fs/zip-progress?id=nope')).status, 404);
    fs.rmSync(big, { recursive: true });
  });

  it('refuses wrong requests', async () => {
    const cases: Array<[Record<string, unknown>, number]> = [
      [{ items: [] }, 400],
      [{ items: [{ path: project, zipPath: '../escape' }] }, 400],
      [{ items: [{ path: project, zipPath: '/abs' }] }, 400],
      [{ items: [{ path: ws.outside, zipPath: 'o' }] }, 403],
      [{ items: [{ path: project, zipPath: 'p' }], within: ws.outside }, 403],
      [{ items: [{ path: project, zipPath: 'p' }], progressId: 'bad id!' }, 400],
      [
        {
          items: [{ path: project, zipPath: 'p' }],
          privateFiles: { under: ws.root, names: [], subpaths: [['x']], paths: [] },
        },
        400,
      ],
    ];
    for (const [body, status] of cases) {
      const res = await zip(body);
      assert.equal(res.status, status, JSON.stringify(body));
      assert.ok(((await res.json()) as WorkspaceErrorBody).error.kind);
    }
  });
});
