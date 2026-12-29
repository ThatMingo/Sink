// The tab's icon and the app's icon (Dock, Home Screen) are pictures in web/public/icons, so a new icon is new pictures.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';

const read = (file: string) => fs.readFileSync(new URL(`../${file}`, import.meta.url));
const html = read('index.html').toString();
/** A PNG's width, height and whether it can be see-through. */
const png = (src: string) => {
  const file = read(`public${src}`);
  assert.equal(file.toString('latin1', 1, 4), 'PNG', src);
  return { size: `${file.readUInt32BE(16)}x${file.readUInt32BE(20)}`, alpha: file[25] === 6 };
};

describe('the pictures of the icon', () => {
  it('the tab has a see-through one, for a light and for a dark browser', () => {
    const [, sizes, href] = /<link rel="icon"[^>]* sizes="([^"]+)" href="([^"]+)"/.exec(html) ?? [];
    assert.equal(href, '/icons/tab-light.png');
    for (const src of [href, '/icons/tab-dark.png'])
      assert.deepEqual(png(src), { size: sizes, alpha: true });
  });

  it('the app has square ones without see-through parts, in the sizes it names', () => {
    const app = JSON.parse(read('public/manifest.webmanifest').toString()) as {
      icons: { src: string; sizes: string }[];
    };
    assert.ok(app.icons.length > 0);
    for (const icon of app.icons)
      assert.deepEqual(png(icon.src), { size: icon.sizes, alpha: false });
    const touch = /<link rel="apple-touch-icon" sizes="([^"]+)" href="([^"]+)"/.exec(html);
    assert.ok(touch);
    assert.deepEqual(png(touch[2]), { size: touch[1], alpha: false });
  });
});
