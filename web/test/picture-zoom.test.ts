// Zooming a large picture with two fingers (lib/picture-zoom.ts); points are measured from the middle of its room.
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { keepInside, NO_ZOOM, pinched } from '../src/lib/picture-zoom.ts';

it('keeps what lies between the fingers between them', () => {
  const zoom = pinched(
    NO_ZOOM,
    { middle: { x: 50, y: -20 }, apart: 100 },
    { middle: { x: 60, y: -20 }, apart: 200 },
  );
  // The point 50 from the middle is now 100 from it, and the fingers are at 60.
  assert.deepEqual(zoom, { scale: 2, x: -40, y: 20 });
});

it('leaves no empty space beside a picture that is larger than its room', () => {
  const picture = { width: 390, height: 240 };
  const room = { width: 390, height: 700 };
  assert.deepEqual(keepInside({ scale: 2, x: 900, y: 90 }, picture, room), {
    scale: 2,
    x: 195,
    y: 0,
  });
  assert.equal(keepInside({ scale: 0.8, x: 30, y: 9 }, picture, room), NO_ZOOM);
});
