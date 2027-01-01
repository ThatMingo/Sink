/** Bigger than any picture an agent makes or a harness hands to a model. */
export const PICTURE_MAX_BYTES = 30 * 1024 * 1024;

/** The endings of pictures a browser shows. */
export const PICTURE_FILE = /\.(?:png|jpe?g|gif|webp|avif|svg)$/i;

/**
 * What the first bytes of a file say it is, never what its name says. Null for anything that isn't a picture a browser
 * only draws (an SVG can hold scripts, so it isn't one).
 */
export function pictureType(data: Uint8Array): string | null {
  const text = (from: number, to: number) => String.fromCharCode(...data.subarray(from, to));
  if (text(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (text(0, 3) === '\xff\xd8\xff') return 'image/jpeg';
  if (/^GIF8[79]a$/.test(text(0, 6))) return 'image/gif';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'image/webp';
  if (/^ftypavi[fs]$/.test(text(4, 12))) return 'image/avif';
  return null;
}
