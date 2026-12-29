import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { after, before, describe, it } from 'node:test';
import {
  WORKSPACE_LIST_MAX_ENTRIES,
  WORKSPACE_MTIME_HEADER,
  WORKSPACE_PROTOCOL,
  WORKSPACE_PROTOCOL_HEADER,
  type WorkspaceErrorBody,
  type WorkspaceList,
  type WorkspaceStat,
  type WorkspaceWritten,
} from '@sink/shared';
import { lockKey } from '../src/path-lock.js';
import { TOKEN, q, startService, type Running } from './helpers.js';

// M1 (SINK-ARCHITECTURE.md, section 5.1): files over plain web requests.

async function kindOf(res: Response): Promise<string> {
  return ((await res.json()) as WorkspaceErrorBody).error.kind;
}

/** Whether this computer's mv can swap two names in one step (Linux with coreutils 9.5 or newer, as Sink's image). */
const mvSwaps = (() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-swap-'));
  try {
    const [a, b] = [path.join(dir, 'a'), path.join(dir, 'b')];
    fs.writeFileSync(a, 'a');
    fs.writeFileSync(b, 'b');
    execFileSync('mv', ['--exchange', '-T', '--', a, b], { stdio: 'ignore' });
    return fs.readFileSync(a, 'utf8') === 'b';
  } catch {
    return false;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
})();

