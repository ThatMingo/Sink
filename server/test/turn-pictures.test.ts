// The pictures an agent made in a turn, found when it ends (CHAT.md, "Pictures from agents").
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { Turn } from '@sink/shared';
import type { SessionManager } from '../src/session-manager.js';
import { findMadePictures, getTurnPicture, picturesNamed } from '../src/sessions/turn-pictures.js';
import { fakePng } from './fake-picture-turn.js';

describe('Pictures of a turn', () => {
  it('finds the names in replies, commands and what they print', () => {
    for (const [text, ...names] of [
      ['Saved `out/a.png`.', '/p/out/a.png'],
      // The last word alone is looked for too: in quotes there may be a whole command.
      ['see [it](</tmp/my shot.png>) now', '/tmp/my shot.png', '/p/shot.png'],
      ['![shot](shots/b.webp)', '/p/shots/b.webp'],
      ['import -window root /tmp/c.png && echo ok', '/tmp/c.png'],
      ['chrome --screenshot=/tmp/d.jpeg http://x', '/tmp/d.jpeg'],
      ["bash -c 'scrot -o /tmp/e.png'", '/tmp/e.png', '/tmp/e.png'],
      ['file:///tmp/f.gif', '/tmp/f.gif'],
      ['{"path":"/tmp/g.avif"}', '/tmp/g.avif'],
      ['https://example.com/h.png and *.png and $DIR/i.png and .png.txt'],
      ['/tmp/shot.pngx or a.png/b'],
    ] as string[][])
      assert.deepEqual([...new Set(picturesNamed(text, '/p'))], [...new Set(names)], text);
  });

  it('takes those that changed during the turn, the named ones first, and gives one only while it is the same', async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sink-turn-pictures-')));
    const [project, tmp] = [path.join(root, 'project'), path.join(root, 'tmp')];
    const put = (file: string, seconds: number, data: Buffer | string = fakePng(4, 4)) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, data);
      fs.utimesSync(file, seconds, seconds);
    };
    const start = 1_798_800_000;
    put(path.join(project, 'art/logo.svg'), start + 1, '<svg xmlns="http://www.w3.org/2000/svg"/>');
    put(path.join(project, 'old.png'), start - 100);
    put(path.join(project, 'shown.png'), start - 100);
    put(path.join(tmp, 'first.png'), start + 2);
    put(path.join(tmp, 'second.png'), start + 3);
    put(path.join(tmp, 'told.png'), start + 1);
    put(path.join(tmp, 'keys.png'), start + 1, 'password');
    const step = (n: number, more: object) => ({
      type: 'step',
      id: `w${n}`,
      step: { id: `s${n}`, kind: 'command', verb: 'Ran', status: 'completed', ...more },
    });
    const turn = {
      id: 't',
      sessionId: 'x',
      startedAt: new Date(start * 1000).toISOString(),
      preWorkText: '',
      workItems: [
        step(1, { input: { command: `scrot ${tmp}/first.png` } }),
        step(2, { output: `saved ${tmp}/second.png\n${tmp}/keys.png\n${tmp}/none.png` }),
        step(3, { kind: 'read', target: 'old.png' }),
      ],
      answerText: `Here: \`${tmp}/told.png\`, like old.png. ![look](shown.png)`,
      filesChanged: [
        { path: 'art/logo.svg', status: 'added', additions: 1, deletions: 0 },
        { path: 'gone.png', status: 'deleted', additions: 0, deletions: 0 },
      ],
    } as unknown as Turn;
    try {
      const made = await findMadePictures(turn, project);
      assert.deepEqual(
        made!.map((p) => p.path),
        ['shown.png', `${tmp}/told.png`, `${tmp}/second.png`, `${tmp}/first.png`, 'art/logo.svg'],
      );
      turn.pictures = made;
      const sm = {
        store: {
          getSession: () => ({ id: 'x', projectId: 'p' }),
          getProject: () => ({ id: 'p', path: project }),
          getSessionTurns: () => [turn],
        },
      } as unknown as SessionManager;
      const get = (index: number) => getTurnPicture(sm, 'x', 't', index);
      assert.equal((await get(1)).mimeType, 'image/png');
      assert.equal((await get(4)).mimeType, null, 'an SVG goes out as a plain file');
      await assert.rejects(get(9), /changed or deleted/);
      put(path.join(tmp, 'told.png'), start + 50);
      await assert.rejects(get(1), /changed or deleted/);
      fs.rmSync(tmp, { recursive: true });
      await assert.rejects(get(2), /changed or deleted/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
