// Saving a file from Sink opened from the iPhone's or iPad's Home Screen (issue #158).
//
// iOS gives an app like that one window without Back. A download (a link with `download`, or an answer marked as an
// attachment, in a hidden frame too) opens iOS's own file screen in that window, in place of Sink, and only closing the
// app brings Sink back. The way that stays in Sink is the share sheet with the file itself: Save to Files, Save Image,
// AirDrop. It only exists at an https:// address. Elsewhere (and for very big files) the file opens in a window of its
// own over Sink, the way a link with target="_blank" does: iOS lets the user swipe back from that one. Safari's tabs and every other browser keep their normal download.

/** Sink runs from the Home Screen of an iPhone or iPad. A Mac's Dock app is `standalone` too, but has no touch. */
export function downloadsReplaceSink(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    (navigator as Navigator & { standalone?: boolean }).standalone === true &&
    navigator.maxTouchPoints > 0
  );
}

/** iOS has a share sheet for files only at an https:// address. */
export function canShareFiles(): boolean {
  try {
    return (
      navigator.canShare?.({ files: [new File(['x'], 'x.txt', { type: 'text/plain' })] }) === true
    );
  } catch {
    return false;
  }
}

/** Opens a file's address in a window of its own over Sink. Only works right after a tap. */
export function openOverSink(url: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  document.body.append(link);
  link.click();
  link.remove();
}

/** iOS offers Save Image and Save Video by the file's type; any other file only needs its name. */
const TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  pdf: 'application/pdf',
  zip: 'application/zip',
};

export function fileToShare(name: string, parts: BlobPart[]): File {
  const ending = name.split('.').pop()!.toLowerCase();
  return new File(parts, name, { type: TYPES[ending] ?? 'application/octet-stream' });
}

/**
 * Opens the share sheet. `closed`: the user closed it without saving. `needs-tap`: iOS opens it only shortly after a
 * tap (about 5 seconds), so ask for another one.
 */
export async function shareFile(file: File): Promise<'saved' | 'closed' | 'needs-tap'> {
  try {
    await navigator.share({ files: [file] });
    return 'saved';
  } catch (err) {
    const name = err instanceof DOMException ? err.name : '';
    if (name === 'AbortError') return 'closed';
    // InvalidStateError: another share sheet is still open.
    if (name === 'NotAllowedError' || name === 'InvalidStateError') return 'needs-tap';
    throw err;
  }
}