describe('Workspace service: files', () => {
  let ws: Running;
  before(async () => {
    ws = await startService();
  });
  after(async () => ws.close());

  const p = (...parts: string[]) => path.join(ws.root, ...parts);

  // Review M2, finding 2: a change made only if the file is still as Sink last saw it (like HTTP's If-Match).
  it('changes or deletes a file only while it is as expected, and refuses on doubt', async () => {
    const file = p('cond.txt');
    fs.writeFileSync(file, 'one');
    const sha = (text: string) => crypto.createHash('sha256').update(text).digest('hex');
    const write = (body: string, ifMatch: unknown) =>
      ws.call(`/v1/fs/write?path=${q(file)}&ifMatch=${q(JSON.stringify(ifMatch))}`, {
        method: 'PUT',
        body,
      });
    const del = (ifMatch: unknown) =>
      ws.call('/v1/fs/delete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: file, ifMatch }),
      });
    const res = await write('two', { sha256: sha('other') });
    assert.equal(res.status, 412);
    assert.equal(await kindOf(res), 'changed');
    assert.equal(fs.readFileSync(file, 'utf8'), 'one');
    assert.equal((await write('two', { missing: true })).status, 412);
    assert.equal((await write('two', { sha256: sha('one') })).status, 200);
    assert.equal(fs.readFileSync(file, 'utf8'), 'two');
    const st = fs.statSync(file);
    assert.equal((await write('three', { mtimeMs: st.mtimeMs - 1000 })).status, 412);
    assert.equal((await write('three', { mtimeMs: st.mtimeMs, size: 3 })).status, 200);
    assert.equal((await del({ sha256: sha('two') })).status, 412);
    assert.ok(fs.existsSync(file));
    fs.mkdirSync(p('cond-dir'));
    const dirWrite = await ws.call(
      `/v1/fs/write?path=${q(p('cond-dir', 'x'))}&ifMatch=${q(JSON.stringify({ missing: true }))}`,
      { method: 'PUT', body: 'x' },
    );
    assert.equal(dirWrite.status, 200, 'a new file where none is');
    assert.equal((await write('four', { nonsense: 1 })).status, 400);
    assert.equal((await del({ sha256: sha('three') })).status, 200);
    assert.ok(!fs.existsSync(file));
  });

  // Review M2 recheck: two saves (or a save and a delete) started from the same version, at the same moment. Only
  // one may win; the other must be told the file changed, never both report success with one edit lost.
  it('lets only one of two changes made at once from the same version succeed', async () => {
    const file = p('race.txt');
    const sha = (text: string) => crypto.createHash('sha256').update(text).digest('hex');
    const write = (body: string, ifMatch: unknown) =>
      ws.call(`/v1/fs/write?path=${q(file)}&ifMatch=${q(JSON.stringify(ifMatch))}`, {
        method: 'PUT',
        body,
      });
    const del = (ifMatch: unknown) =>
      ws.call('/v1/fs/delete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: file, ifMatch }),
      });
    for (let round = 0; round < 20; round++) {
      fs.writeFileSync(file, 'start');
      const st = fs.statSync(file);
      const byMtime = { mtimeMs: st.mtimeMs, size: st.size };
      const [a, b, c] = await Promise.all([
        write(`a${round}`, { sha256: sha('start') }),
        write(`b${round}`, round % 2 ? byMtime : { sha256: sha('start') }),
        del({ sha256: sha('start') }),
      ]);
      const ok = [a, b, c].filter((r) => r.status === 200);
      assert.equal(ok.length, 1, `round ${round}: exactly one change wins`);
      for (const r of [a, b, c]) if (r.status !== 200) assert.equal(await kindOf(r), 'changed');
      const now = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
      if (a.status === 200) assert.equal(now, `a${round}`);
      if (b.status === 200) assert.equal(now, `b${round}`);
      if (c.status === 200) assert.equal(now, null);
    }
  });

  // Review M2, third check: the same file reached by two spellings (through a folder and a link to that folder, and
  // on a Mac a different upper/lower case) must take the same turn. Saves, Undo's delete and moves all agree.
  it('lets only one of two changes win when they name the same file differently', async () => {
    const sha = (text: string) => crypto.createHash('sha256').update(text).digest('hex');
    fs.mkdirSync(p('spell-real'));
    fs.symlinkSync('spell-real', p('spell-link'));
    const real = p('spell-real', 'f.txt');
    const viaLink = p('spell-link', 'f.txt');
    const write = (target: string, body: string, ifMatch: unknown) =>
      ws.call(`/v1/fs/write?path=${q(target)}&ifMatch=${q(JSON.stringify(ifMatch))}`, {
        method: 'PUT',
        body,
      });
    const del = (target: string, ifMatch: unknown) =>
      ws.json('/v1/fs/delete', { path: target, ifMatch });
    const move = (from: string, to: string) =>
      ws.json('/v1/fs/rename', { from, to, overwrite: false });
    let lost = 0;
    for (let round = 0; round < 60; round++) {
      fs.rmSync(real, { force: true });
      fs.writeFileSync(real, 'start');
      const start = { sha256: sha('start') };
      const kind = round % 3;
      const [a, b] = await Promise.all([
        write(real, `a${round}`, start),
        kind === 0
          ? write(viaLink, `b${round}`, start)
          : kind === 1
            ? del(viaLink, start)
            : write(viaLink, `b${round}`, { mtimeMs: fs.statSync(real).mtimeMs, size: 5 }),
      ]);
      const ok = [a, b].filter((r) => r.status === 200).length;
      if (ok !== 1) lost++;
      for (const r of [a, b]) if (r.status !== 200) assert.equal(await kindOf(r), 'changed');
      const now = fs.existsSync(real) ? fs.readFileSync(real, 'utf8') : null;
      if (ok === 1 && a.status === 200) assert.equal(now, `a${round}`, `round ${round}`);
    }
    assert.equal(lost, 0, `both changes reported success (or both failed) in ${lost} of 60 rounds`);
    // A move onto the name (no replacing) and a save "only if missing" through the link: only one may win.
    let both = 0;
    for (let round = 0; round < 30; round++) {
      fs.rmSync(real, { force: true });
      fs.writeFileSync(p('spell-real', 'src.txt'), 'moved');
      const [m, w] = await Promise.all([
        move(p('spell-real', 'src.txt'), real),
        write(viaLink, 'new', { missing: true }),
      ]);
      if (m.status === 200 && w.status === 200) both++;
      fs.rmSync(p('spell-real', 'src.txt'), { force: true });
    }
    assert.equal(both, 0, `a move and a save both won in ${both} of 30 rounds`);
  });

  // Review M2, fourth check: on a Mac `σ.txt` and `ς.txt` are one file, though lower-casing leaves the names
  // different; a folder can also be mounted twice. Whether two names are one file is the disk's own rule, so the turn
  // belongs to the folder as the system numbers it, never to a spelling.
  it('gives every name in one folder the same turn, however the folder is reached', async () => {
    fs.mkdirSync(p('turns', 'sub'), { recursive: true });
    fs.symlinkSync('turns', p('turns-link'));
    const key = lockKey;
    const one = await key(p('turns', 'σ.txt'));
    for (const other of [
      p('turns', 'ς.txt'),
      p('turns', 'Σ.TXT'),
      p('turns', 'e\u0301.txt'),
      p('turns', '\u00e9.txt'),
      p('turns-link', 'σ.txt'),
      p('turns', 'sub', '..', 'x'),
    ])
      assert.equal(await key(other), one, other);
    assert.notEqual(await key(p('turns', 'sub', 'x')), one, 'another folder has its own turn');
    // A folder not made yet waits with the nearest one that exists.
    assert.equal(await key(p('turns', 'new', 'deeper', 'x')), one);
  });

  // The same folder mounted at a second place (a Docker bind mount does that): the paths differ even with every link
  // followed. Needs root and mounting allowed (this container); skipped elsewhere.
  it('lets only one of two changes win through two mounts of one folder', async (t) => {
    const real = p('mount-real');
    const second = p('mount-second');
    fs.mkdirSync(real);
    fs.mkdirSync(second);
    try {
      execFileSync('mount', ['--bind', real, second], { stdio: 'ignore' });
    } catch {
      t.skip('mounting is not allowed here');
      return;
    }
    try {
      const sha = (text: string) => crypto.createHash('sha256').update(text).digest('hex');
      const write = (target: string, body: string, ifMatch: unknown) =>
        ws.call(`/v1/fs/write?path=${q(target)}&ifMatch=${q(JSON.stringify(ifMatch))}`, {
          method: 'PUT',
          body,
        });
      const del = (target: string, ifMatch: unknown) =>
        ws.json('/v1/fs/delete', { path: target, ifMatch });
      const a = path.join(real, 'f.txt');
      const b = path.join(second, 'f.txt');
      let wrong = 0;
      for (let round = 0; round < 60; round++) {
        fs.rmSync(a, { force: true });
        fs.writeFileSync(a, 'start');
        const st = fs.statSync(a);
        const kind = round % 3;
        const [x, y] = await Promise.all([
          write(a, `a${round}`, { sha256: sha('start') }),
          kind === 0
            ? write(b, `b${round}`, { sha256: sha('start') })
            : kind === 1
              ? write(b, `b${round}`, { mtimeMs: st.mtimeMs, size: st.size })
              : del(b, { sha256: sha('start') }),
        ]);
        if ([x, y].filter((r) => r.status === 200).length !== 1) wrong++;
      }
      assert.equal(wrong, 0, `not exactly one change won in ${wrong} of 60 rounds`);
      // Two saves "only if missing" of a new file through both mounts.
      let both = 0;
      for (let round = 0; round < 30; round++) {
        fs.rmSync(a, { force: true });
        const [x, y] = await Promise.all([
          write(a, 'x', { missing: true }),
          write(b, 'y', { missing: true }),
        ]);
        if (x.status === 200 && y.status === 200) both++;
      }
      assert.equal(both, 0, `both new-file saves won in ${both} of 30 rounds`);
    } finally {
      execFileSync('umount', [second], { stdio: 'ignore' });
    }
  });

  // A disk that keeps dates only to the second (some Mac and USB disks): a save right after another, of the same
  // size, could keep the old date, and a save based on the older version would pass its check.
  it('gives every save a date later than the one it replaced', async () => {
    const file = p('dates.txt');
    fs.writeFileSync(file, 'one');
    // The file's date is ahead of the clock, as a save made within the same second on such a disk would leave it.
    const ahead = Math.floor(Date.now() / 1000) + 30;
    fs.utimesSync(file, ahead, ahead);
    const seen = fs.statSync(file).mtimeMs;
    const write = (body: string, ifMatch: unknown) =>
      ws.call(`/v1/fs/write?path=${q(file)}&ifMatch=${q(JSON.stringify(ifMatch))}`, {
        method: 'PUT',
        body,
      });
    const first = await write('two', { mtimeMs: seen, size: 3 });
    assert.equal(first.status, 200);
    const written = (await first.json()) as WorkspaceWritten;
    assert.ok(written.mtimeMs > seen, 'the new date is later');
    assert.equal(written.mtimeMs, fs.statSync(file).mtimeMs, 'the answer gives the date on disk');
    // A second editor that opened the file at the old date is refused.
    assert.equal((await write('xyz', { mtimeMs: seen, size: 3 })).status, 412);
    assert.equal(fs.readFileSync(file, 'utf8'), 'two');
  });

  it('copies into a new folder and deletes big and long-named folders, leaving nothing hidden', async () => {
    fs.mkdirSync(p('cp-src', 'in'), { recursive: true });
    fs.writeFileSync(p('cp-src', 'in', 'f.txt'), 'x');
    const copied = await ws.json('/v1/fs/copy', {
      from: p('cp-src'),
      to: p('cp-new', 'deeper', 'copy'),
    });
    assert.equal(copied.status, 200);
    assert.equal(fs.readFileSync(p('cp-new', 'deeper', 'copy', 'in', 'f.txt'), 'utf8'), 'x');
    const again = await ws.json('/v1/fs/copy', {
      from: p('cp-src'),
      to: p('cp-new', 'deeper', 'copy'),
    });
    assert.equal(again.status, 409);
    assert.deepEqual(fs.readdirSync(p('cp-new', 'deeper')), ['copy'], 'no hidden copy left');
    const long = 'L'.repeat(250);
    fs.mkdirSync(p('cp-new', long, 'a', 'b'), { recursive: true });
    for (const target of [p('cp-new', 'deeper', 'copy'), p('cp-new', long)]) {
      const res = await ws.json('/v1/fs/delete', { path: target, recursive: true });
      assert.equal(res.status, 200, target.slice(-10));
    }
    assert.deepEqual(fs.readdirSync(p('cp-new')), ['deeper']);
    assert.deepEqual(fs.readdirSync(p('cp-new', 'deeper')), []);
  });

  // Review M2, fifth check: copying a read-only folder onto a name already taken was refused but left a hidden copy
  // behind (the Mac's "Docs" and "docs" are one name). Now the name is checked first, and a copy refused at the last
  // moment is removed even when its folders are read-only.
  it('a refused copy of a read-only folder leaves nothing hidden', async () => {
    fs.mkdirSync(p('ro-src', 'in'), { recursive: true });
    fs.writeFileSync(p('ro-src', 'in', 'f.txt'), 'x');
    fs.mkdirSync(p('ro-dest', 'taken'), { recursive: true });
    fs.chmodSync(p('ro-src', 'in'), 0o555);
    fs.chmodSync(p('ro-src'), 0o555);
    const realCp = fsp.cp;
    try {
      const refused = await ws.json('/v1/fs/copy', {
        from: p('ro-src'),
        to: p('ro-dest', 'taken'),
      });
      assert.equal(refused.status, 409);
      assert.deepEqual(fs.readdirSync(p('ro-dest')), ['taken'], 'checked before copying');
      // The name is taken while the copy is made: refused when it would be put in place, and its copy removed.
      fsp.cp = (async (...args: Parameters<typeof realCp>) => {
        await realCp(...args);
        fs.mkdirSync(p('ro-dest', 'late'));
      }) as typeof realCp;
      const late = await ws.json('/v1/fs/copy', { from: p('ro-src'), to: p('ro-dest', 'late') });
      assert.equal(late.status, 409);
      assert.deepEqual(
        fs.readdirSync(p('ro-dest')).sort(),
        ['late', 'taken'],
        'no hidden copy left',
      );
    } finally {
      fsp.cp = realCp;
      fs.chmodSync(p('ro-src'), 0o755);
      fs.chmodSync(p('ro-src', 'in'), 0o755);
    }
  });

  it('gives the details of a file, a folder, a link and a broken link', async () => {
    fs.writeFileSync(p('a.txt'), 'hello');
    fs.chmodSync(p('a.txt'), 0o640);
    fs.mkdirSync(p('dir'));
    fs.symlinkSync('a.txt', p('link'));
    fs.symlinkSync('missing', p('broken'));

    const file = (await (
      await ws.call(`/v1/fs/stat?path=${q(p('a.txt'))}`)
    ).json()) as WorkspaceStat;
    assert.equal(file.type, 'file');
    assert.equal(file.size, 5);
    assert.equal(file.mode, 0o640);
    assert.ok(file.mtimeMs > 0);
    const dir = (await (await ws.call(`/v1/fs/stat?path=${q(p('dir'))}`)).json()) as WorkspaceStat;
    assert.equal(dir.type, 'directory');
    const link = (await (
      await ws.call(`/v1/fs/stat?path=${q(p('link'))}`)
    ).json()) as WorkspaceStat;
    assert.equal(link.type, 'symlink');
    assert.equal(link.target?.type, 'file');
    assert.equal(link.target?.size, 5);
    const broken = (await (
      await ws.call(`/v1/fs/stat?path=${q(p('broken'))}`)
    ).json()) as WorkspaceStat;
    assert.equal(broken.type, 'symlink');
    assert.equal(broken.target, undefined);
    const missing = await ws.call(`/v1/fs/stat?path=${q(p('nope'))}`);
    assert.equal(missing.status, 404);
    assert.equal(await kindOf(missing), 'not_found');
  });

  it('lists a folder, following links for the type, and marks links and broken ones', async () => {
    fs.mkdirSync(p('list'));
    fs.writeFileSync(p('list', 'f.txt'), '12345678');
    fs.mkdirSync(p('list', 'sub'));
    fs.symlinkSync('sub', p('list', 'to-sub'));
    fs.symlinkSync('gone', p('list', 'dead'));
    fs.writeFileSync(p('list', '.hidden'), '');
    const res = await ws.call(`/v1/fs/list?path=${q(p('list'))}`);
    assert.equal(res.status, 200);
    const { entries } = (await res.json()) as WorkspaceList;
    const byName = Object.fromEntries(entries.map((e) => [e.name, e]));
    assert.deepEqual(Object.keys(byName).sort(), ['.hidden', 'dead', 'f.txt', 'sub', 'to-sub']);
    assert.equal(byName['f.txt']!.type, 'file');
    assert.equal(byName['f.txt']!.size, 8);
    assert.equal(byName.sub!.type, 'directory');
    assert.equal(byName['to-sub']!.type, 'directory');
    assert.equal(byName['to-sub']!.symlink, true);
    assert.equal(byName.dead!.broken, true);
    const notFolder = await ws.call(`/v1/fs/list?path=${q(p('list', 'f.txt'))}`);
    assert.equal(notFolder.status, 400);
  });

  it('reads a whole file, or only from a byte position (Range)', async () => {
    fs.writeFileSync(p('r.txt'), '0123456789');
    const whole = await ws.call(`/v1/fs/read?path=${q(p('r.txt'))}`);
    assert.equal(whole.status, 200);
    assert.equal(whole.headers.get('accept-ranges'), 'bytes');
    assert.equal(
      Number(whole.headers.get(WORKSPACE_MTIME_HEADER)),
      fs.statSync(p('r.txt')).mtimeMs,
    );
    assert.equal(await whole.text(), '0123456789');

    const cases: Array<[string, number, string, string | null]> = [
      ['bytes=4-', 206, '456789', 'bytes 4-9/10'],
      ['bytes=2-4', 206, '234', 'bytes 2-4/10'],
      ['bytes=-3', 206, '789', 'bytes 7-9/10'],
      ['bytes=8-100', 206, '89', 'bytes 8-9/10'],
      ['bytes=0-1,4-5', 200, '0123456789', null],
    ];
    for (const [range, status, text, contentRange] of cases) {
      const res = await ws.call(`/v1/fs/read?path=${q(p('r.txt'))}`, { headers: { range } });
      assert.equal(res.status, status, range);
      assert.equal(res.headers.get('content-range'), contentRange, range);
      assert.equal(await res.text(), text, range);
    }
    const past = await ws.call(`/v1/fs/read?path=${q(p('r.txt'))}`, {
      headers: { range: 'bytes=10-' },
    });
    assert.equal(past.status, 416);
    assert.equal(past.headers.get('content-range'), 'bytes */10');

    const head = await ws.call(`/v1/fs/read?path=${q(p('r.txt'))}`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('content-length'), '10');

    fs.writeFileSync(p('empty.txt'), '');
    const empty = await ws.call(`/v1/fs/read?path=${q(p('empty.txt'))}`);
    assert.equal(empty.status, 200);
    assert.equal(await empty.text(), '');

    const folder = await ws.call(`/v1/fs/read?path=${q(p('dir'))}`);
    assert.equal(folder.status, 400);
  });

  it('saves a file, keeps an existing file’s permissions, and makes folders when asked', async () => {
    const put = (file: string, body: string, query = '') =>
      ws.call(`/v1/fs/write?path=${q(file)}${query}`, { method: 'PUT', body });
    const first = await put(p('w.txt'), 'one');
    assert.equal(first.status, 200);
    assert.equal(((await first.json()) as WorkspaceWritten).size, 3);
    fs.chmodSync(p('w.txt'), 0o755);
    assert.equal((await put(p('w.txt'), 'two!')).status, 200);
    assert.equal(fs.readFileSync(p('w.txt'), 'utf8'), 'two!');
    assert.equal(fs.statSync(p('w.txt')).mode & 0o777, 0o755);
    // Given permissions win over the old ones, for an existing file and a new one (Undo turn puts them back).
    assert.equal((await put(p('w.txt'), 'two!', '&mode=640')).status, 200);
    assert.equal(fs.statSync(p('w.txt')).mode & 0o777, 0o640);
    assert.equal((await put(p('m.sh'), 'x', '&mode=755')).status, 200);
    assert.equal(fs.statSync(p('m.sh')).mode & 0o777, 0o755);
    assert.equal((await put(p('m.sh'), 'x', '&mode=9z')).status, 400);

    const exclusive = await put(p('w.txt'), 'three', '&exclusive=1');
    assert.equal(exclusive.status, 409);
    assert.equal(await kindOf(exclusive), 'already_exists');
    assert.equal(fs.readFileSync(p('w.txt'), 'utf8'), 'two!');
    assert.equal((await put(p('new.txt'), 'x', '&exclusive=1')).status, 200);

    const noParent = await put(p('deep', 'er', 'f.txt'), 'x');
    assert.equal(noParent.status, 404);
    assert.equal((await put(p('deep', 'er', 'f.txt'), 'x', '&mkdirs=1')).status, 200);
    assert.equal(fs.readFileSync(p('deep', 'er', 'f.txt'), 'utf8'), 'x');

    const onFolder = await put(p('dir'), 'x');
    assert.equal(onFolder.status, 400);
    assert.deepEqual(
      fs.readdirSync(ws.root).filter((n) => n.endsWith('.tmp')),
      [],
      'no hidden half-files left behind',
    );
  });

  it('saves a link’s place as a file and leaves what the link led to alone', async () => {
    fs.writeFileSync(p('target.txt'), 'target');
    fs.symlinkSync('target.txt', p('save-link'));
    assert.equal(
      (await ws.call(`/v1/fs/write?path=${q(p('save-link'))}`, { method: 'PUT', body: 'new' }))
        .status,
      200,
    );
    assert.equal(fs.lstatSync(p('save-link')).isFile(), true);
    assert.equal(fs.readFileSync(p('target.txt'), 'utf8'), 'target');
  });

  it('streams a big file in and out unchanged', async () => {
    const big = crypto.randomBytes(24 * 1024 * 1024);
    const put = await ws.call(`/v1/fs/write?path=${q(p('big.bin'))}`, { method: 'PUT', body: big });
    assert.equal(put.status, 200);
    const back = Buffer.from(
      await (await ws.call(`/v1/fs/read?path=${q(p('big.bin'))}`)).arrayBuffer(),
    );
    assert.equal(
      crypto.createHash('sha256').update(back).digest('hex'),
      crypto.createHash('sha256').update(big).digest('hex'),
    );
  });

  // Review M2, finding 7: the disk may take only part of a piece; the rest is written too, and the file is checked
  // against what came, with or without a declared length.
  it('writes every byte of a piece the disk took only partly, without a declared length', async () => {
    const probe = await fsp.open(p('probe.txt'), 'w');
    const proto = Object.getPrototypeOf(probe) as {
      write: (this: unknown, ...args: unknown[]) => Promise<{ bytesWritten: number }>;
    };
    await probe.close();
    const real = proto.write;
    proto.write = function (this: unknown, ...args: unknown[]) {
      const [data, offset, length, position] = args;
      // At most 1000 bytes per call: a short write, as a full or busy disk may do.
      if (Buffer.isBuffer(data)) {
        const from = typeof offset === 'number' ? offset : 0;
        const len = typeof length === 'number' ? length : data.length - from;
        return real.call(this, data, from, Math.min(len, 1000), position ?? null);
      }
      return real.apply(this, args);
    };
    const data = crypto.randomBytes(300_000);
    try {
      const put = await ws.call(`/v1/fs/write?path=${q(p('short.bin'))}`, {
        method: 'PUT',
        body: Readable.toWeb(
          Readable.from([data.subarray(0, 150_000), data.subarray(150_000)]),
        ) as ReadableStream,
        duplex: 'half',
      } as RequestInit);
      assert.equal(put.status, 200);
      assert.equal(((await put.json()) as WorkspaceWritten).size, data.length);
    } finally {
      proto.write = real;
    }
    assert.ok(fs.readFileSync(p('short.bin')).equals(data));
  });

  it('keeps the old file when an upload is cut off halfway', async () => {
    fs.writeFileSync(p('keep.txt'), 'old contents');
    await new Promise<void>((resolve) => {
      const req = http.request(`${ws.base}/v1/fs/write?path=${q(p('keep.txt'))}`, {
        method: 'PUT',
        headers: {
          authorization: `Bearer ${TOKEN}`,
          [WORKSPACE_PROTOCOL_HEADER]: String(WORKSPACE_PROTOCOL),
          'content-length': '1000000',
        },
      });
      req.on('error', () => resolve());
      req.write(Buffer.alloc(5000, 'n'), () => setTimeout(() => req.destroy(), 100));
    });
    // The service notices the cut and cleans up.
    for (let i = 0; i < 50; i++) {
      if (!fs.readdirSync(ws.root).some((n) => n.startsWith('.keep.txt.'))) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(fs.readFileSync(p('keep.txt'), 'utf8'), 'old contents');
    assert.deepEqual(
      fs.readdirSync(ws.root).filter((n) => n.startsWith('.keep.txt.')),
      [],
    );
  });

  it("never removes a file someone put in place of a save's hidden work file (GPT re-check 4, critical 3)", async () => {
    for (const exclusive of ['', '&exclusive=1']) {
      const name = exclusive ? 'made-once.txt' : 'swap.txt';
      if (!exclusive) fs.writeFileSync(p(name), 'old contents');
      let swapped = '';
      await new Promise<void>((resolve) => {
        const req = http.request(`${ws.base}/v1/fs/write?path=${q(p(name))}${exclusive}`, {
          method: 'PUT',
          headers: {
            authorization: `Bearer ${TOKEN}`,
            [WORKSPACE_PROTOCOL_HEADER]: String(WORKSPACE_PROTOCOL),
            'content-length': '1000000',
          },
        });
        req.on('error', () => resolve());
        req.write(Buffer.alloc(5000, 'n'), () =>
          setTimeout(() => {
            // While the save waits for the rest, someone puts their own file at its hidden name…
            const hidden = fs.readdirSync(ws.root).find((n) => n.startsWith(`.${name}.sink-`));
            assert.ok(hidden, 'the save is under way');
            swapped = p(hidden);
            fs.rmSync(swapped);
            fs.writeFileSync(swapped, 'their edit');
            // …and the save is then cut off.
            req.destroy();
          }, 100),
        );
      });
      for (let i = 0; i < 25; i++) await new Promise((r) => setTimeout(r, 20));
      assert.equal(fs.readFileSync(swapped, 'utf8'), 'their edit', 'their file stays');
      fs.rmSync(swapped);
      if (!exclusive) assert.equal(fs.readFileSync(p(name), 'utf8'), 'old contents');
      else assert.equal(fs.existsSync(p(name)), false);
    }
  });

  /**
   * GPT's last M3 check, F2: another program (an editor, an agent) writes the file in the last instant of a save, after
   * the service's check and right before the file is put in place. Whatever way the service puts it there (rename, link
   * or the system's `mv --exchange`), `meanwhile` runs right before it, once.
   */
  async function inTheLastInstant<T>(
    meanwhile: { file: string; text: string; how?: 'replace' },
    run: () => Promise<T>,
  ): Promise<T> {
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-mv-'));
    const text = path.join(bin, 'text');
    fs.writeFileSync(text, meanwhile.text);
    const theirs = `${meanwhile.file}.theirs`;
    const act = () => {
      if (!fs.existsSync(text)) return;
      if (meanwhile.how === 'replace') {
        fs.copyFileSync(text, theirs);
        real.renameSync(theirs, meanwhile.file);
      } else fs.writeFileSync(meanwhile.file, meanwhile.text);
      fs.rmSync(text);
    };
    const real = { rename: fsp.rename, link: fsp.link, renameSync: fs.renameSync };
    // The system's own mv where it can swap two names; else the same swap in three steps.
    const mv = execFileSync('sh', ['-c', 'command -v mv'], { encoding: 'utf8' }).trim();
    const swap = mvSwaps
      ? `exec "${mv}" "$@"`
      : `a=$4; b=$5; "${mv}" -T "$a" "$a.x" && "${mv}" -T "$b" "$a" && "${mv}" -T "$a.x" "$b"`;
    const write =
      meanwhile.how === 'replace'
        ? `cp "${text}" "${theirs}" && "${mv}" -T "${theirs}" "${meanwhile.file}"`
        : `cat "${text}" > "${meanwhile.file}"`;
    fs.writeFileSync(
      path.join(bin, 'mv'),
      `#!/bin/sh\nif [ -e "${text}" ]; then ${write}; rm "${text}"; fi\n` +
        `if [ "$1" != --exchange ]; then exec "${mv}" "$@"; fi\n${swap}\n`,
      { mode: 0o755 },
    );
    const before = process.env.PATH;
    process.env.PATH = `${bin}${path.delimiter}${before}`;
    // On Linux an existing file is swapped in by mv (above); renames and links are watched for the other ways.
    fsp.rename = async (...args) => {
      act();
      return real.rename(...args);
    };
    fsp.link = async (...args) => {
      act();
      return real.link(...args);
    };
    try {
      return await run();
    } finally {
      process.env.PATH = before;
      fsp.rename = real.rename;
      fsp.link = real.link;
      assert.equal(fs.existsSync(text), false, 'the other program did write meanwhile');
      fs.rmSync(bin, { recursive: true, force: true });
    }
  }
  const sha256 = (text: string) => crypto.createHash('sha256').update(text).digest('hex');
  const save = (file: string, body: string, ifMatch: unknown) =>
    ws.call(`/v1/fs/write?path=${q(file)}&ifMatch=${q(JSON.stringify(ifMatch))}`, {
      method: 'PUT',
      body,
    });
  const leftovers = (name: string) =>
    fs.readdirSync(ws.root).filter((n) => n.startsWith(`.${name}.sink-`));

  it(
    'can swap two names in one step where Sink runs (its Docker image)',
    {
      skip: process.env.SINK_WORKSPACE_CONTAINMENT !== 'required' && 'only in the box Sink runs in',
    },
    () => assert.ok(mvSwaps, 'mv --exchange works here'),
  );

  it(
    'never saves over what another program wrote in the last instant (GPT last check, F2)',
    {
      skip: process.platform !== 'linux' && 'needs the one-step swap of Linux (Mac: best effort)',
    },
    async () => {
      for (const how of [undefined, 'replace'] as const)
        for (const by of ['sha256', 'mtimeMs'] as const) {
          const file = p('instant.txt');
          fs.writeFileSync(file, 'ask');
          const seen =
            by === 'sha256'
              ? { sha256: sha256('ask') }
              : { mtimeMs: fs.statSync(file).mtimeMs, size: 3 };
          await new Promise((r) => setTimeout(r, 20));
          const res = await inTheLastInstant({ file, text: 'deny', how }, () =>
            save(file, 'allow', seen),
          );
          assert.equal(res.status, 412, `${how ?? 'written'}, ${by}`);
          assert.equal(await kindOf(res), 'changed');
          assert.equal(fs.readFileSync(file, 'utf8'), 'deny', 'their text stays');
          assert.deepEqual(leftovers('instant.txt'), []);
        }
    },
  );

  it('never creates over a file made in the last instant (GPT last check, F2)', async () => {
    const file = p('instant-new.txt');
    const res = await inTheLastInstant({ file, text: 'deny' }, () =>
      save(file, 'allow', { missing: true }),
    );
    assert.equal(res.status, 412);
    assert.equal(await kindOf(res), 'changed');
    assert.equal(fs.readFileSync(file, 'utf8'), 'deny');
    assert.deepEqual(leftovers('instant-new.txt'), []);
  });

  it('never deletes what another program wrote in the last instant (same kind as F2)', async () => {
    for (const how of [undefined, 'replace'] as const) {
      const file = p('instant-del.txt');
      fs.writeFileSync(file, 'made by the agent');
      // A delete that goes straight to rm has no rename to watch: the write lands right before that.
      const rm = fsp.rm;
      const act = { file, text: 'the owner went on', how };
      const res = await inTheLastInstant(act, async () => {
        fsp.rm = async (target, ...rest) => {
          if (target === file) fs.writeFileSync(file, act.text);
          return rm(target, ...rest);
        };
        try {
          return await ws.json('/v1/fs/delete', {
            path: file,
            ifMatch: { sha256: sha256('made by the agent') },
          });
        } finally {
          fsp.rm = rm;
        }
      });
      assert.equal(res.status, 412);
      assert.equal(await kindOf(res), 'changed');
      assert.equal(fs.readFileSync(file, 'utf8'), 'the owner went on');
      assert.deepEqual(leftovers('instant-del.txt'), []);
    }
  });

  it('a conditional save keeps its promises: permissions, a later date, nothing left behind', async () => {
    const file = p('swapped.txt');
    fs.writeFileSync(file, 'one', { mode: 0o640 });
    fs.chmodSync(file, 0o640);
    const before = fs.statSync(file).mtimeMs;
    const res = await save(file, 'two', { mtimeMs: before, size: 3 });
    assert.equal(res.status, 200);
    const now = fs.statSync(file);
    assert.equal(((await res.json()) as WorkspaceWritten).mtimeMs, now.mtimeMs);
    assert.ok(now.mtimeMs > before);
    assert.equal(now.mode & 0o777, 0o640);
    assert.equal(fs.readFileSync(file, 'utf8'), 'two');
    assert.deepEqual(leftovers('swapped.txt'), []);
  });

  it("never puts someone else's file in place of its own work (GPT last check, C1)", async () => {
    for (const cond of ['', { sha256: sha256('old') }, { missing: true }]) {
      const file = p('published.txt');
      fs.rmSync(file, { force: true });
      const missing = typeof cond === 'object' && 'missing' in cond;
      if (!missing) fs.writeFileSync(file, 'old');
      let hidden = '';
      const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
        const query = cond ? `&ifMatch=${q(JSON.stringify(cond))}` : '';
        const req = http.request(`${ws.base}/v1/fs/write?path=${q(file)}${query}`, {
          method: 'PUT',
          headers: {
            authorization: `Bearer ${TOKEN}`,
            [WORKSPACE_PROTOCOL_HEADER]: String(WORKSPACE_PROTOCOL),
            'content-length': '6',
          },
        });
        req.on('response', resolve).on('error', reject);
        req.write('new', () =>
          setTimeout(() => {
            hidden = p(leftovers('published.txt')[0]!);
            fs.renameSync(hidden, `${hidden}.aside`);
            fs.writeFileSync(hidden, 'not the save');
            req.end('new');
          }, 100),
        );
      });
      res.resume();
      assert.equal(res.statusCode, 500);
      if (missing) assert.equal(fs.existsSync(file), false);
      else assert.equal(fs.readFileSync(file, 'utf8'), 'old');
      assert.equal(fs.readFileSync(hidden, 'utf8'), 'not the save');
      fs.rmSync(hidden);
      fs.rmSync(`${hidden}.aside`);
    }
  });

  it('renames, without replacing unless asked, and never a workspace folder', async () => {
    fs.writeFileSync(p('m1.txt'), '1');
    fs.writeFileSync(p('m2.txt'), '2');
    const taken = await ws.json('/v1/fs/rename', { from: p('m1.txt'), to: p('m2.txt') });
    assert.equal(taken.status, 409);
    assert.equal(
      (await ws.json('/v1/fs/rename', { from: p('m1.txt'), to: p('m2.txt'), overwrite: true }))
        .status,
      200,
    );
    assert.equal(fs.readFileSync(p('m2.txt'), 'utf8'), '1');
    assert.equal(fs.existsSync(p('m1.txt')), false);
    assert.equal(
      (await ws.json('/v1/fs/rename', { from: p('m2.txt'), to: p('dir', 'm.txt') })).status,
      200,
    );
    const root = await ws.json('/v1/fs/rename', { from: ws.root, to: p('x') });
    assert.equal(root.status, 403);
    const into = await ws.json('/v1/fs/rename', { from: p('dir'), to: p('dir', 'inside') });
    assert.equal(into.status, 400);
    const gone = await ws.json('/v1/fs/rename', { from: p('nope'), to: p('nope2') });
    assert.equal(gone.status, 404);
    const between = await ws.json('/v1/fs/rename', {
      from: p('dir', 'm.txt'),
      to: path.join(ws.other, 'm.txt'),
    });
    assert.equal(between.status, 200, 'between two folders on one disk');
  });

  it('never renames, moves or copies over a file made at the new name in the last instant', async () => {
    fs.mkdirSync(p('late'));
    fs.mkdirSync(p('late', 'folder'));
    fs.writeFileSync(p('late', 'folder', 'in.txt'), 'in');
    fs.writeFileSync(p('late', 'mine.txt'), 'mine');
    const to = p('late', 'new.txt');
    for (const from of ['mine.txt', 'folder'])
      for (const how of ['rename', 'copy']) {
        const res = await inTheLastInstant({ file: to, text: 'theirs' }, () =>
          ws.json(`/v1/fs/${how}`, { from: p('late', from), to }),
        );
        assert.equal(await kindOf(res), 'already_exists', `${how} ${from}`);
        assert.equal(fs.readFileSync(to, 'utf8'), 'theirs', `${how} ${from}`);
        assert.deepEqual(fs.readdirSync(p('late')).sort(), ['folder', 'mine.txt', 'new.txt']);
        fs.rmSync(to);
      }
  });

  it('moves without the one-step move of Linux too (a Mac without Docker), and never over a file', async () => {
    fs.mkdirSync(p('slow'));
    const at = (name: string) => p('slow', name);
    const before = process.env.PATH;
    const { link } = fsp;
    // No mv to be found: the service uses its own way.
    process.env.PATH = '/nowhere';
    try {
      fs.writeFileSync(at('a.txt'), 'a');
      fs.symlinkSync('a.txt', at('l'));
      fs.mkdirSync(at('d'));
      for (const [from, to] of [
        ['a.txt', 'b.txt'],
        ['l', 'l2'],
        ['d', 'd2'],
      ])
        assert.equal(
          (await ws.json('/v1/fs/rename', { from: at(from), to: at(to) })).status,
          200,
          from,
        );
      assert.deepEqual(fs.readdirSync(p('slow')).sort(), ['b.txt', 'd2', 'l2']);
      assert.equal(fs.readlinkSync(at('l2')), 'a.txt');
      fsp.link = async (...args) => {
        fs.writeFileSync(at('c.txt'), 'theirs');
        return link(...args);
      };
      const late = await ws.json('/v1/fs/rename', { from: at('b.txt'), to: at('c.txt') });
      assert.equal(await kindOf(late), 'already_exists');
      assert.equal(fs.readFileSync(at('c.txt'), 'utf8'), 'theirs');
      assert.equal(fs.readFileSync(at('b.txt'), 'utf8'), 'a');
      // The old name got a new version from another program meanwhile: that one stays.
      fsp.link = async (...args) => {
        await link(...args);
        fs.writeFileSync(at('b.new'), 'their new version');
        fs.renameSync(at('b.new'), at('b.txt'));
      };
      assert.equal(
        (await ws.json('/v1/fs/rename', { from: at('b.txt'), to: at('e.txt') })).status,
        200,
      );
      assert.equal(fs.readFileSync(at('e.txt'), 'utf8'), 'a');
      assert.equal(fs.readFileSync(at('b.txt'), 'utf8'), 'their new version');
    } finally {
      process.env.PATH = before;
      fsp.link = link;
    }
  });

  it('copies a folder with its links as written, and never over something', async () => {
    fs.mkdirSync(p('c'));
    fs.writeFileSync(p('c', 'f.txt'), 'f');
    fs.symlinkSync('/etc/hostname', p('c', 'abs-link'));
    assert.equal((await ws.json('/v1/fs/copy', { from: p('c'), to: p('c2') })).status, 200);
    assert.equal(fs.readFileSync(p('c2', 'f.txt'), 'utf8'), 'f');
    assert.equal(fs.readlinkSync(p('c2', 'abs-link')), '/etc/hostname');
    const again = await ws.json('/v1/fs/copy', { from: p('c'), to: p('c2') });
    assert.equal(again.status, 409);
    const into = await ws.json('/v1/fs/copy', { from: p('c'), to: p('c', 'in') });
    assert.equal(into.status, 400);
  });

  it('deletes a file, a link (not what it leads to), and a full folder only when asked', async () => {
    fs.mkdirSync(p('del'));
    fs.writeFileSync(p('del', 'f.txt'), 'f');
    fs.writeFileSync(p('kept.txt'), 'kept');
    fs.symlinkSync(p('kept.txt'), p('del-link'));
    assert.equal((await ws.json('/v1/fs/delete', { path: p('del-link') })).status, 200);
    assert.equal(fs.existsSync(p('kept.txt')), true);
    const full = await ws.json('/v1/fs/delete', { path: p('del') });
    assert.equal(full.status, 400);
    assert.match(((await full.json()) as WorkspaceErrorBody).error.message, /isn't empty/);
    assert.equal((await ws.json('/v1/fs/delete', { path: p('del'), recursive: true })).status, 200);
    assert.equal(fs.existsSync(p('del')), false);
    assert.equal((await ws.json('/v1/fs/delete', { path: ws.root, recursive: true })).status, 403);
    assert.equal(fs.existsSync(ws.root), true);
    assert.equal((await ws.json('/v1/fs/delete', { path: p('nope') })).status, 404);
  });

  it('makes folders', async () => {
    assert.equal((await ws.json('/v1/fs/mkdir', { path: p('mk') })).status, 200);
    assert.equal((await ws.json('/v1/fs/mkdir', { path: p('mk') })).status, 409);
    assert.equal((await ws.json('/v1/fs/mkdir', { path: p('mk'), recursive: true })).status, 200);
    assert.equal(
      (await ws.json('/v1/fs/mkdir', { path: p('mk2', 'a', 'b'), recursive: true })).status,
      200,
    );
    assert.equal(fs.statSync(p('mk2', 'a', 'b')).isDirectory(), true);
  });

  it('checks every request body', async () => {
    const notJson = await ws.call('/v1/fs/mkdir', { method: 'POST', body: '{}' });
    assert.equal(notJson.status, 400);
    const broken = await ws.call('/v1/fs/mkdir', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{',
    });
    assert.equal(broken.status, 400);
    assert.equal((await ws.json('/v1/fs/mkdir', ['x'])).status, 400);
    assert.equal((await ws.json('/v1/fs/mkdir', { path: 7 })).status, 400);
    assert.equal((await ws.json('/v1/fs/delete', { path: p('x'), recursive: 'yes' })).status, 400);
    const huge = await ws.json('/v1/fs/mkdir', { path: p('x'), pad: 'x'.repeat(100_000) });
    assert.equal(huge.status, 413);
    assert.equal((await ws.call(`/v1/fs/stat`)).status, 400);
    assert.equal(
      (await ws.call(`/v1/fs/write?path=${q(p('f'))}&mkdirs=maybe`, { method: 'PUT', body: '' }))
        .status,
      400,
    );
  });
});

