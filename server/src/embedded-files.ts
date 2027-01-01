// Pictures and other files inside a tool's answer. A harness hands them over as base64 text, hundreds of kilobytes for
// one screenshot. The chat names them in a few words instead: nobody can read that text, and it had to travel to the
// browser at every opening of the chat before anything showed (owner's report, 2026-12-25).
import type { StepItem, Turn } from '@sink/shared';

/** What stands in a tool's output for a picture or file that came with it: `[Picture: PNG, 340 KB]`. */
export function embeddedFileNote(mimeType: unknown, base64: string): string {
  const mime = typeof mimeType === 'string' ? mimeType.toLowerCase() : '';
  const what = mime.startsWith('image/') ? 'Picture' : 'File';
  const kind = (mime.split('/')[1] ?? '').replace(/^x-|[+;].*$/g, '').toUpperCase();
  const kb = Math.max(1, Math.round((base64.length * 3) / 4 / 1024));
  const size = kb < 1024 ? `${kb} KB` : `${(kb / 1024).toFixed(1)} MB`;
  return `[${what}: ${kind ? `${kind}, ` : ''}${size}]`;
}

/** The same for a `data:` address with base64 in it; null for any other address. */
export function dataAddressNote(url: string): string | null {
  const comma = url.indexOf(',');
  const head = /^data:([^;,]*)[^,]*;base64$/i.exec(url.slice(0, Math.max(0, comma)));
  return head ? embeddedFileNote(head[1], url.slice(comma + 1)) : null;
}

/** A tool answer's block when it carries a file: Claude's shape (`source`) or MCP's (`data`, `resource.blob`). */
export function embeddedFileOf(block: Record<string, unknown>): string | null {
  const source = block.source as Record<string, unknown> | null | undefined;
  if (source?.type === 'base64' && typeof source.data === 'string')
    return embeddedFileNote(source.media_type, source.data);
  if ((block.type === 'image' || block.type === 'audio') && typeof block.data === 'string')
    return embeddedFileNote(block.mimeType, block.data);
  const resource = block.resource as Record<string, unknown> | null | undefined;
  if (typeof resource?.blob === 'string') return embeddedFileNote(resource.mimeType, resource.blob);
  return null;
}

/** The same for a picture a harness only names by its place on the disk. */
export function viewedPictureNote(file: string): string {
  const kind = /\.(\w{1,5})$/.exec(file)?.[1]?.toUpperCase().replace(/^JPG$/, 'JPEG');
  return kind ? `[Picture: ${kind}]` : '[Picture: unknown kind]';
}

/**
 * Codex keeps a big answer of an MCP tool as one text: the answer's JSON with its middle cut out (seen with 0.180.0),
 * so a picture in it can't be read from there. What was said around it comes back, with the picture named.
 */
export function withoutCutPictures(text: string): string {
  if (text.length < LONG || !text.startsWith('{"content":[')) return text;
  const named = text.replace(
    /\{"type":"image","data":"[^"]{1000,}"(?:,"mimeType":"image\/([\w.-]+)[^"]*")?\}/g,
    (_all, kind?: string) =>
      JSON.stringify({ type: 'text', text: viewedPictureNote(`picture.${kind ?? 'png'}`) }),
  );
  if (named === text) return text;
  try {
    const { content } = JSON.parse(named) as { content: unknown[] };
    return content
      .map((block) => (block as { text?: unknown }).text ?? JSON.stringify(block))
      .join('\n');
  } catch {
    return named;
  }
}

/** Shorter than this, base64 text costs nothing and may be what a program really printed. */
const LONG = 1000;
const LONG_BASE64 = /[A-Za-z0-9+/=]{1000}/;

/** A tool's output as Sink saved it before 2026-12-25, with its files named instead of written out. */
export function withoutEmbeddedFiles(text: string): string {
  if (text.length < LONG) return text;
  // Quick questions first: a chat has thousands of outputs, and nearly none holds a file.
  if (!text.includes('"type"') && !text.includes(';base64,')) return text;
  if (!LONG_BASE64.test(text)) return text;
  return text
    .replace(
      /\{\s*"type":\s*"\w+",\s*"source":\s*\{[^{}]*\}[^{}]*\}|\{\s*"type":[^{}]*\}/g,
      (json) => {
        if (!LONG_BASE64.test(json)) return json;
        try {
          return embeddedFileOf(JSON.parse(json) as Record<string, unknown>) ?? json;
        } catch {
          return json;
        }
      },
    )
    .replace(/\[image: (data:[\w/+.-]+;base64,[A-Za-z0-9+/=]+)\]/g, (all, url: string) =>
      url.length < LONG ? all : (dataAddressNote(url) ?? all),
    );
}

/**
 * A saved turn as the browser gets it: files in tool output named, and without the harness's own copy of each step
 * (`raw`), which held everything a second time and which nothing shows. What is saved stays as it is.
 */
export function turnForBrowser(turn: Turn): Turn {
  let changed = false;
  const workItems = turn.workItems.map((item) => {
    if (item.type !== 'step') return item;
    const { raw, ...step } = item.step as StepItem & { raw?: unknown };
    const output = step.output && withoutEmbeddedFiles(step.output);
    const error = step.error && withoutEmbeddedFiles(step.error);
    if (raw === undefined && output === step.output && error === step.error) return item;
    changed = true;
    return { ...item, step: { ...step, output, error } };
  });
  return changed ? { ...turn, workItems } : turn;
}
