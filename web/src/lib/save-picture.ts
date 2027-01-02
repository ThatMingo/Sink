import {
  canShareFiles,
  downloadsReplaceSink,
  fileToShare,
  openOverSink,
  shareFile,
} from './home-screen-save';

/** Fetched already, when the phone wants a second tap before it opens its share sheet. */
let ready: { url: string; file: File } | null = null;

/** Saves or shares a picture from the phone. Gives what to tell the user, or null. */
export async function savePicture(url: string, name: string): Promise<string | null> {
  if (!canShareFiles()) {
    if (downloadsReplaceSink()) {
      openOverSink(url);
      return null;
    }
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    return null;
  }
  try {
    if (ready?.url !== url) {
      const answer = await fetch(url, { credentials: 'same-origin' });
      if (!answer.ok) return 'This picture couldn’t be saved.';
      ready = { url, file: fileToShare(name, [await answer.blob()]) };
    }
    if ((await shareFile(ready.file)) === 'needs-tap')
      return 'The picture is ready. Tap the button again.';
    ready = null;
    return null;
  } catch {
    ready = null;
    return 'This picture couldn’t be saved.';
  }
}