// Review M2 recheck, finding 10: after this test, the next file test once lost its connection on the owner's Mac.
// Making and removing over 50,000 files one after another froze the test, and the service with it (same program),
// for seconds there, and the connections the next test reused could be closed under it. Now this test has a service
// and connections of its own, and makes and removes the files without freezing anything.
describe('Workspace service: a folder too big to list', () => {
  let ws: Running;
  before(async () => {
    ws = await startService();
  });
  after(async () => ws.close());

  it('refuses a folder with too many entries instead of sending them all', async () => {
    const huge = path.join(ws.root, 'huge');
    await fsp.mkdir(huge);
    const names = Array.from({ length: WORKSPACE_LIST_MAX_ENTRIES + 1 }, (_, i) => String(i));
    for (let at = 0; at < names.length; at += 500)
      await Promise.all(
        names.slice(at, at + 500).map((n) => fsp.writeFile(path.join(huge, n), '')),
      );
    const res = await ws.call(`/v1/fs/list?path=${q(huge)}`);
    assert.equal(res.status, 413);
    assert.equal(await kindOf(res), 'too_big');
    await fsp.rm(huge, { recursive: true });
  });
});

describe('Workspace service: only inside its folders', () => {
  let ws: Running;
  before(async () => {
    ws = await startService();
    fs.writeFileSync(path.join(ws.outside, 'secret.txt'), 'outside');
    fs.symlinkSync(path.join(ws.outside, 'secret.txt'), path.join(ws.root, 'out-link'));
    fs.symlinkSync(ws.outside, path.join(ws.root, 'out-dir'));
  });
  after(async () => ws.close());

  it('refuses paths that are not full and plain', async () => {
    for (const bad of [
      'relative.txt',
      `${ws.root}/../outside/secret.txt`,
      `${ws.root}/./x`,
      `${ws.root}//x`,
      `${ws.root}/x\0`,
    ]) {
      const res = await ws.call(`/v1/fs/stat?path=${q(bad)}`);
      assert.equal(res.status, 400, bad);
      assert.equal(await kindOf(res), 'bad_request');
    }
  });

  it('refuses paths outside the workspace folders', async () => {
    for (const outside of [path.join(ws.outside, 'secret.txt'), '/etc/passwd', '/']) {
      const res = await ws.call(`/v1/fs/read?path=${q(outside)}`);
      assert.equal(res.status, 403, outside);
      assert.equal(await kindOf(res), 'not_allowed');
    }
  });

  it('refuses to follow a link out of the workspace folders', async () => {
    const read = await ws.call(`/v1/fs/read?path=${q(path.join(ws.root, 'out-link'))}`);
    assert.equal(read.status, 403);
    const list = await ws.call(`/v1/fs/list?path=${q(path.join(ws.root, 'out-dir'))}`);
    assert.equal(list.status, 403);
    const through = await ws.call(
      `/v1/fs/write?path=${q(path.join(ws.root, 'out-dir', 'planted.txt'))}`,
      {
        method: 'PUT',
        body: 'x',
      },
    );
    assert.equal(through.status, 403);
    assert.equal(fs.existsSync(path.join(ws.outside, 'planted.txt')), false);
    const copy = await ws.json('/v1/fs/copy', {
      from: path.join(ws.root, 'out-dir', 'secret.txt'),
      to: path.join(ws.root, 'stolen.txt'),
    });
    assert.equal(copy.status, 403);
  });

  it('still shows and removes such a link itself', async () => {
    const stat = (await (
      await ws.call(`/v1/fs/stat?path=${q(path.join(ws.root, 'out-link'))}`)
    ).json()) as WorkspaceStat;
    assert.equal(stat.type, 'symlink');
    assert.equal(stat.target, undefined, 'nothing about what lies outside');
    assert.equal(
      (await ws.json('/v1/fs/delete', { path: path.join(ws.root, 'out-link') })).status,
      200,
    );
    assert.equal(fs.readFileSync(path.join(ws.outside, 'secret.txt'), 'utf8'), 'outside');
  });
});

