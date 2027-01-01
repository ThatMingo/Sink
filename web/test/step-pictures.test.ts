import assert from 'node:assert/strict';
import { it } from 'node:test';
import { outputAndPictures } from '../src/lib/step-pictures';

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
