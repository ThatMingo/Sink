// The fake message "look at the picture": an agent that reads a picture and makes some, for web/test/agent-pictures-browser.mjs. What
// the real ones keep of it: server/test/step-pictures.test.ts.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { embeddedFileNote } from '../src/embedded-files.js';
import { pictureFile } from '../src/connectors/step-pictures.js';
import type { HarnessConnector, SendTurnContext } from '../src/connectors/types.js';

/** A small landscape as a PNG, so a screenshot of a test shows something. */
export function fakePng(width = 480, height = 300): Buffer {
  const rows: Buffer[] = [];
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x += 1) {
      const sun = Math.hypot(x - width * 0.72, y - height * 0.3) < height * 0.12;
      const hill = y > height * (0.68 + 0.07 * Math.sin(x / (width / 9)));
      const sky = y / height;
      const color = sun
        ? [255, 240, 190]
        : hill
          ? [36, 74, 52]
          : [90 + 150 * sky, 140 + 60 * sky, 214 - 50 * sky];
      row.set(color.map(Math.round), 1 + x * 3);
    }
    rows.push(row);
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([size, body, crc]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    chunk('IHDR', head),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export async function pictureTurn(ctx: SendTurnContext): Promise<void> {
  const file = path.join(ctx.projectPath, 'title-screen.png');
  fs.writeFileSync(file, fakePng());
  // Older than the turn: only looked at.
  fs.utimesSync(file, 1, 1);
  // As most of them: outside the project.
  const outside = path.join(os.tmpdir(), `sink-fake-${ctx.sessionId}`);
  fs.mkdirSync(outside, { recursive: true });
  const shot = path.join(outside, 'night.png');
  fs.writeFileSync(shot, fakePng(300, 400));
  fs.writeFileSync(path.join(outside, 'gone.png'), fakePng(30, 40));
  fs.writeFileSync(
    path.join(ctx.projectPath, 'logo.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><script>document.title="ran"</script><rect width="200" height="100" rx="20" fill="#2f6f5e"/><circle cx="100" cy="50" r="30" fill="#ffe9a8"/></svg>',
  );
  // "look at the picture, many": a row that doesn't fit, one of them as an SVG of the same size.
  const more = ctx.text.includes('many')
    ? Array.from({ length: 12 }, (_, i) => `shot-${String(i + 1).padStart(2, '0')}.png`)
    : [];
  for (const name of more) fs.writeFileSync(path.join(ctx.projectPath, name), fakePng(640, 400));
  if (more.length > 0) {
    fs.writeFileSync(
      path.join(ctx.projectPath, 'shot-00.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400"><rect width="640" height="400" fill="#2f6f5e"/></svg>',
    );
    more.unshift('shot-00.svg');
  }
  const id = crypto.randomUUID();
  const at = new Date().toISOString();
  ctx.onEvent({ type: 'external_session_id', externalSessionId: `fake-${ctx.sessionId}` });
  ctx.onEvent({
    type: 'step_start',
    step: {
      id,
      toolCallId: id,
      kind: 'read',
      toolName: 'Read',
      verb: 'Read',
      target: 'title-screen.png',
      input: { file_path: file },
      status: 'running',
      startedAt: at,
    },
  } as never);
  const note = embeddedFileNote('image/png', fs.readFileSync(file).toString('base64'));
  ctx.onEvent({
    type: 'step_complete',
    stepId: id,
    // The second one is in no file of the chat, as when the harness has thrown the chat away.
    patch: { status: 'completed', completedAt: at, output: `The title screen\n${note}\n${note}` },
  } as never);
  ctx.onEvent({
    type: 'completed',
    status: 'completed',
    answerText: `${more.length > 0 ? `The row: ${more.map((name) => `\`${name}\``).join(', ')}. ` : ''}The sun is there. I drew \`logo.svg\` and took [a shot](${shot}), and \`${outside}/gone.png\`.`,
  });
}

export const fakeStepPictures: HarnessConnector['stepPictures'] = (_project, _chat, step) =>
  pictureFile((step.input as { file_path: string }).file_path);