describe('Workspace service: inside a given folder (within)', () => {
  let ws: Running;
  let project: string;
  before(async () => {
    ws = await startService();
    project = path.join(ws.root, 'proj');
    fs.mkdirSync(path.join(project, 'src'), { recursive: true });
    fs.writeFileSync(path.join(project, 'src', 'a.txt'), 'a');
    fs.mkdirSync(path.join(ws.root, 'other'));
    fs.writeFileSync(path.join(ws.root, 'other', 'b.txt'), 'b');
    // Inside the workspace folders, but out of the project.
    fs.symlinkSync(path.join(ws.root, 'other'), path.join(project, 'to-other'));
    fs.symlinkSync(path.join(ws.root, 'other', 'b.txt'), path.join(project, 'to-b'));
    fs.symlinkSync(path.join(project, 'src', 'a.txt'), path.join(project, 'to-a'));
  });
  after(async () => ws.close());

  const w = () => q(project);

  it('works inside it, links that stay inside included', async () => {
    const read = await ws.call(`/v1/fs/read?path=${q(path.join(project, 'to-a'))}&within=${w()}`);
    assert.equal(read.status, 200);
    assert.equal(await read.text(), 'a');
    const list = await ws.call(`/v1/fs/list?path=${q(project)}&within=${w()}`);
    assert.equal(list.status, 200);
    const stat = (await (
      await ws.call(`/v1/fs/stat?path=${q(path.join(project, 'to-a'))}&within=${w()}`)
    ).json()) as WorkspaceStat;
    assert.equal(stat.target?.type, 'file');
  });

  it('refuses what leads out of it, even when the workspace folders allow it', async () => {
    const calls: Array<[string, Promise<Response>]> = [
      ['read', ws.call(`/v1/fs/read?path=${q(path.join(project, 'to-b'))}&within=${w()}`)],
      ['list', ws.call(`/v1/fs/list?path=${q(path.join(project, 'to-other'))}&within=${w()}`)],
      [
        'write',
        ws.call(`/v1/fs/write?path=${q(path.join(project, 'to-other', 'p.txt'))}&within=${w()}`, {
          method: 'PUT',
          body: 'x',
        }),
      ],
      [
        'copy',
        ws.json('/v1/fs/copy', {
          from: path.join(project, 'to-other', 'b.txt'),
          to: path.join(project, 'stolen.txt'),
          within: project,
        }),
      ],
      [
        'rename',
        ws.json('/v1/fs/rename', {
          from: path.join(project, 'src', 'a.txt'),
          to: path.join(project, 'to-other', 'a.txt'),
          within: project,
        }),
      ],
      [
        'mkdir',
        ws.json('/v1/fs/mkdir', { path: path.join(project, 'to-other', 'd'), within: project }),
      ],
      [
        'delete',
        ws.json('/v1/fs/delete', {
          path: path.join(project, 'to-other', 'b.txt'),
          within: project,
        }),
      ],
      [
        'plain path',
        ws.call(`/v1/fs/read?path=${q(path.join(ws.root, 'other', 'b.txt'))}&within=${w()}`),
      ],
    ];
    for (const [what, call] of calls) {
      const res = await call;
      assert.equal(res.status, 403, what);
      assert.equal(await kindOf(res), 'not_allowed', what);
    }
    // A link that leads out shows no details of where it leads.
    const stat = (await (
      await ws.call(`/v1/fs/stat?path=${q(path.join(project, 'to-b'))}&within=${w()}`)
    ).json()) as WorkspaceStat;
    assert.equal(stat.type, 'symlink');
    assert.equal(stat.target, undefined);
    assert.equal(fs.readFileSync(path.join(ws.root, 'other', 'b.txt'), 'utf8'), 'b');
    assert.equal(fs.existsSync(path.join(ws.root, 'other', 'p.txt')), false);
    assert.equal(fs.existsSync(path.join(ws.root, 'other', 'd')), false);
  });

  it('never deletes, renames or replaces the folder itself, and it must exist', async () => {
    for (const res of [
      await ws.json('/v1/fs/delete', { path: project, recursive: true, within: project }),
      await ws.call(`/v1/fs/write?path=${q(project)}&within=${w()}`, { method: 'PUT', body: 'x' }),
      await ws.json('/v1/fs/rename', {
        from: project,
        to: path.join(project, 'moved'),
        within: project,
      }),
    ]) {
      assert.equal(res.status, 403);
    }
    assert.ok(fs.existsSync(path.join(project, 'src', 'a.txt')));
    const missing = await ws.call(
      `/v1/fs/stat?path=${q(path.join(ws.root, 'gone', 'x'))}&within=${q(path.join(ws.root, 'gone'))}`,
    );
    assert.equal(missing.status, 404);
  });

  it('tells where paths really lead, and nothing about places outside the workspace folders', async () => {
    fs.symlinkSync(ws.outside, path.join(ws.root, 'to-outside'));
    const res = await ws.json('/v1/fs/realpath', {
      paths: [
        path.join(project, 'to-b'),
        path.join(project, 'not-yet', 'x.txt'),
        path.join(ws.root, 'to-outside'),
        path.join(project, 'to-other', 'new.txt'),
      ],
    });
    assert.equal(res.status, 200);
    const realRoot = fs.realpathSync(ws.root);
    const realProject = fs.realpathSync(project);
    assert.deepEqual(((await res.json()) as { real: Array<string | null> }).real, [
      path.join(realRoot, 'other', 'b.txt'),
      path.join(realProject, 'not-yet', 'x.txt'),
      null,
      path.join(realRoot, 'other', 'new.txt'),
    ]);
    const outside = await ws.json('/v1/fs/realpath', { paths: ['/etc/passwd'] });
    assert.equal(outside.status, 403);
  });
});
