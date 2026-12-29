import assert from 'node:assert/strict';
import test from 'node:test';
import { NO_STRIP, dragArea, stripControls, topBarPlace, topRow } from '../src/lib/title-strip.js';

// Chrome on a Mac (macOS 26, Chrome's own source, 2026-12-28) and Chrome on Windows and Linux.
const mac = { left: 86, right: 64, height: 38 };
const windows = { left: 0, right: 192, height: 28 };
const pad = 6;

test('the show/hide buttons stand right after the Mac’s buttons, in Sink’s top row', () => {
  assert.deepEqual(stripControls(mac), { left: 86, top: 7 });
  assert.deepEqual(stripControls(windows), { left: 16, top: 7 });
  assert.deepEqual(stripControls(NO_STRIP), { left: 16, top: 7 });
});

test('everything under the top row starts at one height, and the row’s buttons are in its middle', () => {
  for (const strip of [mac, windows, NO_STRIP, { ...mac, height: 60 }]) {
    const middle = stripControls(strip).top + 30 / 2;
    const row = pad + topRow(strip, 2, pad).under;
    assert.equal(row, middle * 2);
    // With the Top Bar in it, or without one.
    const bar = topBarPlace(strip, 48, pad);
    assert.equal(bar.top + 48 + bar.under, row);
    assert.equal(bar.top + 48 / 2, middle);
  }
  assert.equal(pad + topRow(mac, 2, pad).under, 44);
  assert.equal(pad + topRow(NO_STRIP, 2, pad).under, 44);
});

test('the Top Bar leaves room for exactly the buttons that lie over it', () => {
  // The Mac's buttons and two of Sink's (86 + 2 × 34 from the window's edge), and Chrome's menu.
  assert.equal(topRow(mac, 2, pad).left + pad, 154);
  assert.equal(topRow(mac, 2, pad).right + pad, 64);
  assert.equal(topRow(windows, 2, pad).right + pad, 192);
  assert.deepEqual(topRow(NO_STRIP, 2, pad), { under: 38, left: 16 + 68 - pad, right: 0 });
  // No show/hide buttons: still room for the Mac's own, and none kept free where there are none.
  assert.ok(topRow(mac, 0, pad).left + pad >= 86);
  assert.equal(topRow(NO_STRIP, 0, pad).left, 0);
});

test('a Top Bar of any height is never cut off, and what is under it starts lower with it', () => {
  const tiles = (size: number) => {
    const { top, under } = topBarPlace(mac, size, pad);
    return top + size + under;
  };
  // Its Panels start 2 px down in it.
  assert.ok(topBarPlace(mac, 48, pad).top + 2 >= 0);
  // The window's edge, and the usual space under it.
  assert.deepEqual(topBarPlace(mac, 200, pad), { top: 0, under: pad });
  for (let size = 48; size < 70; size += 1) assert.ok(tiles(size + 1) > tiles(size));
});

test('the window is moved by the whole top row', () => {
  const area = (sidebar: [boolean, boolean], rightBar: [boolean, boolean]) =>
    dragArea(mac, {
      sidebar: { shown: sidebar[0], autoHide: sidebar[1] },
      rightBar: { shown: rightBar[0], autoHide: rightBar[1] },
    });
  const whole = { left: 0, right: 0, top: 0, height: 44 };
  assert.deepEqual(area([true, false], [true, false]), whole);
  assert.deepEqual(area([false, false], [false, false]), whole);
  assert.deepEqual(area([true, true], [false, false]), whole);
  // A bar that shows by itself at the window's edge needs the pointer there.
  assert.deepEqual(area([false, true], [false, false]), { ...whole, left: 8 });
  assert.deepEqual(area([true, false], [false, true]), { ...whole, right: 8 });
});
