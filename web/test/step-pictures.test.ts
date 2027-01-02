import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { Turn } from '@sink/shared';
import { agentPictureFor, outputAndPictures, projectPictureFor } from '../src/lib/step-pictures';

it('takes out the lines that stand for a picture, and keeps those that can’t be shown', () => {
  const output =
    'before\n[Picture: PNG, 29 KB]\n[File: PDF, 29 KB]\n[Picture: JPEG, 1.2 MB]\nafter';
  assert.deepEqual(outputAndPictures(output, new Set()), {
    text: 'before\n[File: PDF, 29 KB]\nafter',
    pictures: [0, 1],
  });
  assert.deepEqual(outputAndPictures(output, new Set([0])), {
    text: 'before\n[Picture: PNG, 29 KB]\n[File: PDF, 29 KB]\nafter',
    pictures: [1],
  });
  assert.deepEqual(outputAndPictures('12\t[Picture: PNG]\ntext', new Set()).pictures, []);
});

it('finds the picture a link outside the project leads to, made or looked at, the newest first', () => {
  const turn = (id: string, more: object) =>
    ({ id, sessionId: 'x', workItems: [], ...more }) as unknown as Turn;
  const read = {
    type: 'step',
    step: { id: 's', sessionId: 'x', target: '/tmp/seen.png', output: '[Picture: PNG, 1 KB]' },
  };
  const turns = [
    turn('1', { pictures: [{ path: '/tmp/a b.png', mtimeMs: 5 }], workItems: [read] }),
    turn('2', {
      pictures: [
        { path: 'in.png', mtimeMs: 6 },
        { path: '/tmp/a b.png', mtimeMs: 7 },
      ],
    }),
  ];
  const ofTurn2 = { url: '/api/sessions/x/turns/2/pictures/0?at=6', name: 'in.png' };
  const other2 = { url: '/api/sessions/x/turns/2/pictures/1?at=7', name: 'a b.png' };
  assert.deepEqual(agentPictureFor('/tmp/a%20b.png', turns), {
    pictures: [ofTurn2, other2],
    at: 1,
  });
  assert.deepEqual(agentPictureFor('/tmp/seen.png', turns), {
    pictures: [{ url: '/api/sessions/x/steps/s/pictures/0', name: 'seen.png' }],
    at: 0,
  });
  // In the project: the file as it is now, with the others of its reply beside it.
  const raw = (file: string) => `/api/projects/p/fs/raw?path=${file}`;
  assert.deepEqual(projectPictureFor('p', 'in.png', turns), {
    pictures: [{ url: raw('in.png'), name: 'in.png' }, other2],
    at: 0,
  });
  assert.deepEqual(projectPictureFor('p', 'art/else.svg', turns), {
    pictures: [{ url: raw('art%2Felse.svg'), name: 'else.svg' }],
    at: 0,
  });
  assert.equal(projectPictureFor('p', 'notes.md', turns), null);
  for (const other of ['/tmp/other.png', '/etc/passwd', 'in.png', 'https://x/a.png'])
    assert.equal(agentPictureFor(other, turns), null);
});
