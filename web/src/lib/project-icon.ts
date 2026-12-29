/**
 * Change Icon (PROJECTS-SESSIONS.md): the picked image becomes a 64 × 64 PNG (shown at 20 or 24), cut to a square
 * from its middle, so any image size or shape works and what Sink keeps stays small.
 */
export const PROJECT_ICON_SIZE = 64;

export async function imageFileToProjectIcon(file: File): Promise<string> {
  if (!file.type.startsWith('image/'))
    throw new Error(`${file.name} isn’t an image. Pick a PNG, JPEG, GIF, WebP or SVG file.`);
  if (file.size > 20 * 1024 * 1024)
    throw new Error(`${file.name} is over 20 MB. Pick a smaller image.`);
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`${file.name} couldn’t be read as an image.`));
      el.src = url;
    });
    const w = img.naturalWidth || PROJECT_ICON_SIZE;
    const h = img.naturalHeight || PROJECT_ICON_SIZE;
    const side = Math.min(w, h);
    const canvas = document.createElement('canvas');
    canvas.width = PROJECT_ICON_SIZE;
    canvas.height = PROJECT_ICON_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser can’t make the icon.');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      img,
      (w - side) / 2,
      (h - side) / 2,
      side,
      side,
      0,
      0,
      PROJECT_ICON_SIZE,
      PROJECT_ICON_SIZE,
    );
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}
