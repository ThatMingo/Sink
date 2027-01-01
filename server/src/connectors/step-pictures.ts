// The pictures of one step, read from the harness's own file of the chat at the moment someone opens the step. Sink's
// own copy of a chat only names them (`embedded-files.ts`), so they cost nothing until then and are stored once.
import path from 'node:path';
import readline from 'node:readline';
import { buffer } from 'node:stream/consumers';
import { workspaceHost } from '../workspace/host.js';
import type { ChatExportFile, StepPicture } from './types.js';

type Json = Record<string, unknown>;

/** Bigger than any picture a harness hands to a model. */
const PICTURE_MAX_BYTES = 30 * 1024 * 1024;

/**
 * What the bytes really are, never what a file says they are: Sink shows them on its own page. Null for anything that
 * isn't a picture a browser only draws (an SVG can hold scripts).
 */
export function pictureType(data: Buffer): string | null {
  const text = (from: number, to: number) => data.toString('latin1', from, to);
  if (text(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (text(0, 3) === '\xff\xd8\xff') return 'image/jpeg';
  if (/^GIF8[79]a$/.test(text(0, 6))) return 'image/gif';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'image/webp';
  if (/^ftypavi[fs]$/.test(text(4, 12))) return 'image/avif';
  return null;
}

/** The base64 text of a picture block: Claude's shape (`source`), MCP's and Pi's (`data`), Codex's (`image_url`). */
function base64Of(block: Json): string | null {
  const source = block.source as Json | null | undefined;
  if (block.type === 'image' && source?.type === 'base64' && typeof source.data === 'string')
    return source.data;
  if (block.type === 'image' && typeof block.data === 'string') return block.data;
  if (block.type === 'input_image' && typeof block.image_url === 'string')
    return /^data:image\/[^,]*;base64,([\s\S]*)$/i.exec(block.image_url)?.[1] ?? null;
  return null;
}

/**
 * Looks through the files of a chat, line by line, for the answer a tool gave. `answerIn` is the harness's own part: the
 * blocks of that answer when the line holds it. One place in the list for each picture, null for one that can't be shown.
 */
export async function picturesInChat(
  files: ChatExportFile[],
  toolCallId: string,
  answerIn: (line: Json) => unknown,
): Promise<StepPicture[]> {
  for (const file of files) {
    const body = await file.open();
    try {
      for await (const text of readline.createInterface({ input: body, crlfDelay: Infinity })) {
        // Only the few lines about this step are worth reading as JSON.
        if (!text.includes(toolCallId)) continue;
        let blocks: unknown;
        try {
          blocks = answerIn(JSON.parse(text) as Json);
        } catch {
          continue; // A line the harness is still writing.
        }
        if (!Array.isArray(blocks)) continue;
        return blocks.flatMap((block) => {
          const base64 = block && typeof block === 'object' ? base64Of(block as Json) : null;
          return base64 === null ? [] : [asPicture(Buffer.from(base64, 'base64'))];
        });
      }
    } finally {
      body.destroy();
    }
  }
  return [];
}

function asPicture(data: Buffer): StepPicture {
  const mimeType = pictureType(data);
  return mimeType ? { mimeType, data } : null;
}

/** A picture the harness only names by its place on the disk, as it is there now. */
export async function pictureFile(file: string): Promise<StepPicture[]> {
  if (!path.isAbsolute(file)) return [];
  const { client } = await workspaceHost();
  const { body } = await client.read(file, { timeoutMs: 60_000, maxBytes: PICTURE_MAX_BYTES });
  return [asPicture(await buffer(body))];
}
